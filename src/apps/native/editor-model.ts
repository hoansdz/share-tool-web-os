import { detectLanguage, formatCode, type CodeLanguage } from "@/lib/code-formatter";
import { HOME, isInside, normalizeFsPath } from "@/lib/path";

export interface EditorTab {
  path: string;
  text: string;
  saved: string;
  view?: "source" | "formatted" | "split";
  language?: CodeLanguage;
  fresh?: boolean;
}

export function editorView(tab?: EditorTab | null) {
  const language = tab?.language ?? detectLanguage(tab?.path ?? "");
  return tab?.view ?? (language === "md" ? "formatted" : "source");
}

export function displayCode(source: string, language: CodeLanguage): string {
  if (language === "md" || language === "txt") return source;
  try {
    if (language === "json") return JSON.stringify(JSON.parse(source), null, 2);
    return formatCode(source, language);
  } catch { return source; }
}

export async function recoverTabs(raw: string, read: (path: string) => Promise<string>): Promise<EditorTab[]> {
  const records: unknown = JSON.parse(raw);
  if (!Array.isArray(records)) return [];
  const result: EditorTab[] = [];
  for (const row of records) {
    if (!row || typeof row.path !== "string" || !row.path ||
        typeof row.text !== "string" || typeof row.saved !== "string") continue;
    let path: string;
    try { path = normalizeFsPath(row.path); } catch { continue; }
    if (!isInside(path, HOME) || result.some(tab => tab.path === path)) continue;
    const disk = await read(path).catch(() => null);
    const draft = row.text !== row.saved;
    result.push({
      path, text: draft || disk === null ? row.text : disk, saved: disk ?? "",
      // Require Save As if another program changed the original after this draft.
      fresh: disk === null || (draft && disk !== row.saved && disk !== row.text),
      view: draft ? "source" : undefined,
    });
  }
  return result;
}
