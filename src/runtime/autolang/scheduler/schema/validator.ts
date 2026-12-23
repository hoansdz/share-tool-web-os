import type { JsonSchemaObject } from "../contracts/types";
import { parseObjectJsonSchema, type SchemaFieldDef, type SchemaTypeKind } from "./parser";

export interface SchemaValidationIssue {
  path: string;
  message: string;
}

export interface SchemaValidationResult {
  ok: boolean;
  value: Record<string, unknown>;
  issues: SchemaValidationIssue[];
}

function validateValue(
  value: unknown,
  type: SchemaTypeKind,
  nullable: boolean,
  path: string,
  issues: SchemaValidationIssue[],
): unknown {
  if (value === null) {
    if (!nullable) {
      issues.push({ path, message: "Giá trị không được phép là null." });
    }
    return null;
  }

  switch (type.kind) {
    case "string": {
      if (typeof value !== "string") {
        issues.push({ path, message: "Phải là chuỗi (string)." });
        return value;
      }
      if (type.minLength !== undefined && value.length < type.minLength) {
        issues.push({ path, message: `Độ dài tối thiểu là ${type.minLength}.` });
      }
      if (type.maxLength !== undefined && value.length > type.maxLength) {
        issues.push({ path, message: `Độ dài tối đa là ${type.maxLength}.` });
      }
      if (type.enumValues && !type.enumValues.includes(value)) {
        issues.push({ path, message: `Giá trị phải thuộc danh sách: ${type.enumValues.join(", ")}.` });
      }
      return value;
    }
    case "integer": {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        issues.push({ path, message: "Phải là số nguyên (integer)." });
        return value;
      }
      if (type.minimum !== undefined && value < type.minimum) {
        issues.push({ path, message: `Giá trị tối thiểu là ${type.minimum}.` });
      }
      if (type.maximum !== undefined && value > type.maximum) {
        issues.push({ path, message: `Giá trị tối đa là ${type.maximum}.` });
      }
      if (type.enumValues && !type.enumValues.includes(value)) {
        issues.push({ path, message: `Giá trị phải thuộc danh sách: ${type.enumValues.join(", ")}.` });
      }
      return value;
    }
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        issues.push({ path, message: "Phải là số thực (number)." });
        return value;
      }
      if (type.minimum !== undefined && value < type.minimum) {
        issues.push({ path, message: `Giá trị tối thiểu là ${type.minimum}.` });
      }
      if (type.maximum !== undefined && value > type.maximum) {
        issues.push({ path, message: `Giá trị tối đa là ${type.maximum}.` });
      }
      if (type.enumValues && !type.enumValues.includes(value)) {
        issues.push({ path, message: `Giá trị phải thuộc danh sách: ${type.enumValues.join(", ")}.` });
      }
      return value;
    }
    case "boolean": {
      if (typeof value !== "boolean") {
        issues.push({ path, message: "Phải là giá trị đúng/sai (boolean)." });
      }
      return value;
    }
    case "array": {
      if (!Array.isArray(value)) {
        issues.push({ path, message: "Phải là mảng (array)." });
        return value;
      }
      if (type.minItems !== undefined && value.length < type.minItems) {
        issues.push({ path, message: `Số phần tử tối thiểu là ${type.minItems}.` });
      }
      if (type.maxItems !== undefined && value.length > type.maxItems) {
        issues.push({ path, message: `Số phần tử tối đa là ${type.maxItems}.` });
      }
      return value.map((item, idx) =>
        validateValue(item, type.items.type, type.items.nullable, `${path}[${idx}]`, issues),
      );
    }
    case "object": {
      if (typeof value !== "object" || Array.isArray(value)) {
        issues.push({ path, message: "Phải là đối tượng (object)." });
        return value;
      }
      return validateFields(
        value as Record<string, unknown>,
        type.fields,
        type.additionalProperties,
        path,
        issues,
      );
    }
  }
}

function validateFields(
  input: Record<string, unknown>,
  fields: SchemaFieldDef[],
  additionalProperties: boolean,
  basePath: string,
  issues: SchemaValidationIssue[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const known = new Set<string>();

  for (const field of fields) {
    known.add(field.name);
    const fieldPath = basePath ? `${basePath}.${field.name}` : field.name;
    const isPresent = Object.prototype.hasOwnProperty.call(input, field.name) && input[field.name] !== undefined;

    // The generated SDK writes `null` for an optional field that was left out.
    const isOmittedOptional =
      isPresent && input[field.name] === null && !field.required && !field.nullable && !field.hasDefault;
    if (isOmittedOptional) continue;

    if (!isPresent) {
      if (field.hasDefault) {
        // The default itself was checked with the schema; this fills in nested defaults.
        out[field.name] = validateValue(structuredClone(field.defaultValue), field.type, field.nullable, fieldPath, []);
      } else if (field.required) {
        issues.push({ path: fieldPath, message: `Thiếu thuộc tính bắt buộc "${field.name}".` });
      }
      continue;
    }

    out[field.name] = validateValue(input[field.name], field.type, field.nullable, fieldPath, issues);
  }

  for (const key of Object.keys(input)) {
    if (!known.has(key)) {
      if (!additionalProperties) {
        const fieldPath = basePath ? `${basePath}.${key}` : key;
        issues.push({ path: fieldPath, message: `Thuộc tính không được khai báo: "${key}".` });
      } else {
        out[key] = input[key];
      }
    }
  }

  return out;
}

/**
 * Validate a JSON payload against a Schedule object schema and apply default values.
 * Distinguishes missing properties (applies default / fails if required) from explicit `null`.
 */
export function validateAndApplyDefaults(
  schema: JsonSchemaObject,
  rawInput: unknown,
  label = "input",
): SchemaValidationResult {
  const parsed = parseObjectJsonSchema(schema, "__ValidateRoot", { label });
  if (!parsed.model) {
    return {
      ok: false,
      value: {},
      issues: parsed.errors.map((e) => ({ path: e.path, message: e.message })),
    };
  }

  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    return {
      ok: false,
      value: {},
      issues: [{ path: label, message: "Dữ liệu phải là một đối tượng JSON." }],
    };
  }

  const issues: SchemaValidationIssue[] = [];
  const value = validateFields(
    rawInput as Record<string, unknown>,
    parsed.model.root,
    parsed.model.additionalProperties,
    label,
    issues,
  );

  return {
    ok: issues.length === 0,
    value,
    issues,
  };
}
