import type { ParsedSchemaModel, SchemaFieldDef, SchemaTypeKind } from "../schema/parser";

export interface GeneratedClassDef {
  className: string;
  fields: SchemaFieldDef[];
}

export interface GeneratedScheduleMetadata {
  name: string;
  getterName: string;
  inputClassName?: string;
  outputClassName?: string;
  builderClassName: string;
  taskClassName: string;
  hasInputSchema: boolean;
  hasOutputSchema: boolean;
  description?: string;
  params: Array<{
    name: string;
    autolangType: string;
    required: boolean;
    nullable: boolean;
    hasDefault: boolean;
    defaultLiteral?: string;
    description?: string;
  }>;
  outputFields: Array<{
    name: string;
    autolangType: string;
    required: boolean;
    nullable: boolean;
    description?: string;
  }>;
}

export interface GeneratedClientSdk {
  source: string;
  schedules: GeneratedScheduleMetadata[];
  needsStdJson: boolean;
}

export interface GeneratedServerSdk {
  scriptName: string;
  source: string;
  inputClassName?: string;
  outputClassName?: string;
}

export function toGetterName(scriptName: string): string {
  return `get${scriptName.charAt(0).toUpperCase()}${scriptName.slice(1)}`;
}

export function formatAutolangType(type: SchemaTypeKind, nullable: boolean): string {
  let base: string;
  switch (type.kind) {
    case "string":
      base = "String";
      break;
    case "integer":
      base = "Int";
      break;
    case "number":
      base = "Double";
      break;
    case "boolean":
      base = "Bool";
      break;
    case "array":
      if (type.items.type.kind === "string" && !type.items.nullable) base = "String[]";
      else if (type.items.type.kind === "integer" && !type.items.nullable) base = "Int[]";
      else base = `Array<${formatAutolangType(type.items.type, type.items.nullable)}>`;
      break;
    case "object":
      base = type.className;
      break;
  }
  return nullable ? `${base}?` : base;
}

/**
 * Render a string as an Autolang literal. Autolang only knows the escapes
 * `\n \t \r \0 \" \\` and interpolates `$name` / `${expr}`, so a `$` that would start
 * an interpolation ends its literal and the pieces are concatenated.
 */
export function renderStringLiteral(value: string): string {
  const escapes: Record<string, string> = {
    "\\": "\\\\",
    '"': '\\"',
    "\n": "\\n",
    "\t": "\\t",
    "\r": "\\r",
    "\0": "\\0",
  };
  const pieces = value
    .split(/(?<=\$)(?=[\p{L}_{])/u)
    .map((piece) => `"${piece.replace(/[\\"\n\t\r\0]/g, (ch) => escapes[ch])}"`);
  return pieces.length === 1 ? pieces[0] : `(${pieces.join(" + ")})`;
}

export function formatDefaultLiteral(value: unknown, type: SchemaTypeKind, nullable: boolean): string {
  if (value === null) return "null";
  switch (type.kind) {
    case "string":
      return renderStringLiteral(String(value));
    case "integer":
      return String(Math.trunc(Number(value)));
    case "number": {
      const n = Number(value);
      const text = String(n);
      return /[.e]/.test(text) ? text.replace("e+", "e") : `${text}.0`;
    }
    case "boolean":
      return value ? "true" : "false";
    case "array":
      if (Array.isArray(value)) {
        const items = value.map((item) => formatDefaultLiteral(item, type.items.type, type.items.nullable));
        return `[${items.join(", ")}]`;
      }
      return "[]";
    case "object":
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const rec = value as Record<string, unknown>;
        // Positional arguments must follow the generated constructor's order.
        const args = orderFieldsRequiredFirst(type.fields).map((f) => {
          if (Object.prototype.hasOwnProperty.call(rec, f.name)) {
            return formatDefaultLiteral(rec[f.name], f.type, f.nullable);
          }
          return defaultFallbackForField(f);
        });
        return `${type.className}(${args.join(", ")})`;
      }
      return `${type.className}()`;
  }
}

export function defaultFallbackForField(field: SchemaFieldDef): string {
  if (field.hasDefault) {
    return formatDefaultLiteral(field.defaultValue, field.type, field.nullable);
  }
  if (field.nullable || !field.required) return "null";
  switch (field.type.kind) {
    case "string":
      return '""';
    case "integer":
      return "0";
    case "number":
      return "0.0";
    case "boolean":
      return "false";
    case "array":
      return "[]";
    case "object":
      return "null";
  }
}

export function renderAutolangClass(className: string, fields: SchemaFieldDef[]): string {
  if (fields.length === 0) {
    return `@json\nclass ${className}()`;
  }
  const ordered = orderFieldsRequiredFirst(fields);
  const params = ordered.map((f) => {
    const t = formatAutolangType(f.type, f.nullable || (!f.required && !f.hasDefault));
    if (f.hasDefault) {
      return `    val ${f.name}: ${t} = ${formatDefaultLiteral(f.defaultValue, f.type, f.nullable || (!f.required && !f.hasDefault))}`;
    }
    if (!f.required) {
      return `    val ${f.name}: ${t} = null`;
    }
    return `    val ${f.name}: ${t}`;
  });
  return `@json\nclass ${className}(\n${params.join(",\n")}\n)`;
}

export function orderFieldsRequiredFirst(fields: SchemaFieldDef[]): SchemaFieldDef[] {
  const required = fields.filter((f) => f.required && !f.hasDefault);
  const optional = fields.filter((f) => !(f.required && !f.hasDefault));
  return [...required, ...optional];
}

export function emitSchemaClasses(model: ParsedSchemaModel): string[] {
  const parts: string[] = [];
  for (const nested of model.nestedClasses) {
    parts.push(renderAutolangClass(nested.className, nested.fields));
  }
  parts.push(renderAutolangClass(model.rootClassName, model.root));
  return parts;
}

/** Statements that turn the fields in scope into `__payload: Json` through the generated `@json` class. */
export function renderPayloadDeclaration(className: string, orderedFields: SchemaFieldDef[]): string {
  return `val __payload: Json = ${className}(${orderedFields.map((f) => f.name).join(", ")})`;
}
