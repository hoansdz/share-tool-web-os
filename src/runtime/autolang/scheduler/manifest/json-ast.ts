export interface JsonSourceSpan {
  offset: number;
  endOffset: number;
  line: number;
  column: number;
}

export type JsonAstNode =
  | JsonObjectNode
  | JsonArrayNode
  | JsonStringNode
  | JsonNumberNode
  | JsonBooleanNode
  | JsonNullNode;

export interface JsonPropertyNode {
  key: string;
  keySpan: JsonSourceSpan;
  value: JsonAstNode;
  duplicate?: boolean;
}

export interface JsonObjectNode {
  kind: "object";
  span: JsonSourceSpan;
  properties: JsonPropertyNode[];
}

export interface JsonArrayNode {
  kind: "array";
  span: JsonSourceSpan;
  elements: JsonAstNode[];
}

export interface JsonStringNode {
  kind: "string";
  span: JsonSourceSpan;
  value: string;
}

export interface JsonNumberNode {
  kind: "number";
  span: JsonSourceSpan;
  value: number;
  raw: string;
}

export interface JsonBooleanNode {
  kind: "boolean";
  span: JsonSourceSpan;
  value: boolean;
}

export interface JsonNullNode {
  kind: "null";
  span: JsonSourceSpan;
}

export interface JsonAstError {
  code?: string;
  message: string;
  span: JsonSourceSpan;
}

export interface JsonAstParseResult {
  root?: JsonAstNode;
  errors: JsonAstError[];
  duplicateProperties: Array<{
    key: string;
    path: string;
    span: JsonSourceSpan;
  }>;
}

/**
 * Recursive-descent JSON parser preserving exact source offset, line, and column
 * for every node and detecting duplicate object properties (SCH010).
 * Does not use regex for JSON structure parsing.
 */
export function parseJsonAst(source: string): JsonAstParseResult {
  const errors: JsonAstError[] = [];
  const duplicateProperties: JsonAstParseResult["duplicateProperties"] = [];
  const len = source.length;
  let pos = 0;
  let line = 1;
  let col = 1;

  function mark(): { offset: number; line: number; column: number } {
    return { offset: pos, line, column: col };
  }

  function makeSpan(start: { offset: number; line: number; column: number }, endOffset = pos): JsonSourceSpan {
    return {
      offset: start.offset,
      endOffset,
      line: start.line,
      column: start.column,
    };
  }

  function advance(): string {
    const ch = source[pos++];
    if (ch === "\n") {
      line += 1;
      col = 1;
    } else if (ch === "\r") {
      if (pos < len && source[pos] === "\n") {
        pos += 1;
      }
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
    return ch;
  }

  function skipWs(): void {
    while (pos < len) {
      const ch = source[pos];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        advance();
      } else {
        break;
      }
    }
  }

  function parseStringLiteral(): { value: string; span: JsonSourceSpan } | null {
    const start = mark();
    if (source[pos] !== '"') {
      errors.push({ message: "Expected string literal.", span: makeSpan(start) });
      return null;
    }
    advance(); // opening quote
    let out = "";
    while (pos < len) {
      const ch = source[pos];
      if (ch === '"') {
        advance();
        return { value: out, span: makeSpan(start) };
      }
      if (ch === "\\") {
        advance();
        if (pos >= len) {
          errors.push({ message: "Unterminated escape sequence in string.", span: makeSpan(start) });
          return null;
        }
        const esc = advance();
        switch (esc) {
          case '"':
            out += '"';
            break;
          case "\\":
            out += "\\";
            break;
          case "/":
            out += "/";
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "n":
            out += "\n";
            break;
          case "r":
            out += "\r";
            break;
          case "t":
            out += "\t";
            break;
          case "u": {
            const hex = source.slice(pos, pos + 4);
            if (hex.length < 4) {
              errors.push({ message: "Invalid unicode escape sequence.", span: makeSpan(mark()) });
              return null;
            }
            const code = Number.parseInt(hex, 16);
            if (Number.isNaN(code)) {
              errors.push({ message: "Invalid unicode escape sequence.", span: makeSpan(mark()) });
              return null;
            }
            for (let i = 0; i < 4; i += 1) advance();
            out += String.fromCharCode(code);
            break;
          }
          default:
            errors.push({ message: `Invalid escape character '\\${esc}'.`, span: makeSpan(mark()) });
            return null;
        }
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) {
        errors.push({ message: "Unescaped control character in string.", span: makeSpan(mark()) });
        return null;
      }
      out += advance();
    }
    errors.push({ message: "Unterminated string literal.", span: makeSpan(start) });
    return null;
  }

  function isDigit(ch: string): boolean {
    return ch >= "0" && ch <= "9";
  }

  function parseNumber(): JsonNumberNode | null {
    const start = mark();
    let raw = "";
    if (source[pos] === "-") raw += advance();
    if (pos >= len || !isDigit(source[pos])) {
      errors.push({ message: "Invalid number literal.", span: makeSpan(start) });
      return null;
    }
    if (source[pos] === "0") {
      raw += advance();
    } else {
      while (pos < len && isDigit(source[pos])) raw += advance();
    }
    if (pos < len && source[pos] === ".") {
      raw += advance();
      if (pos >= len || !isDigit(source[pos])) {
        errors.push({ message: "Invalid fractional part in number.", span: makeSpan(start) });
        return null;
      }
      while (pos < len && isDigit(source[pos])) raw += advance();
    }
    if (pos < len && (source[pos] === "e" || source[pos] === "E")) {
      raw += advance();
      if (pos < len && (source[pos] === "+" || source[pos] === "-")) raw += advance();
      if (pos >= len || !isDigit(source[pos])) {
        errors.push({ message: "Invalid exponent in number.", span: makeSpan(start) });
        return null;
      }
      while (pos < len && isDigit(source[pos])) raw += advance();
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      errors.push({ message: `Number literal out of finite range: ${raw}`, span: makeSpan(start) });
      return null;
    }
    return { kind: "number", span: makeSpan(start), value, raw };
  }

  function expectKeyword(kw: string): boolean {
    for (let i = 0; i < kw.length; i += 1) {
      if (source[pos] !== kw[i]) return false;
      advance();
    }
    return true;
  }

  function parseObject(path: string): JsonObjectNode | null {
    const start = mark();
    advance(); // '{'
    skipWs();
    const properties: JsonPropertyNode[] = [];
    const seen = new Set<string>();

    if (pos < len && source[pos] === "}") {
      advance();
      return { kind: "object", span: makeSpan(start), properties };
    }

    while (pos < len) {
      skipWs();
      if (source[pos] !== '"') {
        errors.push({ message: "Expected property name string.", span: makeSpan(mark()) });
        return null;
      }
      const keyParsed = parseStringLiteral();
      if (!keyParsed) return null;

      skipWs();
      if (source[pos] !== ":") {
        errors.push({ message: "Expected ':' after property name.", span: makeSpan(mark()) });
        return null;
      }
      advance(); // ':'
      skipWs();

      const propPath = path ? `${path}.${keyParsed.value}` : keyParsed.value;
      const isDuplicate = seen.has(keyParsed.value);
      if (isDuplicate) {
        duplicateProperties.push({
          key: keyParsed.value,
          path: propPath,
          span: keyParsed.span,
        });
      } else {
        seen.add(keyParsed.value);
      }

      const value = parseValue(propPath);
      if (!value) return null;

      properties.push({
        key: keyParsed.value,
        keySpan: keyParsed.span,
        value,
        ...(isDuplicate ? { duplicate: true } : {}),
      });

      skipWs();
      if (pos >= len) {
        errors.push({ message: "Unterminated JSON object.", span: makeSpan(start) });
        return null;
      }
      if (source[pos] === ",") {
        advance();
        skipWs();
        continue;
      }
      if (source[pos] === "}") {
        advance();
        return { kind: "object", span: makeSpan(start), properties };
      }
      errors.push({ message: "Expected ',' or '}' in JSON object.", span: makeSpan(mark()) });
      return null;
    }

    errors.push({ message: "Unterminated JSON object.", span: makeSpan(start) });
    return null;
  }

  function parseArray(path: string): JsonArrayNode | null {
    const start = mark();
    advance(); // '['
    skipWs();
    const elements: JsonAstNode[] = [];

    if (pos < len && source[pos] === "]") {
      advance();
      return { kind: "array", span: makeSpan(start), elements };
    }

    while (pos < len) {
      skipWs();
      const el = parseValue(`${path}[${elements.length}]`);
      if (!el) return null;
      elements.push(el);
      skipWs();
      if (pos >= len) {
        errors.push({ message: "Unterminated JSON array.", span: makeSpan(start) });
        return null;
      }
      if (source[pos] === ",") {
        advance();
        skipWs();
        continue;
      }
      if (source[pos] === "]") {
        advance();
        return { kind: "array", span: makeSpan(start), elements };
      }
      errors.push({ message: "Expected ',' or ']' in JSON array.", span: makeSpan(mark()) });
      return null;
    }

    errors.push({ message: "Unterminated JSON array.", span: makeSpan(start) });
    return null;
  }

  function parseValue(path: string): JsonAstNode | null {
    skipWs();
    if (pos >= len) {
      errors.push({ message: "Unexpected end of JSON input.", span: makeSpan(mark()) });
      return null;
    }
    const ch = source[pos];
    if (ch === "{") return parseObject(path);
    if (ch === "[") return parseArray(path);
    if (ch === '"') {
      const s = parseStringLiteral();
      return s ? { kind: "string", span: s.span, value: s.value } : null;
    }
    if (ch === "-" || isDigit(ch)) return parseNumber();
    if (ch === "t") {
      const start = mark();
      if (expectKeyword("true")) return { kind: "boolean", span: makeSpan(start), value: true };
      errors.push({ message: "Invalid token in JSON.", span: makeSpan(start) });
      return null;
    }
    if (ch === "f") {
      const start = mark();
      if (expectKeyword("false")) return { kind: "boolean", span: makeSpan(start), value: false };
      errors.push({ message: "Invalid token in JSON.", span: makeSpan(start) });
      return null;
    }
    if (ch === "n") {
      const start = mark();
      if (expectKeyword("null")) return { kind: "null", span: makeSpan(start) };
      errors.push({ message: "Invalid token in JSON.", span: makeSpan(start) });
      return null;
    }
    errors.push({ message: `Unexpected character '${ch}' in JSON.`, span: makeSpan(mark()) });
    return null;
  }

  const root = parseValue("");
  skipWs();
  if (root && pos < len) {
    errors.push({ message: `Unexpected trailing content after JSON root.`, span: makeSpan(mark()) });
  }

  return {
    ...(root ? { root } : {}),
    errors,
    duplicateProperties,
  };
}

export function getObjectProperty(node: JsonObjectNode | undefined, key: string): JsonPropertyNode | undefined {
  if (!node || node.kind !== "object") return undefined;
  return node.properties.find((p) => p.key === key && !p.duplicate);
}

export function astToValue(node: JsonAstNode): unknown {
  switch (node.kind) {
    case "string":
    case "number":
    case "boolean":
      return node.value;
    case "null":
      return null;
    case "array":
      return node.elements.map(astToValue);
    case "object": {
      const out: Record<string, unknown> = {};
      for (const prop of node.properties) {
        if (!prop.duplicate) {
          out[prop.key] = astToValue(prop.value);
        }
      }
      return out;
    }
  }
}
