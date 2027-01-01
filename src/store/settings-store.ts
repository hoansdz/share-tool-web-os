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

export interface SettingsSnapshot {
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
  backgroundServiceOverrides: Record<string, boolean>;
  /** Per app: open at startup or not, whatever its manifest says. */
  autoStartOverrides: Record<string, boolean>;
}

export function backgroundServiceKey(appId: string, serviceId: string): string {
  return `${appId}:${serviceId}`;
}

export interface SettingsState extends SettingsSnapshot {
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
  setBackgroundServiceEnabled(appId: string, serviceId: string, enabled: boolean): void;
  clearAppBackgroundServiceOverrides(appId: string): void;
  setAutoStart(appId: string, enabled: boolean): void;
  clearAutoStart(appId: string): void;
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
  backgroundServiceOverrides: {} as Record<string, boolean>,
  autoStartOverrides: {} as Record<string, boolean>,
};

const APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const BG_KEY_RE = /^[a-z0-9][a-z0-9-]{1,63}:[a-z][a-z0-9_-]{0,31}$/;

function sanitizeOverrides(value: unknown, keyPattern: RegExp): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, boolean> = {};
  let count = 0;
  for (const [key, enabled] of Object.entries(value as Record<string, unknown>)) {
    if (count >= 256) break;
    if (typeof enabled !== "boolean" || !keyPattern.test(key)) continue;
    result[key] = enabled;
    count += 1;
  }
  return result;
}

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

function sanitizeSnapshot(raw: unknown): SettingsSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps], backgroundServiceOverrides: {}, autoStartOverrides: {} };
  }
  const parsed = raw as Partial<SettingsSnapshot>;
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
    backgroundServiceOverrides: sanitizeOverrides(parsed.backgroundServiceOverrides, BG_KEY_RE),
    autoStartOverrides: sanitizeOverrides(parsed.autoStartOverrides, APP_ID_RE),
  };
}

function load(): SettingsSnapshot {
  if (typeof localStorage === "undefined") {
    return { ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps], backgroundServiceOverrides: {}, autoStartOverrides: {} };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps], backgroundServiceOverrides: {}, autoStartOverrides: {} };
    return sanitizeSnapshot(JSON.parse(raw));
  } catch {
    return { ...DEFAULTS, pinnedApps: [...DEFAULTS.pinnedApps], backgroundServiceOverrides: {}, autoStartOverrides: {} };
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

function pickSnapshot(state: SettingsSnapshot): SettingsSnapshot {
  return {
    wallpaper: state.wallpaper,
    accent: state.accent,
    editorFontSize: state.editorFontSize,
    terminalFontSize: state.terminalFontSize,
    compact: state.compact,
    reducedEffects: state.reducedEffects,
    autoHideTaskbar: state.autoHideTaskbar,
    showWidgets: state.showWidgets,
    showDesktopIcons: state.showDesktopIcons,
    pinnedApps: [...state.pinnedApps],
    studioAutoSave: state.studioAutoSave,
    studioAutoSaveSeconds: state.studioAutoSaveSeconds,
    studioAutoCompile: state.studioAutoCompile,
    studioWordWrap: state.studioWordWrap,
    backgroundServiceOverrides: { ...state.backgroundServiceOverrides },
    autoStartOverrides: { ...state.autoStartOverrides },
  };
}

function save(state: SettingsState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pickSnapshot(state)));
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
    setBackgroundServiceEnabled: (appId, serviceId, enabled) => {
      const key = backgroundServiceKey(appId, serviceId);
      if (!BG_KEY_RE.test(key)) return;
      commit({
        backgroundServiceOverrides: {
          ...get().backgroundServiceOverrides,
          [key]: Boolean(enabled),
        },
      });
    },
    clearAppBackgroundServiceOverrides: (appId) => {
      const prefix = `${appId}:`;
      const current = get().backgroundServiceOverrides;
      const entries = Object.entries(current).filter(([key]) => !key.startsWith(prefix));
      if (entries.length === Object.keys(current).length) return;
      commit({ backgroundServiceOverrides: Object.fromEntries(entries) });
    },
    setAutoStart: (appId, enabled) => {
      if (!APP_ID_RE.test(appId)) return;
      commit({ autoStartOverrides: { ...get().autoStartOverrides, [appId]: Boolean(enabled) } });
    },
    clearAutoStart: (appId) => {
      const { [appId]: removed, ...rest } = get().autoStartOverrides;
      if (removed !== undefined) commit({ autoStartOverrides: rest });
    },
    reset: () =>
      commit({
        ...DEFAULTS,
        pinnedApps: [...DEFAULTS.pinnedApps],
        backgroundServiceOverrides: {},
        autoStartOverrides: {},
      }),
  };
});

export function getSettingsSnapshot(): SettingsSnapshot {
  return pickSnapshot(useSettingsStore.getState());
}

export function applySettingsSnapshot(raw: Partial<SettingsSnapshot>): void {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  try {
    const next = sanitizeSnapshot(raw);
    useSettingsStore.setState(next);
    save(useSettingsStore.getState());
  } catch {
    /* ignore malformed remote snapshot */
  }
}

export function accentHex(id: AccentId): string {
  return ACCENTS.find((item) => item.id === id)?.hex ?? ACCENTS[0].hex;
}

export function isBackgroundServiceEnabled(appId: string, serviceId: string, defaultEnabled = true): boolean {
  const key = backgroundServiceKey(appId, serviceId);
  const overrides = useSettingsStore.getState().backgroundServiceOverrides;
  return overrides[key] !== undefined ? overrides[key] : defaultEnabled;
}
