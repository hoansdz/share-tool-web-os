import { detectLanguage, formatCode, type CodeLanguage } from "@/lib/code-formatter";
import { HOME, isInside, normalizeFsPath } from "@/lib/path";

export interface EditorTab {
  path: string;
  text: string;
  saved: string;
  view?: "source" | "formatted" | "split";
  language?: CodeLanguage;
  fresh?: boolean;
  /** The file on disk no longer matches what this tab last loaded or saved. */
  disk?: "changed" | "removed";
}

/** Reconciles a tab with the file on disk; `null` means the file is gone. */
export function reconcileTab(tab: EditorTab, disk: string | null): EditorTab {
  if (tab.fresh) return tab;
  if (disk === null) return tab.disk === "removed" ? tab : { ...tab, disk: "removed" };
  if (disk === tab.text || tab.text === tab.saved) {
    if (disk === tab.text && disk === tab.saved && !tab.disk) return tab;
    return { ...tab, text: disk, saved: disk, disk: undefined };
  }
  const next = disk === tab.saved ? undefined : "changed";
  return tab.disk === next ? tab : { ...tab, disk: next };
}

/**
 * Points tabs at the new place of a moved or renamed file or folder, keeping unsaved text.
 * A tab whose new path is already open stays as it is: two tabs may not share one path.
 */
export function followMove(tabs: EditorTab[], from: string, to: string): EditorTab[] {
  const open = new Set(tabs.map((tab) => tab.path));
  let changed = false;
  const next = tabs.map((tab) => {
    if (tab.fresh || !isInside(tab.path, from)) return tab;
    const path = to + tab.path.slice(from.length);
    if (open.has(path)) return tab;
    changed = true;
    return { ...tab, path };
  });
  return changed ? next : tabs;
}

/** What closing a tab should do: a draft that cannot simply be saved needs an answer first. */
export function closeAction(tab: EditorTab, canWrite: boolean): "close" | "save" | "ask" {
  if (tab.text === tab.saved) return "close";
  return !canWrite || tab.disk ? "ask" : "save";
}

/** Tab to focus after closing `closed`: stay on the same tab when possible. */
export function activeAfterClose(active: number, closed: number): number {
  return closed < active ? active - 1 : active;
}

/** Case-insensitive matches, by the same rule Replace all uses. */
export function findTextMatches(text: string, find: string): number[] {
  if (!find) return [];
  const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  return Array.from(text.matchAll(pattern), (match) => match.index);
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
