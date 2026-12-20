import type { WorkspaceIndexer } from "../indexer";
import { inferExpressionType } from "../inference";
import { resolveScopeAtOffset } from "../scope";
import { isOffsetInTriviaOrString } from "../tokenizer";
import { formatType, unwrapNullable } from "../types";

export interface HoverInfo {
  title: string;
  documentation?: string;
  start: number;
  end: number;
}

export function getWordRangeAtOffset(source: string, offset: number): { word: string; start: number; end: number } | null {
  if (offset < 0 || offset > source.length) return null;
  let start = offset;
  let end = offset;
  while (start > 0 && /[A-Za-z0-9_]/.test(source[start - 1])) start -= 1;
  while (end < source.length && /[A-Za-z0-9_]/.test(source[end])) end += 1;
  if (start === end) return null;
  return { word: source.slice(start, end), start, end };
}

export function getHoverForOffset(
  indexer: WorkspaceIndexer,
  path: string,
  offset: number,
): HoverInfo | null {
  const entry = indexer.getFile(path);
  if (!entry) return null;
  if (isOffsetInTriviaOrString(entry.source, offset)) return null;

  const range = getWordRangeAtOffset(entry.source, offset);
  if (!range) return null;

  const symbols = indexer.buildSymbolTableForFile(path);

  // Member hover (`expr.member`)
  const before = entry.source.slice(0, range.start).trimEnd();
  if (before.endsWith(".")) {
    const chainMatch = /([A-Za-z_][A-Za-z0-9_. \t()[\]]*)\.$/.exec(before);
    if (chainMatch) {
      const recv = chainMatch[1].trim();
      const recvType = symbols.classes.has(recv)
        ? { name: recv, nullable: false }
        : inferExpressionType(recv, entry.parsed, symbols, range.start);
      const base = unwrapNullable(recvType);
      const members = symbols.getClassMembers(base.name);
      const f = members.fields.find((x) => x.name === range.word);
      if (f) {
        return {
          title: `${base.name}.${f.name}: ${formatType(f.type)}`,
          ...(f.doc ? { documentation: f.doc } : {}),
          start: range.start,
          end: range.end,
        };
      }
      const m = members.methods.find((x) => x.name === range.word);
      if (m) {
        const sig = m.params.map((p) => `${p.name}: ${formatType(p.type)}`).join(", ");
        return {
          title: `${m.isStatic ? "static " : ""}fun ${base.name}.${m.name}(${sig}): ${formatType(m.returnType)}`,
          ...(m.doc ? { documentation: m.doc } : {}),
          start: range.start,
          end: range.end,
        };
      }
    }
  }

  // Local binding hover
  const scope = resolveScopeAtOffset(entry.parsed, offset);
  const binding = [...scope.bindings].reverse().find((b) => b.name === range.word);
  if (binding) {
    const inferred = binding.type ?? (binding.initializerText ? inferExpressionType(binding.initializerText, entry.parsed, symbols, binding.start) : undefined);
    return {
      title: `${binding.kind} ${binding.name}: ${formatType(inferred)}`,
      start: range.start,
      end: range.end,
    };
  }

  // Global symbol hover
  const sym = symbols.findSymbolByName(range.word);
  if (sym) {
    if (sym.kind === "function") {
      const sig = (sym.params ?? []).map((p) => `${p.name}: ${formatType(p.type)}`).join(", ");
      return {
        title: `fun ${sym.name}(${sig}): ${formatType(sym.returnType)}`,
        ...(sym.doc ? { documentation: sym.doc } : {}),
        start: range.start,
        end: range.end,
      };
    }
    return {
      title: `${sym.kind} ${sym.name}`,
      ...(sym.doc ? { documentation: sym.doc } : {}),
      start: range.start,
      end: range.end,
    };
  }

  return null;
}
