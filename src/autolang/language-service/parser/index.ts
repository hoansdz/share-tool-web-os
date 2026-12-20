import { tokenize, type Token } from "../tokenizer";
import { parseTypeString, type TypeRef } from "../types";

export interface SourceSpan {
  start: number;
  end: number;
  line: number;
  column: number;
}

export interface ParamDecl {
  name: string;
  type: TypeRef;
  hasDefault: boolean;
  defaultText?: string;
  isValOrVar?: "val" | "var";
  span: SourceSpan;
}

export interface VariableDecl {
  name: string;
  mutable: boolean;
  type?: TypeRef;
  initializerText?: string;
  span: SourceSpan;
  scopeStart: number;
  scopeEnd: number;
}

export interface FunctionDecl {
  name: string;
  isStatic: boolean;
  params: ParamDecl[];
  returnType?: TypeRef;
  doc?: string;
  span: SourceSpan;
  bodyStart?: number;
  bodyEnd?: number;
  ownerClass?: string;
}

export interface FieldDecl {
  name: string;
  mutable: boolean;
  type?: TypeRef;
  initializerText?: string;
  doc?: string;
  span: SourceSpan;
  ownerClass: string;
}

export interface ClassDecl {
  name: string;
  superClass?: string;
  doc?: string;
  fields: FieldDecl[];
  methods: FunctionDecl[];
  span: SourceSpan;
  bodyStart?: number;
  bodyEnd?: number;
}

export interface EnumDecl {
  name: string;
  entries: Array<{ name: string; span: SourceSpan }>;
  doc?: string;
  span: SourceSpan;
}

export interface ImportDecl {
  moduleId: string;
  span: SourceSpan;
}

export interface TypeAliasDecl {
  name: string;
  targetType: TypeRef;
  span: SourceSpan;
}

export interface ParsedFile {
  path: string;
  source: string;
  imports: ImportDecl[];
  typeAliases: TypeAliasDecl[];
  classes: ClassDecl[];
  enums: EnumDecl[];
  functions: FunctionDecl[];
  variables: VariableDecl[];
}

function spanOf(tok: Token): SourceSpan {
  return { start: tok.start, end: tok.end, line: tok.line, column: tok.column };
}

function extractLeadingDoc(source: string, offset: number): string | undefined {
  const before = source.slice(0, offset).trimEnd();
  const lines = before.split(/\r?\n/);
  const docLines: string[] = [];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("//")) {
      docLines.unshift(trimmed.replace(/^\/\/+\s?/, ""));
    } else if (trimmed.endsWith("*/")) {
      const startIdx = before.lastIndexOf("/*");
      if (startIdx >= 0) {
        const block = before.slice(startIdx + 2, -2).trim();
        return block.replace(/^\s*\*\s?/gm, "").trim() || undefined;
      }
      break;
    } else {
      break;
    }
  }
  return docLines.length > 0 ? docLines.join("\n").trim() : undefined;
}

function findMatchingClose(tokens: Token[], openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    if (tokens[i].value === openChar) depth += 1;
    else if (tokens[i].value === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

function readTypeText(tokens: Token[], startIdx: number): { text: string; nextIdx: number } {
  let i = startIdx;
  let angleDepth = 0;
  let parenDepth = 0;
  const parts: string[] = [];
  while (i < tokens.length && tokens[i].kind !== "eof") {
    const v = tokens[i].value;
    if (angleDepth === 0 && parenDepth === 0 && (v === "=" || v === "," || v === ")" || v === "{" || v === "\n")) {
      break;
    }
    if (angleDepth === 0 && parenDepth === 0 && i > startIdx) {
      // Stop on line change when not inside generics/parens and previous token wasn't a connector
      if (tokens[i].line > tokens[i - 1].line && v !== "?" && v !== "[" && v !== "]") {
        break;
      }
    }
    if (v === "<") angleDepth += 1;
    else if (v === ">") angleDepth -= 1;
    else if (v === "(") parenDepth += 1;
    else if (v === ")") parenDepth -= 1;
    parts.push(v);
    i += 1;
  }
  return { text: parts.join(""), nextIdx: i };
}

function parseParamList(tokens: Token[], openParenIdx: number, closeParenIdx: number, source: string): ParamDecl[] {
  const params: ParamDecl[] = [];
  let i = openParenIdx + 1;
  while (i < closeParenIdx) {
    if (tokens[i].value === ",") {
      i += 1;
      continue;
    }
    let isValOrVar: "val" | "var" | undefined;
    if (tokens[i].value === "val" || tokens[i].value === "var") {
      isValOrVar = tokens[i].value as "val" | "var";
      i += 1;
    }
    const nameTok = tokens[i];
    if (!nameTok || nameTok.kind !== "identifier") {
      i += 1;
      continue;
    }
    i += 1;
    let type = parseTypeString("Any");
    if (tokens[i]?.value === ":") {
      i += 1;
      const read = readTypeText(tokens, i);
      type = parseTypeString(read.text);
      i = read.nextIdx;
    }
    let hasDefault = false;
    let defaultText: string | undefined;
    if (tokens[i]?.value === "=") {
      hasDefault = true;
      i += 1;
      const defStart = tokens[i]?.start ?? nameTok.end;
      let depth = 0;
      while (i < closeParenIdx) {
        const v = tokens[i].value;
        if (v === "(" || v === "[" || v === "{") depth += 1;
        else if (v === ")" || v === "]" || v === "}") depth -= 1;
        else if (v === "," && depth === 0) break;
        i += 1;
      }
      const defEnd = tokens[i - 1]?.end ?? defStart;
      defaultText = source.slice(defStart, defEnd).trim();
    }
    params.push({
      name: nameTok.value,
      type,
      hasDefault,
      ...(defaultText !== undefined ? { defaultText } : {}),
      ...(isValOrVar ? { isValOrVar } : {}),
      span: spanOf(nameTok),
    });
  }
  return params;
}

function readInitializerText(tokens: Token[], startIdx: number, endBound: number, source: string): { text: string; nextIdx: number } {
  const startOffset = tokens[startIdx]?.start ?? 0;
  let i = startIdx;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let lastLine = tokens[startIdx]?.line ?? 0;
  while (i < endBound && tokens[i].kind !== "eof") {
    const tok = tokens[i];
    if (paren === 0 && bracket === 0 && brace === 0) {
      if (tok.value === ";" || tok.value === "}") break;
      if (i > startIdx && tok.line > lastLine) {
        const prev = tokens[i - 1].value;
        if (prev !== "." && prev !== "+=" && prev !== "+" && prev !== "-" && prev !== "*" && prev !== "/" && prev !== "(" && prev !== "," && tok.value !== ".") {
          break;
        }
      }
    }
    if (tok.value === "(") paren += 1;
    else if (tok.value === ")") paren -= 1;
    else if (tok.value === "[") bracket += 1;
    else if (tok.value === "]") bracket -= 1;
    else if (tok.value === "{") brace += 1;
    else if (tok.value === "}") brace -= 1;
    lastLine = tok.line;
    i += 1;
  }
  const endOffset = tokens[i - 1]?.end ?? startOffset;
  return { text: source.slice(startOffset, endOffset).trim(), nextIdx: i };
}

/**
 * Resilient parser for Autolang extracting imports, classes, enums, functions,
 * fields, parameters, and scoped variables (including inside function/method bodies).
 */
export function parseAutolangFile(path: string, source: string): ParsedFile {
  const tokens = tokenize(source, false);
  const imports: ImportDecl[] = [];
  const typeAliases: TypeAliasDecl[] = [];
  const classes: ClassDecl[] = [];
  const enums: EnumDecl[] = [];
  const functions: FunctionDecl[] = [];
  const variables: VariableDecl[] = [];

  const isVarKw = (tok: Token | undefined) =>
    Boolean(tok && tok.kind === "keyword" && (tok.value === "val" || tok.value === "let" || tok.value === "var"));

  const skipGenericParams = (idx: number): number => {
    if (tokens[idx]?.value !== "<") return idx;
    let depth = 0;
    let k = idx;
    while (k < tokens.length && tokens[k].kind !== "eof") {
      if (tokens[k].value === "<") depth += 1;
      else if (tokens[k].value === ">") {
        depth -= 1;
        if (depth === 0) return k + 1;
      }
      k += 1;
    }
    return idx;
  };

  const parseBodyVariables = (startIdx: number, endIdx: number, scopeStart: number, scopeEnd: number) => {
    let i = startIdx;
    while (i < endIdx) {
      const tok = tokens[i];
      if (isVarKw(tok)) {
        const mutable = tok.value === "var";
        // Destructuring: val (x, y) = expr
        if (tokens[i + 1]?.value === "(") {
          const close = findMatchingClose(tokens, i + 1, "(", ")");
          let cursor = close + 1;
          let initText: string | undefined;
          if (tokens[cursor]?.value === "=") {
            cursor += 1;
            const init = readInitializerText(tokens, cursor, endIdx, source);
            initText = init.text;
            cursor = init.nextIdx;
          }
          for (let k = i + 2; k < close; k += 1) {
            if (tokens[k].kind === "identifier" && tokens[k].value !== "_") {
              variables.push({
                name: tokens[k].value,
                mutable,
                ...(initText ? { initializerText: initText } : {}),
                span: spanOf(tokens[k]),
                scopeStart,
                scopeEnd,
              });
            }
          }
          i = cursor;
          continue;
        }
        const nameTok = tokens[i + 1];
        if (nameTok && nameTok.kind === "identifier") {
          let cursor = i + 2;
          let inferredNullable = false;
          if (tokens[cursor]?.value === "?" || tokens[cursor]?.value === "!") {
            inferredNullable = tokens[cursor].value === "?";
            cursor += 1;
          }
          let type: TypeRef | undefined;
          if (tokens[cursor]?.value === ":") {
            cursor += 1;
            const t = readTypeText(tokens, cursor);
            type = parseTypeString(t.text);
            cursor = t.nextIdx;
          } else if (inferredNullable) {
            type = { name: "Any", nullable: true };
          }
          let initializerText: string | undefined;
          if (tokens[cursor]?.value === "=") {
            cursor += 1;
            const init = readInitializerText(tokens, cursor, endIdx, source);
            initializerText = init.text;
            cursor = init.nextIdx;
          }
          variables.push({
            name: nameTok.value,
            mutable,
            ...(type ? { type } : {}),
            ...(initializerText ? { initializerText } : {}),
            span: spanOf(nameTok),
            scopeStart,
            scopeEnd,
          });
          i = cursor;
          continue;
        }
      }
      i += 1;
    }
  };

  const parseFunction = (i: number, isStatic: boolean, ownerClass?: string): { fn: FunctionDecl | null; nextIdx: number } => {
    let cursor = i + 1;
    // Support Kotlin-style generic prefix: fun <T> name(...)
    cursor = skipGenericParams(cursor);
    let nameTok = tokens[cursor];
    if (!nameTok || nameTok.kind !== "identifier") return { fn: null, nextIdx: i + 1 };
    let extOwner = ownerClass;
    // Support extension function syntax: fun Type.name(...)
    if (tokens[cursor + 1]?.value === "." && tokens[cursor + 2]?.kind === "identifier") {
      extOwner = nameTok.value;
      nameTok = tokens[cursor + 2];
      cursor += 3;
    } else {
      cursor += 1;
    }
    // Support AI-reference generic suffix: fun name<T>(...)
    cursor = skipGenericParams(cursor);
    let params: ParamDecl[] = [];
    if (tokens[cursor]?.value === "(") {
      const close = findMatchingClose(tokens, cursor, "(", ")");
      params = parseParamList(tokens, cursor, close, source);
      cursor = close + 1;
    }
    let returnType: TypeRef | undefined;
    if (tokens[cursor]?.value === ":") {
      cursor += 1;
      const t = readTypeText(tokens, cursor);
      returnType = parseTypeString(t.text);
      cursor = t.nextIdx;
    }
    let bodyStart: number | undefined;
    let bodyEnd: number | undefined;
    if (tokens[cursor]?.value === "{") {
      const close = findMatchingClose(tokens, cursor, "{", "}");
      bodyStart = tokens[cursor].start;
      bodyEnd = tokens[close].end;
      parseBodyVariables(cursor + 1, close, bodyStart, bodyEnd);
      cursor = close + 1;
    }
    const fn: FunctionDecl = {
      name: nameTok.value,
      isStatic,
      params,
      ...(returnType ? { returnType } : {}),
      doc: extractLeadingDoc(source, tokens[i].start),
      span: spanOf(nameTok),
      ...(bodyStart !== undefined ? { bodyStart, bodyEnd } : {}),
      ...(extOwner ? { ownerClass: extOwner } : {}),
    };
    return { fn, nextIdx: cursor };
  };

  let i = 0;
  while (i < tokens.length && tokens[i].kind !== "eof") {
    const tok = tokens[i];

    // @import("module")
    if (tok.kind === "annotation" && tok.value === "@import") {
      if (tokens[i + 1]?.value === "(" && tokens[i + 2]?.kind === "string") {
        const raw = tokens[i + 2].value;
        const moduleId = raw.slice(1, -1);
        imports.push({ moduleId, span: spanOf(tokens[i + 2]) });
        i += 4;
        continue;
      }
    }

    // typealias Name = TargetType
    if (tok.kind === "keyword" && tok.value === "typealias") {
      const nameTok = tokens[i + 1];
      if (nameTok && nameTok.kind === "identifier" && tokens[i + 2]?.value === "=") {
        const read = readTypeText(tokens, i + 3);
        typeAliases.push({
          name: nameTok.value,
          targetType: parseTypeString(read.text),
          span: spanOf(nameTok),
        });
        i = read.nextIdx;
        continue;
      }
    }

    // enum Foo { A, B, C; fun label(): String { ... } }
    if (tok.kind === "keyword" && tok.value === "enum") {
      const nameTok = tokens[i + 1];
      if (nameTok && nameTok.kind === "identifier") {
        const entries: EnumDecl["entries"] = [];
        let cursor = i + 2;
        if (tokens[cursor]?.value === "{") {
          const close = findMatchingClose(tokens, cursor, "{", "}");
          let j = cursor + 1;
          while (j < close) {
            if (tokens[j].kind === "keyword" && tokens[j].value === "fun") {
              const parsed = parseFunction(j, false, nameTok.value);
              if (parsed.fn) functions.push(parsed.fn);
              j = parsed.nextIdx;
              continue;
            }
            if (tokens[j].kind === "identifier") {
              entries.push({ name: tokens[j].value, span: spanOf(tokens[j]) });
            }
            j += 1;
          }
          cursor = close + 1;
        }
        enums.push({
          name: nameTok.value,
          entries,
          doc: extractLeadingDoc(source, tok.start),
          span: spanOf(nameTok),
        });
        i = cursor;
        continue;
      }
    }

    // class Foo(...) extends Bar { ... }
    if (tok.kind === "keyword" && tok.value === "class") {
      const nameTok = tokens[i + 1];
      if (nameTok && nameTok.kind === "identifier") {
        const fields: FieldDecl[] = [];
        const methods: FunctionDecl[] = [];
        let cursor = i + 2;
        let superClass: string | undefined;

        if (tokens[cursor]?.value === "(") {
          const close = findMatchingClose(tokens, cursor, "(", ")");
          const ctorParams = parseParamList(tokens, cursor, close, source);
          for (const p of ctorParams) {
            if (p.isValOrVar) {
              fields.push({
                name: p.name,
                mutable: p.isValOrVar === "var",
                type: p.type,
                ...(p.defaultText ? { initializerText: p.defaultText } : {}),
                span: p.span,
                ownerClass: nameTok.value,
              });
            }
          }
          cursor = close + 1;
        }

        if (tokens[cursor]?.kind === "keyword" && tokens[cursor]?.value === "extends") {
          const superTok = tokens[cursor + 1];
          if (superTok && superTok.kind === "identifier") {
            superClass = superTok.value;
            cursor += 2;
          }
        }

        let bodyStart: number | undefined;
        let bodyEnd: number | undefined;
        if (tokens[cursor]?.value === "{") {
          const close = findMatchingClose(tokens, cursor, "{", "}");
          bodyStart = tokens[cursor].start;
          bodyEnd = tokens[close].end;
          let j = cursor + 1;
          while (j < close) {
            const inner = tokens[j];
            if (inner.kind === "keyword" && inner.value === "static" && tokens[j + 1]?.value === "fun") {
              const parsed = parseFunction(j + 1, true, nameTok.value);
              if (parsed.fn) methods.push(parsed.fn);
              j = parsed.nextIdx;
              continue;
            }
            if (inner.kind === "keyword" && inner.value === "fun") {
              const parsed = parseFunction(j, false, nameTok.value);
              if (parsed.fn) methods.push(parsed.fn);
              j = parsed.nextIdx;
              continue;
            }
            if (inner.kind === "keyword" && (inner.value === "val" || inner.value === "var")) {
              const fName = tokens[j + 1];
              if (fName && fName.kind === "identifier") {
                let fc = j + 2;
                let type: TypeRef | undefined;
                if (tokens[fc]?.value === ":") {
                  fc += 1;
                  const t = readTypeText(tokens, fc);
                  type = parseTypeString(t.text);
                  fc = t.nextIdx;
                }
                let initializerText: string | undefined;
                if (tokens[fc]?.value === "=") {
                  fc += 1;
                  const init = readInitializerText(tokens, fc, close, source);
                  initializerText = init.text;
                  fc = init.nextIdx;
                }
                fields.push({
                  name: fName.value,
                  mutable: inner.value === "var",
                  ...(type ? { type } : {}),
                  ...(initializerText ? { initializerText } : {}),
                  doc: extractLeadingDoc(source, inner.start),
                  span: spanOf(fName),
                  ownerClass: nameTok.value,
                });
                j = fc;
                continue;
              }
            }
            j += 1;
          }
          cursor = close + 1;
        }

        classes.push({
          name: nameTok.value,
          ...(superClass ? { superClass } : {}),
          doc: extractLeadingDoc(source, tok.start),
          fields,
          methods,
          span: spanOf(nameTok),
          ...(bodyStart !== undefined ? { bodyStart, bodyEnd } : {}),
        });
        i = cursor;
        continue;
      }
    }

    // Top-level static fun / fun
    if (tok.kind === "keyword" && tok.value === "fun") {
      const parsed = parseFunction(i, false);
      if (parsed.fn) functions.push(parsed.fn);
      i = parsed.nextIdx;
      continue;
    }

    // Top-level val / let / var (including destructuring and nullability suffix)
    if (isVarKw(tok)) {
      const mutable = tok.value === "var";
      if (tokens[i + 1]?.value === "(") {
        const close = findMatchingClose(tokens, i + 1, "(", ")");
        let cursor = close + 1;
        let initText: string | undefined;
        if (tokens[cursor]?.value === "=") {
          cursor += 1;
          const init = readInitializerText(tokens, cursor, tokens.length, source);
          initText = init.text;
          cursor = init.nextIdx;
        }
        for (let k = i + 2; k < close; k += 1) {
          if (tokens[k].kind === "identifier" && tokens[k].value !== "_") {
            variables.push({
              name: tokens[k].value,
              mutable,
              ...(initText ? { initializerText: initText } : {}),
              span: spanOf(tokens[k]),
              scopeStart: 0,
              scopeEnd: source.length,
            });
          }
        }
        i = cursor;
        continue;
      }
      const nameTok = tokens[i + 1];
      if (nameTok && nameTok.kind === "identifier") {
        let cursor = i + 2;
        let inferredNullable = false;
        if (tokens[cursor]?.value === "?" || tokens[cursor]?.value === "!") {
          inferredNullable = tokens[cursor].value === "?";
          cursor += 1;
        }
        let type: TypeRef | undefined;
        if (tokens[cursor]?.value === ":") {
          cursor += 1;
          const t = readTypeText(tokens, cursor);
          type = parseTypeString(t.text);
          cursor = t.nextIdx;
        } else if (inferredNullable) {
          type = { name: "Any", nullable: true };
        }
        let initializerText: string | undefined;
        if (tokens[cursor]?.value === "=") {
          cursor += 1;
          const init = readInitializerText(tokens, cursor, tokens.length, source);
          initializerText = init.text;
          cursor = init.nextIdx;
        }
        variables.push({
          name: nameTok.value,
          mutable,
          ...(type ? { type } : {}),
          ...(initializerText ? { initializerText } : {}),
          span: spanOf(nameTok),
          scopeStart: 0,
          scopeEnd: source.length,
        });
        i = cursor;
        continue;
      }
    }

    i += 1;
  }

  return { path, source, imports, typeAliases, classes, enums, functions, variables };
}
