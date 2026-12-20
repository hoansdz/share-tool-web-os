import type { ParsedFile } from "../parser";
import { resolveScopeAtOffset } from "../scope";
import type { SymbolTable } from "../symbols";
import {
  BOOL_TYPE,
  DOUBLE_TYPE,
  INT_TYPE,
  STRING_TYPE,
  UNKNOWN_TYPE,
  unwrapNullable,
  type TypeRef,
} from "../types";

interface ChainSegment {
  name: string;
  isCall: boolean;
}

/**
 * Split a chained member expression like `getCurrentUser().profile.avatar`
 * or `user.profile` into ordered segments, ignoring inner call arguments.
 */
export function parseMemberChain(expr: string): ChainSegment[] {
  const trimmed = expr.trim();
  if (!trimmed) return [];

  const segments: ChainSegment[] = [];
  let i = 0;
  const len = trimmed.length;

  while (i < len) {
    while (i < len && (trimmed[i] === " " || trimmed[i] === "\t" || trimmed[i] === ".")) i += 1;
    if (i >= len) break;

    const start = i;
    while (i < len && /[A-Za-z0-9_]/.test(trimmed[i])) i += 1;
    const name = trimmed.slice(start, i);
    if (!name) break;

    while (i < len && (trimmed[i] === " " || trimmed[i] === "\t")) i += 1;
    let isCall = false;
    if (trimmed[i] === "(") {
      isCall = true;
      let depth = 0;
      while (i < len) {
        if (trimmed[i] === "(") depth += 1;
        else if (trimmed[i] === ")") {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        i += 1;
      }
    }
    // Handle array index `arr[0]` loosely by skipping `[...]`
    if (trimmed[i] === "[") {
      let depth = 0;
      while (i < len) {
        if (trimmed[i] === "[") depth += 1;
        else if (trimmed[i] === "]") {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        i += 1;
      }
    }

    segments.push({ name, isCall });
  }

  return segments;
}

/** Infer the TypeRef of an arbitrary Autolang expression in context. */
export function inferExpressionType(
  rawExpr: string,
  parsedFile: ParsedFile,
  symbols: SymbolTable,
  offset: number,
  depth = 0,
): TypeRef {
  if (depth > 8) return UNKNOWN_TYPE;
  const expr = rawExpr.trim();
  if (!expr) return UNKNOWN_TYPE;

  // Literal inference
  if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith('"""') && expr.endsWith('"""'))) {
    return STRING_TYPE;
  }
  if (expr === "true" || expr === "false") return BOOL_TYPE;
  if (/^-?\d+$/.test(expr)) return INT_TYPE;
  if (/^-?\d+\.\d+$/.test(expr)) return DOUBLE_TYPE;
  if (expr === "null") return { name: "Any", nullable: true };

  const chain = parseMemberChain(expr);
  if (chain.length === 0) return UNKNOWN_TYPE;

  const scope = resolveScopeAtOffset(parsedFile, offset);
  const first = chain[0];
  let currentType: TypeRef | undefined;

  if (first.name === "this" && scope.currentClass) {
    currentType = { name: scope.currentClass.name, nullable: false };
  } else if (first.isCall) {
    // Function call or constructor call
    const fn = symbols.functions.get(first.name);
    if (fn?.returnType) {
      currentType = fn.returnType;
    } else if (symbols.classes.has(first.name)) {
      currentType = { name: first.name, nullable: false };
    } else if (scope.currentClass) {
      const m = symbols.getClassMembers(scope.currentClass.name).methods.find((x) => x.name === first.name);
      if (m?.returnType) currentType = m.returnType;
    }
  } else {
    // Check local binding / parameter / field
    const binding = [...scope.bindings].reverse().find((b) => b.name === first.name);
    if (binding) {
      if (binding.type) {
        currentType = binding.type;
      } else if (binding.initializerText) {
        currentType = inferExpressionType(binding.initializerText, parsedFile, symbols, binding.start, depth + 1);
      }
    } else if (symbols.classes.has(first.name)) {
      // Static access: Scheduler.abc(...) or OsTask.getId()
      currentType = { name: first.name, nullable: false };
    } else if (symbols.enums.has(first.name)) {
      currentType = { name: first.name, nullable: false };
    }
  }

  if (!currentType) return UNKNOWN_TYPE;

  // Walk remaining chain segments
  for (let i = 1; i < chain.length; i += 1) {
    const seg = chain[i];
    const base = unwrapNullable(currentType);

    const en = symbols.enums.get(base.name);
    if (en && !seg.isCall) {
      if (en.entries.some((e) => e.name === seg.name)) {
        currentType = { name: en.name, nullable: false };
        continue;
      }
    }

    const members = symbols.getClassMembers(base.name);
    if (seg.isCall) {
      const method = members.methods.find((m) => m.name === seg.name);
      if (!method) return UNKNOWN_TYPE;
      currentType = method.returnType ?? UNKNOWN_TYPE;
    } else {
      const field = members.fields.find((f) => f.name === seg.name);
      if (!field) return UNKNOWN_TYPE;
      currentType = field.type ?? UNKNOWN_TYPE;
    }
  }

  return currentType;
}
