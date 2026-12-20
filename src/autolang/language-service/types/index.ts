export interface TypeRef {
  name: string;
  nullable: boolean;
  isArray?: boolean;
  typeArgs?: TypeRef[];
}

export const UNKNOWN_TYPE: TypeRef = { name: "Any", nullable: false };
export const VOID_TYPE: TypeRef = { name: "Void", nullable: false };
export const STRING_TYPE: TypeRef = { name: "String", nullable: false };
export const INT_TYPE: TypeRef = { name: "Int", nullable: false };
export const DOUBLE_TYPE: TypeRef = { name: "Double", nullable: false };
export const BOOL_TYPE: TypeRef = { name: "Bool", nullable: false };

export function parseTypeString(raw: string): TypeRef {
  let trimmed = raw.trim();
  if (!trimmed) return UNKNOWN_TYPE;

  let nullable = false;
  if (trimmed.endsWith("?")) {
    nullable = true;
    trimmed = trimmed.slice(0, -1).trim();
  }

  if (trimmed.endsWith("[]")) {
    const inner = parseTypeString(trimmed.slice(0, -2));
    return { name: "Array", nullable, isArray: true, typeArgs: [inner] };
  }

  const lt = trimmed.indexOf("<");
  if (lt > 0 && trimmed.endsWith(">")) {
    const base = trimmed.slice(0, lt).trim();
    const innerRaw = trimmed.slice(lt + 1, -1).trim();
    const args = splitTopLevelArgs(innerRaw).map((a) => parseTypeString(a));
    return {
      name: base,
      nullable,
      isArray: base === "Array" || base === "List",
      typeArgs: args,
    };
  }

  if (trimmed === "Boolean") {
    return { name: "Bool", nullable };
  }

  return { name: trimmed, nullable };
}

function splitTopLevelArgs(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "<" || ch === "(") depth += 1;
    else if (ch === ">" || ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

export function formatType(type: TypeRef | undefined): string {
  if (!type) return "Any";
  let base: string;
  if (type.isArray && type.typeArgs && type.typeArgs.length === 1) {
    const inner = type.typeArgs[0];
    if ((inner.name === "String" || inner.name === "Int") && !inner.nullable && !inner.isArray) {
      base = `${inner.name}[]`;
    } else {
      base = `Array<${formatType(inner)}>`;
    }
  } else if (type.typeArgs && type.typeArgs.length > 0) {
    base = `${type.name}<${type.typeArgs.map(formatType).join(", ")}>`;
  } else {
    base = type.name;
  }
  return type.nullable ? `${base}?` : base;
}

export function unwrapNullable(type: TypeRef): TypeRef {
  return type.nullable ? { ...type, nullable: false } : type;
}
