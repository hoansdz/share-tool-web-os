import { getWordRangeAtOffset } from "../hover";
import type { WorkspaceIndexer } from "../indexer";
import { inferExpressionType } from "../inference";
import { resolveScopeAtOffset } from "../scope";
import { tokenize } from "../tokenizer";
import { unwrapNullable } from "../types";

export interface Location {
  file: string;
  start: number;
  end: number;
  line: number;
  column: number;
}

export interface TextEdit {
  file: string;
  start: number;
  end: number;
  newText: string;
}

/** Resolve cross-file definition for the symbol at `offset` in `path`. */
export function getDefinitionForOffset(
  indexer: WorkspaceIndexer,
  path: string,
  offset: number,
): Location | null {
  const entry = indexer.getFile(path);
  if (!entry) return null;

  const range = getWordRangeAtOffset(entry.source, offset);
  if (!range) return null;

  const symbols = indexer.buildSymbolTableForFile(path);

  // Member access definition (`expr.member`)
  const before = entry.source.slice(0, range.start).trimEnd();
  if (before.endsWith(".")) {
    const chainMatch = /([A-Za-z_][A-Za-z0-9_. \t()[\]]*)\.$/.exec(before);
    if (chainMatch) {
      const recv = chainMatch[1].trim();
      const recvType = symbols.classes.has(recv)
        ? { name: recv, nullable: false }
        : inferExpressionType(recv, entry.parsed, symbols, range.start);
      const base = unwrapNullable(recvType);
      const cls = symbols.classes.get(base.name);
      if (cls) {
        const f = cls.fields.find((x) => x.name === range.word);
        if (f) {
          return { file: cls.file, ...f.span };
        }
        const m = cls.methods.find((x) => x.name === range.word);
        if (m) {
          return { file: cls.file, ...m.span };
        }
      }
    }
  }

  // Local scope definition
  const scope = resolveScopeAtOffset(entry.parsed, offset);
  const local = [...scope.bindings].reverse().find((b) => b.name === range.word);
  if (local) {
    return {
      file: local.file,
      start: local.start,
      end: local.end,
      line: local.line,
      column: local.column,
    };
  }

  // Cross-file / global / virtual symbol definition
  const sym = symbols.findSymbolByName(range.word);
  if (sym) {
    return { file: sym.file, ...sym.span };
  }

  return null;
}

/** Find all semantic references (skipping comments and string literals) across indexed files. */
export function findReferencesForOffset(
  indexer: WorkspaceIndexer,
  path: string,
  offset: number,
): Location[] {
  const entry = indexer.getFile(path);
  if (!entry) return [];

  const range = getWordRangeAtOffset(entry.source, offset);
  if (!range) return [];

  const targetName = range.word;
  const refs: Location[] = [];

  for (const fileEntry of indexer.getAllFiles()) {
    const tokens = tokenize(fileEntry.source, false);
    for (const tok of tokens) {
      if (tok.kind === "identifier" && tok.value === targetName) {
        refs.push({
          file: fileEntry.path,
          start: tok.start,
          end: tok.end,
          line: tok.line,
          column: tok.column,
        });
      }
    }
  }

  return refs;
}

/** Compute semantic rename edits across all indexed files (comments & strings are untouched). */
export function renameSymbolAtOffset(
  indexer: WorkspaceIndexer,
  path: string,
  offset: number,
  newName: string,
): TextEdit[] {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) {
    throw new Error(`Tên mới "${newName}" không phải identifier Autolang hợp lệ.`);
  }
  const refs = findReferencesForOffset(indexer, path, offset);
  return refs.map((ref) => ({
    file: ref.file,
    start: ref.start,
    end: ref.end,
    newText: newName,
  }));
}
