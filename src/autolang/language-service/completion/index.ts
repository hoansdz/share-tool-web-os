import { detectTargetForPath, type WorkspaceIndexer } from "../indexer";
import { inferExpressionType } from "../inference";
import type { FunctionDecl, ParsedFile } from "../parser";
import { resolveScopeAtOffset } from "../scope";
import type { SymbolTable } from "../symbols";
import { formatType, unwrapNullable } from "../types";

export interface CompletionItem {
  label: string;
  kind: "class" | "enum" | "enumMember" | "function" | "method" | "field" | "variable" | "parameter" | "module" | "keyword";
  detail: string;
  documentation?: string;
  insertText: string;
  additionalTextEdits?: Array<{
    start: number;
    end: number;
    newText: string;
  }>;
}

/** Detect active call expression around `offset` to support named argument completion. */
export function findActiveCallContext(
  source: string,
  offset: number,
): { receiver?: string; callee: string; usedParams: string[]; activeParamIndex: number } | null {
  let parenDepth = 0;
  let openParenIdx = -1;
  let commaCount = 0;

  for (let i = offset - 1; i >= 0; i -= 1) {
    const ch = source[i];
    if (ch === ")") parenDepth += 1;
    else if (ch === "(") {
      if (parenDepth === 0) {
        openParenIdx = i;
        break;
      }
      parenDepth -= 1;
    } else if (ch === "," && parenDepth === 0) {
      commaCount += 1;
    }
  }
  if (openParenIdx < 0) return null;

  const beforeParen = source.slice(0, openParenIdx).trimEnd();
  const callMatch = /(?:([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*)?([A-Za-z_][A-Za-z0-9_]*)$/.exec(beforeParen);
  if (!callMatch) return null;

  const inside = source.slice(openParenIdx + 1, offset);
  const usedParams: string[] = [];
  let depth = 0;
  let partStart = 0;
  for (let i = 0; i <= inside.length; i += 1) {
    const ch = inside[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    else if ((ch === "," || i === inside.length) && depth === 0) {
      const segment = inside.slice(partStart, i).trim();
      const eq = /^([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(segment);
      if (eq) usedParams.push(eq[1]);
      partStart = i + 1;
    }
  }

  return {
    ...(callMatch[1] ? { receiver: callMatch[1] } : {}),
    callee: callMatch[2],
    usedParams,
    activeParamIndex: commaCount,
  };
}

function resolveCallable(
  call: { receiver?: string; callee: string },
  parsedFile: ParsedFile,
  symbols: SymbolTable,
  offset: number,
): FunctionDecl | undefined {
  if (call.receiver) {
    const recvType = inferExpressionType(call.receiver, parsedFile, symbols, offset);
    const base = unwrapNullable(recvType);
    const members = symbols.getClassMembers(base.name);
    const m = members.methods.find((x) => x.name === call.callee);
    if (m) return m;
  }
  const fn = symbols.functions.get(call.callee);
  if (fn) return fn;
  const cls = symbols.classes.get(call.callee);
  if (cls) {
    return {
      name: cls.name,
      isStatic: false,
      params: cls.fields.map((f) => ({
        name: f.name,
        type: f.type ?? { name: "Any", nullable: false },
        hasDefault: f.initializerText !== undefined,
        span: f.span,
      })),
      span: cls.span,
    };
  }
  return undefined;
}

function extractReceiverBeforeDot(source: string, offset: number): string | null {
  const before = source.slice(0, offset);
  const dotMatch = /([A-Za-z_][A-Za-z0-9_. \t()[\]]*)\.[ \t]*([A-Za-z0-9_]*)$/.exec(before);
  if (!dotMatch) return null;
  return dotMatch[1].trim();
}

function buildAutoImportEdit(parsedFile: ParsedFile, moduleId: string): CompletionItem["additionalTextEdits"] {
  if (parsedFile.imports.some((imp) => imp.moduleId === moduleId)) return undefined;
  return [
    {
      start: 0,
      end: 0,
      newText: `@import("${moduleId}")\n`,
    },
  ];
}

/**
 * Compute context-aware completions:
 * - Chained member completion (`user.`, `user.profile.`, `getCurrentUser().profile.`)
 * - Unfilled named argument completion (`Scheduler.abc(taskName = "x", |)`)
 * - Scope bindings + symbols + auto-import for virtual/project modules
 */
export function getCompletionsForOffset(
  indexer: WorkspaceIndexer,
  path: string,
  offset: number,
): CompletionItem[] {
  const entry = indexer.getFile(path);
  if (!entry) return [];

  const parsedFile = entry.parsed;
  const source = entry.source;
  const symbols = indexer.buildSymbolTableForFile(path);
  const target = detectTargetForPath(path);

  // 1. Member / chained member completion (`expr.`)
  const receiverExpr = extractReceiverBeforeDot(source, offset);
  if (receiverExpr) {
    const isDirectClassRef = symbols.classes.has(receiverExpr);
    const isDirectEnumRef = symbols.enums.has(receiverExpr);

    if (isDirectEnumRef) {
      const en = symbols.enums.get(receiverExpr)!;
      return en.entries.map((m) => ({
        label: m.name,
        kind: "enumMember",
        detail: en.name,
        insertText: m.name,
      }));
    }

    const inferred = isDirectClassRef
      ? { name: receiverExpr, nullable: false }
      : inferExpressionType(receiverExpr, parsedFile, symbols, offset);
    const base = unwrapNullable(inferred);
    const members = symbols.getClassMembers(base.name);

    const items: CompletionItem[] = [];
    for (const f of members.fields) {
      if (isDirectClassRef) continue; // static access only shows static methods
      items.push({
        label: f.name,
        kind: "field",
        detail: formatType(f.type),
        ...(f.doc ? { documentation: f.doc } : {}),
        insertText: f.name,
      });
    }
    for (const m of members.methods) {
      if (isDirectClassRef && !m.isStatic) continue;
      if (!isDirectClassRef && m.isStatic) continue;
      const sig = m.params.map((p) => `${p.name}: ${formatType(p.type)}`).join(", ");
      items.push({
        label: `${m.name}()`,
        kind: "method",
        detail: formatType(m.returnType),
        documentation: m.doc ?? `(${sig}): ${formatType(m.returnType)}`,
        insertText: m.params.length > 0 ? `${m.name}(` : `${m.name}()`,
      });
    }
    return items;
  }

  const items: CompletionItem[] = [];

  // 2. Named argument completion (only unfilled parameters!)
  const callCtx = findActiveCallContext(source, offset);
  if (callCtx) {
    const callable = resolveCallable(callCtx, parsedFile, symbols, offset);
    if (callable) {
      const usedSet = new Set(callCtx.usedParams);
      for (const p of callable.params) {
        if (usedSet.has(p.name)) continue;
        items.push({
          label: `${p.name} =`,
          kind: "parameter",
          detail: `${formatType(p.type)}${p.hasDefault ? " (tùy chọn)" : " (bắt buộc)"}`,
          insertText: `${p.name} = `,
        });
      }
      if (items.length > 0) return items;
    }
  }

  // 3. Scope bindings
  const scope = resolveScopeAtOffset(parsedFile, offset);
  const seen = new Set<string>();
  for (const b of scope.bindings) {
    if (seen.has(b.name)) continue;
    seen.add(b.name);
    const t = b.type ?? (b.initializerText ? inferExpressionType(b.initializerText, parsedFile, symbols, b.start) : undefined);
    items.push({
      label: b.name,
      kind: b.kind === "parameter" ? "parameter" : b.kind === "field" ? "field" : "variable",
      detail: formatType(t),
      insertText: b.name,
    });
  }

  // 4. Visible functions, classes, enums
  for (const fn of symbols.functions.values()) {
    if (seen.has(fn.name)) continue;
    seen.add(fn.name);
    const extraEdits = fn.isVirtual && fn.virtualModule ? buildAutoImportEdit(parsedFile, fn.virtualModule) : undefined;
    items.push({
      label: fn.name,
      kind: "function",
      detail: formatType(fn.returnType),
      ...(fn.doc ? { documentation: fn.doc } : {}),
      insertText: fn.params.length > 0 ? `${fn.name}(` : `${fn.name}()`,
      ...(extraEdits ? { additionalTextEdits: extraEdits } : {}),
    });
  }

  for (const cls of symbols.classes.values()) {
    if (seen.has(cls.name) || cls.name.startsWith("__Scheduler_")) continue;
    seen.add(cls.name);
    const extraEdits = cls.isVirtual && cls.virtualModule ? buildAutoImportEdit(parsedFile, cls.virtualModule) : undefined;
    items.push({
      label: cls.name,
      kind: "class",
      detail: cls.isVirtual && cls.virtualModule ? `module ${cls.virtualModule}` : "class",
      ...(cls.doc ? { documentation: cls.doc } : {}),
      insertText: cls.name,
      ...(extraEdits ? { additionalTextEdits: extraEdits } : {}),
    });
  }

  for (const en of symbols.enums.values()) {
    if (seen.has(en.name)) continue;
    seen.add(en.name);
    items.push({
      label: en.name,
      kind: "enum",
      detail: "enum",
      ...(en.doc ? { documentation: en.doc } : {}),
      insertText: en.name,
    });
  }

  // 5. Auto-import suggestions for virtual modules compatible with this target
  for (const vm of indexer.getVirtualModulesForTarget(target)) {
    if (parsedFile.imports.some((i) => i.moduleId === vm.name)) continue;
    items.push({
      label: vm.name,
      kind: "module",
      detail: `@import("${vm.name}")`,
      insertText: `@import("${vm.name}")`,
    });
  }

  return items;
}
