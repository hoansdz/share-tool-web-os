import type { JsonSchemaObject } from "../contracts/types";

export type SchemaTypeKind =
  | { kind: "string"; enumValues?: string[]; minLength?: number; maxLength?: number }
  | { kind: "integer"; enumValues?: number[]; minimum?: number; maximum?: number }
  | { kind: "number"; enumValues?: number[]; minimum?: number; maximum?: number }
  | { kind: "boolean" }
  | { kind: "array"; items: SchemaFieldType; minItems?: number; maxItems?: number }
  | {
      kind: "object";
      className: string;
      fields: SchemaFieldDef[];
      additionalProperties: boolean;
    };

export interface SchemaFieldType {
  type: SchemaTypeKind;
  nullable: boolean;
  description?: string;
}

export interface SchemaFieldDef {
  name: string;
  type: SchemaTypeKind;
  required: boolean;
  nullable: boolean;
  hasDefault: boolean;
  defaultValue?: unknown;
  description?: string;
}

export interface SchemaParseError {
  code?: string;
  path: string;
  message: string;
  field?: string;
}

export interface ParsedSchemaModel {
  rootClassName: string;
  root: SchemaFieldDef[];
  nestedClasses: Array<{
    className: string;
    fields: SchemaFieldDef[];
  }>;
  additionalProperties: boolean;
}

const SUPPORTED_KEYWORDS = new Set([
  "type",
  "description",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "enum",
  "default",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
]);

const VALID_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Words that match the identifier pattern but cannot name a parameter or function in
 * Autolang: keywords, literals, and the type names generated code refers to.
 */
export const AUTOLANG_RESERVED_WORDS: ReadonlySet<string> = new Set([
  "and", "as", "break", "catch", "class", "const", "constructor", "continue", "else", "enum",
  "extends", "finally", "for", "fun", "if", "import", "in", "is", "native", "not", "operator",
  "or", "override", "private", "protected", "public", "return", "static", "throw", "try", "val",
  "var", "when", "while", "null", "true", "false",
  "Array", "Bool", "Double", "Int", "Json", "String", "Void",
]);

export function sanitizeClassSegment(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_]/g, "_");
  if (!cleaned) return "Field";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function normalizeSchemaType(
  rawType: unknown,
  path: string,
  errors: SchemaParseError[],
): { baseType: string; nullable: boolean } | null {
  if (typeof rawType === "string") {
    if (["string", "integer", "number", "boolean", "array", "object"].includes(rawType)) {
      return { baseType: rawType, nullable: false };
    }
    errors.push({ code: "SCH007", path, message: `Kiểu schema không được hỗ trợ: "${rawType}".` });
    return null;
  }
  if (Array.isArray(rawType)) {
    const nonNull = rawType.filter((t) => t !== "null");
    const nullable = rawType.includes("null");
    if (nonNull.length === 1 && typeof nonNull[0] === "string") {
      if (["string", "integer", "number", "boolean", "array", "object"].includes(nonNull[0])) {
        return { baseType: nonNull[0], nullable };
      }
    }
    errors.push({ code: "SCH007", path, message: `Tổ hợp kiểu schema không được hỗ trợ: ${JSON.stringify(rawType)}.` });
    return null;
  }
  errors.push({ code: "SCH007", path, message: "Thiếu thuộc tính type hợp lệ trong schema." });
  return null;
}

function validateDefaultAgainstType(
  value: unknown,
  type: SchemaTypeKind,
  nullable: boolean,
  path: string,
  errors: SchemaParseError[],
): void {
  if (value === null) {
    if (!nullable) {
      errors.push({ code: "SCH002", path, message: "Giá trị mặc định null không hợp lệ khi trường không cho phép null." });
    }
    return;
  }

  switch (type.kind) {
    case "string":
      if (typeof value !== "string") {
        errors.push({ code: "SCH002", path, message: "Giá trị mặc định phải là chuỗi (string)." });
        return;
      }
      if (type.enumValues && !type.enumValues.includes(value)) {
        errors.push({ code: "SCH006", path, message: `Giá trị mặc định "${value}" không nằm trong enum.` });
      }
      if (type.minLength !== undefined && value.length < type.minLength) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định ngắn hơn minLength (${type.minLength}).` });
      }
      if (type.maxLength !== undefined && value.length > type.maxLength) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định dài hơn maxLength (${type.maxLength}).` });
      }
      break;
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value)) {
        errors.push({ code: "SCH002", path, message: "Giá trị mặc định phải là số nguyên (integer)." });
        return;
      }
      if (type.enumValues && !type.enumValues.includes(value)) {
        errors.push({ code: "SCH006", path, message: `Giá trị mặc định ${value} không nằm trong enum.` });
      }
      if (type.minimum !== undefined && value < type.minimum) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định nhỏ hơn minimum (${type.minimum}).` });
      }
      if (type.maximum !== undefined && value > type.maximum) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định lớn hơn maximum (${type.maximum}).` });
      }
      break;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) {
        errors.push({ code: "SCH002", path, message: "Giá trị mặc định phải là số thực (number)." });
        return;
      }
      if (type.enumValues && !type.enumValues.includes(value)) {
        errors.push({ code: "SCH006", path, message: `Giá trị mặc định ${value} không nằm trong enum.` });
      }
      if (type.minimum !== undefined && value < type.minimum) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định nhỏ hơn minimum (${type.minimum}).` });
      }
      if (type.maximum !== undefined && value > type.maximum) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định lớn hơn maximum (${type.maximum}).` });
      }
      break;
    case "boolean":
      if (typeof value !== "boolean") {
        errors.push({ code: "SCH002", path, message: "Giá trị mặc định phải là boolean." });
      }
      break;
    case "array":
      if (!Array.isArray(value)) {
        errors.push({ code: "SCH002", path, message: "Giá trị mặc định phải là mảng (array)." });
        return;
      }
      if (type.minItems !== undefined && value.length < type.minItems) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định ít hơn minItems (${type.minItems}).` });
      }
      if (type.maxItems !== undefined && value.length > type.maxItems) {
        errors.push({ code: "SCH005", path, message: `Giá trị mặc định nhiều hơn maxItems (${type.maxItems}).` });
      }
      value.forEach((item, idx) =>
        validateDefaultAgainstType(item, type.items.type, type.items.nullable, `${path}[${idx}]`, errors),
      );
      break;
    case "object":
      if (typeof value !== "object" || Array.isArray(value)) {
        errors.push({ code: "SCH002", path, message: "Giá trị mặc định phải là đối tượng (object)." });
        return;
      }
      for (const field of type.fields) {
        const fieldPath = `${path}.${field.name}`;
        if (!Object.prototype.hasOwnProperty.call(value, field.name)) {
          if (field.required && !field.hasDefault) {
            errors.push({ code: "SCH002", path: fieldPath, message: `Giá trị mặc định thiếu thuộc tính bắt buộc "${field.name}".` });
          }
          continue;
        }
        const fieldValue = (value as Record<string, unknown>)[field.name];
        if (fieldValue === null && !field.required && !field.hasDefault) continue;
        validateDefaultAgainstType(fieldValue, field.type, field.nullable, fieldPath, errors);
      }
      if (!type.additionalProperties) {
        for (const key of Object.keys(value)) {
          if (!type.fields.some((field) => field.name === key)) {
            errors.push({ code: "SCH002", path: `${path}.${key}`, message: `Giá trị mặc định có thuộc tính không được khai báo: "${key}".` });
          }
        }
      }
      break;
  }
}

function parseNode(
  schema: unknown,
  path: string,
  classPrefix: string,
  nestedClasses: Array<{ className: string; fields: SchemaFieldDef[] }>,
  errors: SchemaParseError[],
): SchemaFieldType | null {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    errors.push({ path, message: "Schema phải là một đối tượng JSON." });
    return null;
  }

  const obj = schema as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!SUPPORTED_KEYWORDS.has(key)) {
      errors.push({ path, message: `Từ khóa JSON Schema chưa được hỗ trợ: "${key}".` });
    }
  }

  const norm = normalizeSchemaType(obj.type, path, errors);
  if (!norm) return null;

  const description = typeof obj.description === "string" ? obj.description : undefined;

  if (norm.baseType === "string") {
    let enumValues: string[] | undefined;
    if (obj.enum !== undefined) {
      if (!Array.isArray(obj.enum) || obj.enum.length === 0 || !obj.enum.every((v) => typeof v === "string")) {
        errors.push({ path, message: "enum cho string phải là mảng chuỗi không rỗng." });
      } else {
        enumValues = obj.enum as string[];
      }
    }
    return {
      nullable: norm.nullable,
      description,
      type: {
        kind: "string",
        ...(enumValues ? { enumValues } : {}),
        ...(typeof obj.minLength === "number" ? { minLength: obj.minLength } : {}),
        ...(typeof obj.maxLength === "number" ? { maxLength: obj.maxLength } : {}),
      },
    };
  }

  if (norm.baseType === "integer" || norm.baseType === "number") {
    let enumValues: number[] | undefined;
    if (obj.enum !== undefined) {
      const check = norm.baseType === "integer"
        ? (v: unknown) => typeof v === "number" && Number.isInteger(v)
        : (v: unknown) => typeof v === "number" && Number.isFinite(v);
      if (!Array.isArray(obj.enum) || obj.enum.length === 0 || !obj.enum.every(check)) {
        errors.push({ path, message: `enum cho ${norm.baseType} không hợp lệ.` });
      } else {
        enumValues = obj.enum as number[];
      }
    }
    return {
      nullable: norm.nullable,
      description,
      type: {
        kind: norm.baseType,
        ...(enumValues ? { enumValues } : {}),
        ...(typeof obj.minimum === "number" ? { minimum: obj.minimum } : {}),
        ...(typeof obj.maximum === "number" ? { maximum: obj.maximum } : {}),
      },
    };
  }

  if (norm.baseType === "boolean") {
    return {
      nullable: norm.nullable,
      description,
      type: { kind: "boolean" },
    };
  }

  if (norm.baseType === "array") {
    if (!obj.items) {
      errors.push({ path, message: "Schema kiểu array bắt buộc khai báo thuộc tính items." });
      return null;
    }
    const items = parseNode(obj.items, `${path}[]`, `${classPrefix}Item`, nestedClasses, errors);
    if (!items) return null;
    return {
      nullable: norm.nullable,
      description,
      type: {
        kind: "array",
        items,
        ...(typeof obj.minItems === "number" ? { minItems: obj.minItems } : {}),
        ...(typeof obj.maxItems === "number" ? { maxItems: obj.maxItems } : {}),
      },
    };
  }

  // object
  const propsObj = obj.properties;
  if (propsObj !== undefined && (typeof propsObj !== "object" || propsObj === null || Array.isArray(propsObj))) {
    errors.push({ path, message: "Thuộc tính properties phải là đối tượng JSON." });
    return null;
  }

  const properties = (propsObj ?? {}) as Record<string, unknown>;
  const requiredList = Array.isArray(obj.required) ? obj.required : [];
  if (obj.required !== undefined && !requiredList.every((r) => typeof r === "string")) {
    errors.push({ path, message: "Thuộc tính required phải là mảng tên chuỗi." });
    return null;
  }
  const requiredSet = new Set(requiredList as string[]);
  for (const reqName of requiredSet) {
    if (!(reqName in properties)) {
      errors.push({
        code: "SCH008",
        path,
        field: reqName,
        message: `Required field '${reqName}' does not exist in properties.`,
      });
    }
  }

  const fields: SchemaFieldDef[] = [];
  for (const [propName, propSchema] of Object.entries(properties)) {
    if (!VALID_IDENTIFIER_RE.test(propName)) {
      errors.push({
        code: "SCH003",
        path: `${path}.${propName}`,
        field: propName,
        message: `Tên thuộc tính "${propName}" không phải identifier Autolang hợp lệ.`,
      });
      continue;
    }
    if (AUTOLANG_RESERVED_WORDS.has(propName)) {
      errors.push({
        code: "SCH003",
        path: `${path}.${propName}`,
        field: propName,
        message: `Tên thuộc tính "${propName}" trùng với từ khóa hoặc kiểu dữ liệu của Autolang.`,
      });
      continue;
    }
    const childPrefix = `${classPrefix}_${sanitizeClassSegment(propName)}`;
    const parsedField = parseNode(propSchema, `${path}.${propName}`, childPrefix, nestedClasses, errors);
    if (!parsedField) continue;

    const rawProp = propSchema as Record<string, unknown>;
    const hasDefault = Object.prototype.hasOwnProperty.call(rawProp, "default");
    if (hasDefault) {
      validateDefaultAgainstType(rawProp.default, parsedField.type, parsedField.nullable, `${path}.${propName}`, errors);
    }

    fields.push({
      name: propName,
      type: parsedField.type,
      required: requiredSet.has(propName),
      nullable: parsedField.nullable,
      hasDefault,
      ...(hasDefault ? { defaultValue: rawProp.default } : {}),
      ...(parsedField.description ? { description: parsedField.description } : {}),
    });
  }

  const additionalProperties = obj.additionalProperties === undefined ? true : Boolean(obj.additionalProperties);
  // `tags[]` and `tagsItem` (or `a.b` and `a_B`) would otherwise share one class name.
  let className = classPrefix;
  while (nestedClasses.some((c) => c.className === className)) className += "_";
  nestedClasses.push({ className, fields });

  return {
    nullable: norm.nullable,
    description,
    type: {
      kind: "object",
      className,
      fields,
      additionalProperties,
    },
  };
}

/**
 * Parse a root object JSON Schema into our internal typed model.
 * Rejects unsupported keywords and validates defaults strictly.
 */
export function parseObjectJsonSchema(
  schema: JsonSchemaObject,
  rootClassName: string,
  options: { reservedRootFields?: readonly string[]; label?: string; enforceParamOrder?: boolean } = {},
): { model?: ParsedSchemaModel; errors: SchemaParseError[] } {
  const errors: SchemaParseError[] = [];
  const label = options.label ?? "schema";
  const nestedClasses: Array<{ className: string; fields: SchemaFieldDef[] }> = [];

  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { errors: [{ path: label, message: "Schema gốc phải là đối tượng JSON." }] };
  }
  if (schema.type !== "object") {
    return { errors: [{ path: label, message: "Schema gốc phải có type là \"object\"." }] };
  }

  const parsed = parseNode(schema, label, rootClassName, nestedClasses, errors);
  if (!parsed || parsed.type.kind !== "object") {
    return { errors };
  }

  if (options.reservedRootFields && options.reservedRootFields.length > 0) {
    const reserved = new Set(options.reservedRootFields);
    for (const field of parsed.type.fields) {
      if (reserved.has(field.name)) {
        errors.push({
          code: "SCH004",
          path: `${label}.${field.name}`,
          field: field.name,
          message: `Tên thuộc tính "${field.name}" là từ khóa hệ thống dành riêng.`,
        });
      }
    }
  }

  // SCH001: Required parameter cannot appear after default/optional parameter
  if (options.enforceParamOrder) {
    let firstDefaultField: string | null = null;
    for (const field of parsed.type.fields) {
      const isOptional = field.hasDefault || !field.required;
      if (isOptional) {
        if (firstDefaultField === null) {
          firstDefaultField = field.name;
        }
      } else if (firstDefaultField !== null) {
        errors.push({
          code: "SCH001",
          path: `${label}.${field.name}`,
          field: field.name,
          message: `Required parameter '${field.name}' cannot appear after default parameter '${firstDefaultField}'.`,
        });
      }
    }
  }

  // Remove root class from nested list so callers can emit nested dependencies first cleanly.
  const onlyNested = nestedClasses.filter((c) => c.className !== rootClassName);

  if (errors.length > 0) {
    return { errors };
  }

  return {
    model: {
      rootClassName,
      root: parsed.type.fields,
      nestedClasses: onlyNested,
      additionalProperties: parsed.type.additionalProperties,
    },
    errors: [],
  };
}
