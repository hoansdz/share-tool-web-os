import { HOME } from "@/lib/path";
import { isInsideStudioHome } from "./studio-limits";

export type StudioBottomTab = "terminal" | "problems" | "output" | "inspector" | "schedule" | "resources";
export type StudioSidebarTab = "explorer" | "outline" | "search" | "git";

export interface StudioPersistedState {
  workspaceRoot: string;
  terminalCwd: string;
  openTabs: string[];
  activeTab: string | null;
  explorerOpen: boolean;
  sidebarTab?: StudioSidebarTab;
  panelOpen: boolean;
  bottomTab: StudioBottomTab;
}

const STORAGE_PREFIX = "webos:app-studio:state:";

const DEFAULT_STATE: StudioPersistedState = {
  workspaceRoot: HOME,
  terminalCwd: HOME,
  openTabs: [],
  activeTab: null,
  explorerOpen: true,
  sidebarTab: "explorer",
  panelOpen: true,
  bottomTab: "terminal",
};

/** Where `path` is after `from` (a file or folder) was moved or renamed to `to`. */
export function movedPath(path: string, from: string, to: string): string {
  return path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}

/**
 * Moves open buffers to their new paths, keeping unsaved text, and returns old path -> new path.
 * A buffer whose new path is already open stays as it is: two tabs may not share one path.
 */
export function moveOpenBuffers(
  drafts: Record<string, string>,
  saved: Record<string, string>,
  from: string,
  to: string,
): Map<string, string> {
  const moved = new Map<string, string>();
  for (const path of Object.keys(drafts)) {
    const next = movedPath(path, from, to);
    if (next === path || drafts[next] !== undefined || !isInsideStudioHome(next)) continue;
    drafts[next] = drafts[path];
    delete drafts[path];
    if (saved[path] !== undefined) {
      saved[next] = saved[path];
      delete saved[path];
    }
    moved.set(path, next);
  }
  return moved;
}

/** Open buffers at or below a deleted path that hold no unsaved text, so their tabs can close. */
export function cleanBuffersUnder(
  drafts: Record<string, string>,
  saved: Record<string, string>,
  removed: string,
): string[] {
  return Object.keys(drafts).filter(
    (path) => (path === removed || path.startsWith(`${removed}/`)) && drafts[path] === saved[path],
  );
}

function sanitizePath(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || !isInsideStudioHome(raw)) return fallback;
  return raw;
}

function sanitizeTab(raw: unknown): StudioBottomTab {
  return raw === "problems" || raw === "output" || raw === "inspector" || raw === "schedule" || raw === "resources" ? raw : "terminal";
}

function sanitizeSidebarTab(raw: unknown): StudioSidebarTab {
  return raw === "outline" || raw === "search" || raw === "git" ? raw : "explorer";
}

const memoryStorage = new Map<string, string>();

function getStorage(
  custom?: Pick<Storage, "getItem" | "setItem">,
): Pick<Storage, "getItem" | "setItem"> {
  if (custom) return custom;
  if (typeof localStorage !== "undefined") return localStorage;
  return {
    getItem: (key) => memoryStorage.get(key) ?? null,
    setItem: (key, value) => {
      memoryStorage.set(key, value);
    },
  };
}

export function loadStudioState(
  userId: string,
  customStorage?: Pick<Storage, "getItem" | "setItem">,
): StudioPersistedState {
  const storage = getStorage(customStorage);
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${userId || "local"}`);
    if (!raw) return { ...DEFAULT_STATE, openTabs: [] };
    const parsed = JSON.parse(raw) as Partial<StudioPersistedState>;
    const openTabs = Array.isArray(parsed.openTabs)
      ? [...new Set(parsed.openTabs.filter((item): item is string => typeof item === "string" && isInsideStudioHome(item)))]
      : [];
    const activeTab =
      typeof parsed.activeTab === "string" && openTabs.includes(parsed.activeTab)
        ? parsed.activeTab
        : (openTabs[0] ?? null);
    return {
      workspaceRoot: sanitizePath(parsed.workspaceRoot, HOME),
      terminalCwd: sanitizePath(parsed.terminalCwd, HOME),
      openTabs,
      activeTab,
      explorerOpen: parsed.explorerOpen === undefined ? true : Boolean(parsed.explorerOpen),
      sidebarTab: sanitizeSidebarTab(parsed.sidebarTab),
      panelOpen: parsed.panelOpen === undefined ? true : Boolean(parsed.panelOpen),
      bottomTab: sanitizeTab(parsed.bottomTab),
    };
  } catch {
    return { ...DEFAULT_STATE, openTabs: [] };
  }
}

export function saveStudioState(
  userId: string,
  state: StudioPersistedState,
  customStorage?: Pick<Storage, "getItem" | "setItem">,
): void {
  const storage = getStorage(customStorage);
  try {
    storage.setItem(`${STORAGE_PREFIX}${userId || "local"}`, JSON.stringify(state));
  } catch {
    /* private mode */
  }
}

export type SaveDecision = "write" | "conflict" | "missing";

/**
 * Decides what saving a tab may do. `disk` is null when the file no longer exists:
 * an explicit save brings it back, the autosave timer must not undo a deletion.
 */
export function decideSave(input: {
  base: string | undefined;
  draft: string;
  disk: string | null;
  autoSave: boolean;
}): SaveDecision {
  if (input.base === undefined) return "write";
  if (input.disk === null) return input.autoSave ? "missing" : "write";
  return input.disk !== input.base && input.disk !== input.draft ? "conflict" : "write";
}
