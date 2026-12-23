import type { JsonSchemaObject } from "../contracts/types";
import type { JsonObjectNode, JsonSourceSpan } from "./json-ast";
import { astToValue, getObjectProperty } from "./json-ast";

export interface ShorthandDiagnostic {
  code: string;
  path: string;
  message: string;
  span?: JsonSourceSpan;
}

const VALID_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Determine whether a raw manifest `input`/`output` object uses standard JSON Schema
 * (`{ "type": "object", "properties": { ... } }`) or Autolang shorthand format
 * (`{ "url": { "type": "String" }, "limit": { "type": "Int", "default": 100 } }`).
 */
export function isStandardJsonSchema(obj: Record<string, unknown>): boolean {
  // In shorthand a parameter called "type" is an object, never the string "object".
  return obj.type === "object";
}

function mapTypeName(
  rawType: string,
): { jsonType: string; nullable: boolean; arrayItemType?: string } | null {
  let trimmed = rawType.trim();
  let nullable = false;
  if (trimmed.endsWith("?")) {
    nullable = true;
    trimmed = trimmed.slice(0, -1).trim();
  }

  // Array shorthand: String[], Int[], Double[], Bool[]
  if (trimmed.endsWith("[]")) {
    const inner = trimmed.slice(0, -2).trim();
    const innerMapped = mapTypeName(inner);
    if (!innerMapped) return null;
    return { jsonType: "array", nullable, arrayItemType: inner };
  }

  // Generic Array<T> / List<T>
  const genMatch = /^(?:Array|List)<(.+)>$/.exec(trimmed);
  if (genMatch) {
    return { jsonType: "array", nullable, arrayItemType: genMatch[1].trim() };
  }

  switch (trimmed) {
    case "String":
    case "string":
      return { jsonType: "string", nullable };
    case "Int":
    case "integer":
      return { jsonType: "integer", nullable };
    case "Double":
    case "Float":
    case "number":
      return { jsonType: "number", nullable };
    case "Bool":
    case "Boolean":
    case "boolean":
      return { jsonType: "boolean", nullable };
    case "Object":
    case "object":
      return { jsonType: "object", nullable };
    case "Array":
    case "array":
      return { jsonType: "array", nullable };
    default:
      return null;
  }
}

/** Expand a type name such as `Int[][]` into a full schema, or null when any level is unknown. */
function schemaFromTypeName(rawType: string): JsonSchemaObject | null {
  const mapped = mapTypeName(rawType);
  if (!mapped) return null;
  const schema: JsonSchemaObject = {
    type: mapped.nullable ? [mapped.jsonType, "null"] : mapped.jsonType,
  };
  if (mapped.jsonType === "array") {
    const items = mapped.arrayItemType ? schemaFromTypeName(mapped.arrayItemType) : null;
    if (!items) return null;
    schema.items = items;
  }
  return schema;
}

function normalizeShorthandField(
  fieldName: string,
  fieldObj: Record<string, unknown>,
  fieldNode: JsonObjectNode | undefined,
  path: string,
  diagnostics: ShorthandDiagnostic[],
): { schema: JsonSchemaObject; hasDefault: boolean; explicitRequired?: boolean } | null {
  const rawType = fieldObj.type;
  const typeNode = getObjectProperty(fieldNode, "type");
  if (typeof rawType !== "string" || !rawType.trim()) {
    diagnostics.push({
      code: "SCH007",
      path,
      message: `Field '${fieldName}' must declare a valid 'type'.`,
      span: typeNode?.keySpan ?? fieldNode?.span,
    });
    return null;
  }

  const mapped = mapTypeName(rawType);
  if (!mapped) {
    diagnostics.push({
      code: "SCH007",
      path,
      message: `Unsupported type '${rawType}' for parameter '${fieldName}'.`,
      span: typeNode?.value.span ?? fieldNode?.span,
    });
    return null;
  }

  const schema: JsonSchemaObject = {
    type: mapped.nullable ? [mapped.jsonType, "null"] : mapped.jsonType,
  };

  if (typeof fieldObj.description === "string") schema.description = fieldObj.description;
  if (Array.isArray(fieldObj.enum)) schema.enum = fieldObj.enum;
  if (typeof fieldObj.minLength === "number") schema.minLength = fieldObj.minLength;
  if (typeof fieldObj.maxLength === "number") schema.maxLength = fieldObj.maxLength;
  if (typeof fieldObj.minimum === "number") schema.minimum = fieldObj.minimum;
  if (typeof fieldObj.maximum === "number") schema.maximum = fieldObj.maximum;
  if (typeof fieldObj.minItems === "number") schema.minItems = fieldObj.minItems;
  if (typeof fieldObj.maxItems === "number") schema.maxItems = fieldObj.maxItems;

  const hasDefault = Object.prototype.hasOwnProperty.call(fieldObj, "default");
  if (hasDefault) {
    schema.default = fieldObj.default;
  }

  let explicitRequired: boolean | undefined;
  if (typeof fieldObj.required === "boolean") {
    explicitRequired = fieldObj.required;
    if (explicitRequired && hasDefault) {
      diagnostics.push({
        code: "SCH009",
        path,
        message: `Parameter '${fieldName}' cannot be both required=true and define a default value.`,
        span: getObjectProperty(fieldNode, "required")?.keySpan ?? fieldNode?.span,
      });
    }
  }

  if (mapped.jsonType === "array") {
    if (fieldObj.items && typeof fieldObj.items === "object" && !Array.isArray(fieldObj.items)) {
      const itemsNode = getObjectProperty(fieldNode, "items")?.value;
      const itemsObj = itemsNode?.kind === "object" ? itemsNode : undefined;
      const normItem = normalizeShorthandField(
        `${fieldName}[]`,
        fieldObj.items as Record<string, unknown>,
        itemsObj,
        `${path}[]`,
        diagnostics,
      );
      if (normItem) schema.items = normItem.schema;
    } else if (mapped.arrayItemType) {
      const items = schemaFromTypeName(mapped.arrayItemType);
      if (items) {
        schema.items = items;
      } else {
        diagnostics.push({
          code: "SCH007",
          path,
          message: `Unsupported array item type '${mapped.arrayItemType}' for '${fieldName}'.`,
          span: typeNode?.value.span ?? fieldNode?.span,
        });
        return null;
      }
    } else {
      diagnostics.push({
        code: "SCH009",
        path,
        message: `Array parameter '${fieldName}' must specify 'items' or element type.`,
        span: fieldNode?.span,
      });
      return null;
    }
  }

  if (mapped.jsonType === "object") {
    const nestedRaw = fieldObj.properties ?? fieldObj.fields;
    if (nestedRaw && typeof nestedRaw === "object" && !Array.isArray(nestedRaw)) {
      const nestedNode = getObjectProperty(fieldNode, fieldObj.properties ? "properties" : "fields")?.value;
      const nestedObjNode = nestedNode?.kind === "object" ? nestedNode : undefined;
      const nestedSchema = normalizeShorthandObject(
        nestedRaw as Record<string, unknown>,
        nestedObjNode,
        path,
        diagnostics,
      );
      schema.properties = nestedSchema.properties;
      schema.required = nestedSchema.required;
      schema.additionalProperties = false;
    } else {
      schema.properties = {};
      schema.required = [];
    }
  }

  return { schema, hasDefault, explicitRequired };
}

function normalizeShorthandObject(
  raw: Record<string, unknown>,
  node: JsonObjectNode | undefined,
  label: string,
  diagnostics: ShorthandDiagnostic[],
): JsonSchemaObject {
  const properties: Record<string, JsonSchemaObject> = {};
  const required: string[] = [];

  const entries: Array<{ key: string; value: unknown; keySpan?: JsonSourceSpan; valueNode?: JsonObjectNode }> = node
    ? node.properties
        .filter((p) => !p.duplicate)
        .map((p) => ({
          key: p.key,
          value: astToValue(p.value),
          keySpan: p.keySpan,
          valueNode: p.value.kind === "object" ? p.value : undefined,
        }))
    : Object.entries(raw).map(([key, value]) => ({ key, value }));

  for (const entry of entries) {
    if (!VALID_IDENTIFIER_RE.test(entry.key)) {
      diagnostics.push({
        code: "SCH003",
        path: `${label}.${entry.key}`,
        message: `Invalid identifier '${entry.key}'.`,
        span: entry.keySpan,
      });
      continue;
    }
    if (!entry.value || typeof entry.value !== "object" || Array.isArray(entry.value)) {
      diagnostics.push({
        code: "SCH009",
        path: `${label}.${entry.key}`,
        message: `Parameter '${entry.key}' definition must be an object.`,
        span: entry.keySpan,
      });
      continue;
    }
    const norm = normalizeShorthandField(
      entry.key,
      entry.value as Record<string, unknown>,
      entry.valueNode,
      `${label}.${entry.key}`,
      diagnostics,
    );
    if (!norm) continue;
    properties[entry.key] = norm.schema;

    const isRequired = norm.explicitRequired !== undefined ? norm.explicitRequired : !norm.hasDefault;
    if (isRequired && !norm.hasDefault) {
      required.push(entry.key);
    }
  }

  return {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
}

/**
 * Normalize either a standard JSON Schema object or an Autolang shorthand input/output map
 * into a unified `JsonSchemaObject` preserving declaration order.
 */
export function normalizeManifestSchema(
  raw: Record<string, unknown>,
  node: JsonObjectNode | undefined,
  label: "input" | "output",
): { schema: JsonSchemaObject; diagnostics: ShorthandDiagnostic[]; isShorthand: boolean } {
  if (isStandardJsonSchema(raw)) {
    return {
      schema: raw as JsonSchemaObject,
      diagnostics: [],
      isShorthand: false,
    };
  }
  const diagnostics: ShorthandDiagnostic[] = [];
  const schema = normalizeShorthandObject(raw, node, label, diagnostics);
  return { schema, diagnostics, isShorthand: true };
}
