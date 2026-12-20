export type TokenKind =
  | "keyword"
  | "identifier"
  | "number"
  | "string"
  | "char"
  | "comment"
  | "annotation"
  | "punctuation"
  | "operator"
  | "eof";

export interface Token {
  kind: TokenKind;
  value: string;
  start: number;
  end: number;
  line: number;
  column: number;
}

export const AUTOLANG_KEYWORDS = new Set([
  "class",
  "constructor",
  "enum",
  "fun",
  "val",
  "let",
  "var",
  "typealias",
  "static",
  "lateinit",
  "public",
  "private",
  "protected",
  "extends",
  "override",
  "operator",
  "return",
  "if",
  "else",
  "when",
  "while",
  "for",
  "in",
  "until",
  "step",
  "try",
  "catch",
  "finally",
  "true",
  "false",
  "null",
  "this",
  "super",
  "is",
  "as",
  "to",
  "and",
  "or",
  "not",
  "it",
  "_",
  "break",
  "continue",
  "throw",
]);

export const AUTOLANG_MAGIC_CONSTANTS = new Set([
  "__LINE__",
  "__FILE__",
  "__FUNC__",
  "__CLASS__",
]);

export const AUTOLANG_ANNOTATIONS = new Set([
  "@import",
  "@native",
  "@override",
  "@no_override",
  "@operator",
  "@no_extends",
  "@no_constructor",
  "@js_object",
]);

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

const THREE_CHAR_OPS = new Set([
  "===",
  "!==",
  "..<",
]);

const TWO_CHAR_OPS = new Set([
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "->",
  "?.",
  "?:",
  "??",
  "::",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "..",
]);

/**
 * Tokenizer for Autolang source code.
 * Properly understands line comments (`//`), block comments (`/* ... *\/`, nested),
 * normal strings (`"..."`), raw triple-quoted strings (`"""..."""`), char literals (`'...'`),
 * annotations (`@import`, `@native`, `@override`, `@no_constructor`), numbers, identifiers, and operators.
 */
export function tokenize(source: string, includeComments = false): Token[] {
  const tokens: Token[] = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (count = 1): string => {
    const start = i;
    for (let k = 0; k < count && i < len; k += 1) {
      if (source[i] === "\n") {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
    return source.slice(start, i);
  };

  while (i < len) {
    const ch = source[i];
    const startOffset = i;
    const startLine = line;
    const startCol = col;

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advance(1);
      continue;
    }

    // Line comment
    if (ch === "/" && source[i + 1] === "/") {
      let end = i + 2;
      while (end < len && source[end] !== "\n") end += 1;
      const value = advance(end - i);
      if (includeComments) {
        tokens.push({ kind: "comment", value, start: startOffset, end: i, line: startLine, column: startCol });
      }
      continue;
    }

    // Block comment (supports nesting)
    if (ch === "/" && source[i + 1] === "*") {
      advance(2);
      let depth = 1;
      while (i < len && depth > 0) {
        if (source[i] === "/" && source[i + 1] === "*") {
          depth += 1;
          advance(2);
        } else if (source[i] === "*" && source[i + 1] === "/") {
          depth -= 1;
          advance(2);
        } else {
          advance(1);
        }
      }
      if (includeComments) {
        tokens.push({
          kind: "comment",
          value: source.slice(startOffset, i),
          start: startOffset,
          end: i,
          line: startLine,
          column: startCol,
        });
      }
      continue;
    }

    // Triple-quoted raw string
    if (ch === '"' && source[i + 1] === '"' && source[i + 2] === '"') {
      advance(3);
      while (i < len) {
        if (source[i] === '"' && source[i + 1] === '"' && source[i + 2] === '"') {
          advance(3);
          break;
        }
        advance(1);
      }
      tokens.push({
        kind: "string",
        value: source.slice(startOffset, i),
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Normal string
    if (ch === '"') {
      advance(1);
      while (i < len) {
        if (source[i] === "\\") {
          advance(i + 1 < len ? 2 : 1);
          continue;
        }
        if (source[i] === '"') {
          advance(1);
          break;
        }
        advance(1);
      }
      tokens.push({
        kind: "string",
        value: source.slice(startOffset, i),
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Char literal
    if (ch === "'") {
      advance(1);
      while (i < len) {
        if (source[i] === "\\") {
          advance(i + 1 < len ? 2 : 1);
          continue;
        }
        if (source[i] === "'") {
          advance(1);
          break;
        }
        advance(1);
      }
      tokens.push({
        kind: "char",
        value: source.slice(startOffset, i),
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Annotation
    if (ch === "@" && i + 1 < len && isIdentStart(source[i + 1])) {
      advance(1);
      while (i < len && isIdentPart(source[i])) advance(1);
      tokens.push({
        kind: "annotation",
        value: source.slice(startOffset, i),
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Number
    if (isDigit(ch)) {
      while (i < len && isDigit(source[i])) advance(1);
      if (source[i] === "." && i + 1 < len && isDigit(source[i + 1])) {
        advance(1);
        while (i < len && isDigit(source[i])) advance(1);
      }
      tokens.push({
        kind: "number",
        value: source.slice(startOffset, i),
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      while (i < len && isIdentPart(source[i])) advance(1);
      const value = source.slice(startOffset, i);
      tokens.push({
        kind: AUTOLANG_KEYWORDS.has(value) ? "keyword" : "identifier",
        value,
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Three-char operator
    const three = source.slice(i, i + 3);
    if (THREE_CHAR_OPS.has(three)) {
      advance(3);
      tokens.push({
        kind: "operator",
        value: three,
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Two-char operator
    const two = source.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      advance(2);
      tokens.push({
        kind: "operator",
        value: two,
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Punctuation
    if ("(){}[],.:;".includes(ch)) {
      advance(1);
      tokens.push({
        kind: "punctuation",
        value: ch,
        start: startOffset,
        end: i,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Single-char operator / fallback
    advance(1);
    tokens.push({
      kind: "operator",
      value: ch,
      start: startOffset,
      end: i,
      line: startLine,
      column: startCol,
    });
  }

  tokens.push({ kind: "eof", value: "", start: len, end: len, line, column: col });
  return tokens;
}

/** Return true if `offset` lies inside a string literal or comment token. */
export function isOffsetInTriviaOrString(source: string, offset: number): boolean {
  const tokens = tokenize(source, true);
  for (const tok of tokens) {
    if (tok.kind === "comment" || tok.kind === "string" || tok.kind === "char") {
      if (offset > tok.start && offset < tok.end) return true;
    }
  }
  return false;
}
