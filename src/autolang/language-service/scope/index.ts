import type { ClassDecl, FunctionDecl, ParsedFile } from "../parser";
import type { TypeRef } from "../types";

export interface ScopedBinding {
  name: string;
  kind: "variable" | "parameter" | "field" | "method" | "function" | "class" | "enum";
  type?: TypeRef;
  file: string;
  line: number;
  column: number;
  start: number;
  end: number;
  initializerText?: string;
  ownerClass?: string;
}

export interface ScopeContext {
  currentClass?: ClassDecl;
  currentFunction?: FunctionDecl;
  bindings: ScopedBinding[];
}

/**
 * Resolve all bindings visible at `offset` within `parsedFile`.
 * Respects class body scope (`this`), function/method parameter scope,
 * local variable scope, and top-level declarations.
 */
export function resolveScopeAtOffset(parsedFile: ParsedFile, offset: number): ScopeContext {
  const bindings: ScopedBinding[] = [];
  let currentClass: ClassDecl | undefined;
  let currentFunction: FunctionDecl | undefined;

  for (const cls of parsedFile.classes) {
    if (cls.bodyStart !== undefined && cls.bodyEnd !== undefined && offset >= cls.bodyStart && offset <= cls.bodyEnd) {
      currentClass = cls;
      for (const f of cls.fields) {
        bindings.push({
          name: f.name,
          kind: "field",
          type: f.type,
          file: parsedFile.path,
          line: f.span.line,
          column: f.span.column,
          start: f.span.start,
          end: f.span.end,
          initializerText: f.initializerText,
          ownerClass: cls.name,
        });
      }
      for (const m of cls.methods) {
        bindings.push({
          name: m.name,
          kind: "method",
          type: m.returnType,
          file: parsedFile.path,
          line: m.span.line,
          column: m.span.column,
          start: m.span.start,
          end: m.span.end,
          ownerClass: cls.name,
        });
        if (m.bodyStart !== undefined && m.bodyEnd !== undefined && offset >= m.bodyStart && offset <= m.bodyEnd) {
          currentFunction = m;
          for (const p of m.params) {
            bindings.push({
              name: p.name,
              kind: "parameter",
              type: p.type,
              file: parsedFile.path,
              line: p.span.line,
              column: p.span.column,
              start: p.span.start,
              end: p.span.end,
            });
          }
        }
      }
      break;
    }
  }

  for (const fn of parsedFile.functions) {
    if (fn.bodyStart !== undefined && fn.bodyEnd !== undefined && offset >= fn.bodyStart && offset <= fn.bodyEnd) {
      currentFunction = fn;
      for (const p of fn.params) {
        bindings.push({
          name: p.name,
          kind: "parameter",
          type: p.type,
          file: parsedFile.path,
          line: p.span.line,
          column: p.span.column,
          start: p.span.start,
          end: p.span.end,
        });
      }
    }
  }

  // Visible variables declared in covering scopes before (or at) the cursor offset
  for (const v of parsedFile.variables) {
    if (offset >= v.scopeStart && offset <= v.scopeEnd && v.span.start <= offset) {
      bindings.push({
        name: v.name,
        kind: "variable",
        type: v.type,
        file: parsedFile.path,
        line: v.span.line,
        column: v.span.column,
        start: v.span.start,
        end: v.span.end,
        initializerText: v.initializerText,
      });
    }
  }

  return { currentClass, currentFunction, bindings };
}
