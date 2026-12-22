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
