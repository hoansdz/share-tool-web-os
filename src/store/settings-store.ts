import { editorAppId } from "@/lib/editor-links";
import { create } from "zustand";
import { listBuiltInApps } from "@/apps/registry";

export type WallpaperId = "aurora" | "daylight" | "mint" | "sand";
export type AccentId = "blue" | "violet" | "green" | "rose" | "amber";

export const WALLPAPERS: ReadonlyArray<{ id: WallpaperId; label: string; hint: string }> = [
  { id: "aurora", label: "Aurora", hint: "Tím xanh, mặc định" },
  { id: "daylight", label: "Daylight", hint: "Trắng xanh nhẹ" },
  { id: "mint", label: "Mint", hint: "Xanh bạc hà" },
  { id: "sand", label: "Sand", hint: "Kem ấm" },
];

export const ACCENTS: ReadonlyArray<{ id: AccentId; label: string; hex: string }> = [
  { id: "blue", label: "Xanh dương", hex: "#0a6cf0" },
  { id: "violet", label: "Tím", hex: "#6d4aef" },
  { id: "green", label: "Xanh lá", hex: "#0f9d63" },
  { id: "rose", label: "Hồng", hex: "#e0446f" },
  { id: "amber", label: "Hổ phách", hex: "#c2750a" },
];

const STORAGE_KEY = "webos:settings";
const BUILT_IN_APP_IDS = new Set([
  ...listBuiltInApps().map((app) => app.id),
  "note",
  "calculator",
  "focus-clock",
]);
const DEFAULT_PINNED_APPS = ["files", "terminal"];

export interface SettingsState {
  wallpaper: WallpaperId;
  accent: AccentId;
  editorFontSize: number;
  terminalFontSize: number;
  compact: boolean;
  reducedEffects: boolean;
  autoHideTaskbar: boolean;
  showWidgets: boolean;
  showDesktopIcons: boolean;
  pinnedApps: string[];
  studioAutoSave: boolean;
  studioAutoSaveSeconds: number;
  studioAutoCompile: boolean;
  studioWordWrap: boolean;
  setWallpaper(id: WallpaperId): void;
  setAccent(id: AccentId): void;
  setEditorFontSize(size: number): void;
  setTerminalFontSize(size: number): void;
  setCompact(value: boolean): void;
  setReducedEffects(value: boolean): void;
  setAutoHideTaskbar(value: boolean): void;
  setShowWidgets(value: boolean): void;
  setShowDesktopIcons(value: boolean): void;
  setPinnedApps(appIds: string[]): void;
  togglePinnedApp(appId: string): void;
  unpinApp(appId: string): void;
  setStudioAutoSave(value: boolean): void;
  setStudioAutoSaveSeconds(seconds: number): void;
  setStudioAutoCompile(value: boolean): void;
  setStudioWordWrap(value: boolean): void;
  reset(): void;
}

const DEFAULTS = {
  wallpaper: "aurora" as WallpaperId,
  accent: "blue" as AccentId,
  editorFontSize: 13,
  terminalFontSize: 13,
  compact: false,
  reducedEffects: false,
  autoHideTaskbar: false,
  showWidgets: true,
  showDesktopIcons: true,
  pinnedApps: [...DEFAULT_PINNED_APPS],
  studioAutoSave: true,
  studioAutoSaveSeconds: 5,
  studioAutoCompile: true,
  studioWordWrap: false,
};

function sanitizePinnedApps(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULTS.pinnedApps];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = editorAppId(item);
    if (BUILT_IN_APP_IDS.has(id) && !result.includes(id)) result.push(id);
  }
  return result;
}

function load(): typeof DEFAULTS {
  if (typeof localStorage === "undefined") return { ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps] };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps] };
    const parsed = JSON.parse(raw) as Partial<typeof DEFAULTS>;
    const wallpaper = WALLPAPERS.some((item) => item.id === parsed.wallpaper) ? parsed.wallpaper! : DEFAULTS.wallpaper;
    const accent = ACCENTS.some((item) => item.id === parsed.accent) ? parsed.accent! : DEFAULTS.accent;
    return {
      wallpaper,
      accent,
      editorFontSize: clampFont(parsed.editorFontSize, DEFAULTS.editorFontSize),
      terminalFontSize: clampFont(parsed.terminalFontSize, DEFAULTS.terminalFontSize),
      compact: Boolean(parsed.compact),
      reducedEffects: Boolean(parsed.reducedEffects),
      autoHideTaskbar: Boolean(parsed.autoHideTaskbar),
      showWidgets: parsed.showWidgets === undefined ? DEFAULTS.showWidgets : Boolean(parsed.showWidgets),
      showDesktopIcons:
        parsed.showDesktopIcons === undefined ? DEFAULTS.showDesktopIcons : Boolean(parsed.showDesktopIcons),
      pinnedApps: parsed.pinnedApps === undefined ? [...DEFAULTS.pinnedApps] : sanitizePinnedApps(parsed.pinnedApps),
      studioAutoSave:
        parsed.studioAutoSave === undefined ? DEFAULTS.studioAutoSave : Boolean(parsed.studioAutoSave),
      studioAutoSaveSeconds: clampSeconds(parsed.studioAutoSaveSeconds, DEFAULTS.studioAutoSaveSeconds),
      studioAutoCompile:
        parsed.studioAutoCompile === undefined ? DEFAULTS.studioAutoCompile : Boolean(parsed.studioAutoCompile),
      studioWordWrap:
        parsed.studioWordWrap === undefined ? DEFAULTS.studioWordWrap : Boolean(parsed.studioWordWrap),
    };
  } catch {
    return { ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps] };
  }
}

function clampFont(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(20, Math.max(10, Math.round(value)));
}

function clampSeconds(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(60, Math.max(1, Math.round(value)));
}

function save(state: SettingsState): void {
  if (typeof localStorage === "undefined") return;
  try {
    const {
      wallpaper,
      accent,
      editorFontSize,
      terminalFontSize,
      compact,
      reducedEffects,
      autoHideTaskbar,
      showWidgets,
      showDesktopIcons,
      pinnedApps,
      studioAutoSave,
      studioAutoSaveSeconds,
      studioAutoCompile,
      studioWordWrap,
    } = state;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        wallpaper,
        accent,
        editorFontSize,
        terminalFontSize,
        compact,
        reducedEffects,
        autoHideTaskbar,
        showWidgets,
        showDesktopIcons,
        pinnedApps,
        studioAutoSave,
        studioAutoSaveSeconds,
        studioAutoCompile,
        studioWordWrap,
      }),
    );
  } catch {
    /* private mode */
  }
}

const initial = load();

export const useSettingsStore = create<SettingsState>()((set, get) => {
  const commit = (patch: Partial<SettingsState>) => {
    set(patch);
    save(get());
  };
  return {
    ...initial,
    setWallpaper: (wallpaper) => commit({ wallpaper }),
    setAccent: (accent) => commit({ accent }),
    setEditorFontSize: (size) => commit({ editorFontSize: clampFont(size, initial.editorFontSize) }),
    setTerminalFontSize: (size) => commit({ terminalFontSize: clampFont(size, initial.terminalFontSize) }),
    setCompact: (compact) => commit({ compact }),
    setReducedEffects: (reducedEffects) => commit({ reducedEffects }),
    setAutoHideTaskbar: (autoHideTaskbar) => commit({ autoHideTaskbar }),
    setShowWidgets: (showWidgets) => commit({ showWidgets }),
    setShowDesktopIcons: (showDesktopIcons) => commit({ showDesktopIcons }),
    setPinnedApps: (appIds) => commit({ pinnedApps: sanitizePinnedApps(appIds) }),
    togglePinnedApp: (appId) => {
      if (!BUILT_IN_APP_IDS.has(appId)) return;
      const current = get().pinnedApps;
      const pinnedApps = current.includes(appId)
        ? current.filter((id) => id !== appId)
        : [...current, appId];
      commit({ pinnedApps });
    },
    unpinApp: (appId) => {
      const current = get().pinnedApps;
      if (!current.includes(appId)) return;
      commit({ pinnedApps: current.filter((id) => id !== appId) });
    },
    setStudioAutoSave: (studioAutoSave) => commit({ studioAutoSave }),
    setStudioAutoSaveSeconds: (seconds) =>
      commit({ studioAutoSaveSeconds: clampSeconds(seconds, DEFAULTS.studioAutoSaveSeconds) }),
    setStudioAutoCompile: (studioAutoCompile) => commit({ studioAutoCompile }),
    setStudioWordWrap: (studioWordWrap) => commit({ studioWordWrap }),
    reset: () => commit({ ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps] }),
  };
});

export function accentHex(id: AccentId): string {
  return ACCENTS.find((item) => item.id === id)?.hex ?? ACCENTS[0].hex;
}
