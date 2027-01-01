import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySettingsSnapshot,
  getSettingsSnapshot,
  useSettingsStore,
  type AccentId,
  type SettingsSnapshot,
  type WallpaperId,
} from "./settings-store";

describe("settings-store desktop settings", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps desktop icons visible with a short dock by default", () => {
    const settings = useSettingsStore.getState();
    expect(settings.showDesktopIcons).toBe(true);
    expect(settings.pinnedApps).toEqual(["files", "terminal"]);
  });

  it("pins and unpins built-in apps without duplicates", () => {
    const settings = useSettingsStore.getState();
    settings.togglePinnedApp("editor");
    expect(useSettingsStore.getState().pinnedApps).toEqual(["files", "terminal", "editor"]);
    settings.togglePinnedApp("files");
    expect(useSettingsStore.getState().pinnedApps).toEqual(["terminal", "editor"]);
    settings.togglePinnedApp("unknown-app");
    expect(useSettingsStore.getState().pinnedApps).toEqual(["terminal", "editor"]);
  });

  it("drops unknown or repeated ids when pinning a list", () => {
    useSettingsStore.getState().setPinnedApps(["note", "note", "missing", "store"]);
    expect(useSettingsStore.getState().pinnedApps).toEqual(["note", "store"]);
  });

  it("persists the desktop icon switch and Studio autosave defaults", () => {
    const initial = useSettingsStore.getState();
    expect(initial.studioAutoSave).toBe(true);
    expect(initial.studioAutoSaveSeconds).toBe(5);
    expect(initial.studioAutoCompile).toBe(true);

    initial.setStudioAutoSaveSeconds(10);
    initial.setStudioAutoSave(false);
    expect(useSettingsStore.getState().studioAutoSaveSeconds).toBe(10);
    expect(useSettingsStore.getState().studioAutoSave).toBe(false);

    useSettingsStore.getState().setShowDesktopIcons(false);
    expect(useSettingsStore.getState().showDesktopIcons).toBe(false);
    useSettingsStore.getState().reset();
    expect(useSettingsStore.getState().showDesktopIcons).toBe(true);
    expect(useSettingsStore.getState().studioAutoSave).toBe(true);
    expect(useSettingsStore.getState().studioAutoSaveSeconds).toBe(5);
  });

  it("exports a detached snapshot with all serializable preference fields", () => {
    const store = useSettingsStore.getState();
    store.setWallpaper("mint");
    store.setAccent("rose");
    store.setEditorFontSize(16);
    store.setTerminalFontSize(14);
    store.setCompact(true);
    store.setReducedEffects(true);
    store.setAutoHideTaskbar(true);
    store.setShowWidgets(false);
    store.setShowDesktopIcons(false);
    store.setPinnedApps(["files", "editor"]);
    store.setStudioAutoSave(false);
    store.setStudioAutoSaveSeconds(20);
    store.setStudioAutoCompile(false);
    store.setStudioWordWrap(true);

    const snapshot = getSettingsSnapshot();
    expect(snapshot).toEqual({
      wallpaper: "mint",
      accent: "rose",
      editorFontSize: 16,
      terminalFontSize: 14,
      compact: true,
      reducedEffects: true,
      autoHideTaskbar: true,
      showWidgets: false,
      showDesktopIcons: false,
      pinnedApps: ["files", "editor"],
      studioAutoSave: false,
      studioAutoSaveSeconds: 20,
      studioAutoCompile: false,
      studioWordWrap: true,
      backgroundServiceOverrides: {},
      autoStartOverrides: {},
    });

    snapshot.pinnedApps.push("store");
    expect(useSettingsStore.getState().pinnedApps).toEqual(["files", "editor"]);
  });

  it("validates, clamps, and persists snapshots applied from remote data", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });

    applySettingsSnapshot({
      wallpaper: "invalid" as WallpaperId,
      accent: "unknown" as AccentId,
      editorFontSize: 99,
      terminalFontSize: 4,
      compact: true,
      reducedEffects: false,
      autoHideTaskbar: true,
      showWidgets: false,
      pinnedApps: ["editor", "editor", "bad-app", "note"],
      studioAutoSave: false,
      studioAutoSaveSeconds: 120,
      studioWordWrap: true,
    });

    const applied = getSettingsSnapshot();
    expect(applied).toEqual({
      wallpaper: "aurora",
      accent: "blue",
      editorFontSize: 20,
      terminalFontSize: 10,
      compact: true,
      reducedEffects: false,
      autoHideTaskbar: true,
      showWidgets: false,
      showDesktopIcons: true,
      pinnedApps: ["editor", "note"],
      studioAutoSave: false,
      studioAutoSaveSeconds: 60,
      studioAutoCompile: true,
      studioWordWrap: true,
      backgroundServiceOverrides: {},
      autoStartOverrides: {},
    });

    expect(JSON.parse(storage.get("webos:settings") ?? "{}")).toEqual(applied);
  });

  it("falls back safely on non-finite numbers and ignores malformed non-object inputs", () => {
    useSettingsStore.getState().setWallpaper("sand");
    applySettingsSnapshot(null as unknown as Partial<SettingsSnapshot>);
    applySettingsSnapshot([] as unknown as Partial<SettingsSnapshot>);
    applySettingsSnapshot("broken" as unknown as Partial<SettingsSnapshot>);
    expect(useSettingsStore.getState().wallpaper).toBe("sand");

    applySettingsSnapshot({
      editorFontSize: Number.NaN,
      terminalFontSize: Number.POSITIVE_INFINITY,
      studioAutoSaveSeconds: 0,
      pinnedApps: "not-an-array" as unknown as string[],
    });

    const applied = getSettingsSnapshot();
    expect(applied.editorFontSize).toBe(13);
    expect(applied.terminalFontSize).toBe(13);
    expect(applied.studioAutoSaveSeconds).toBe(1);
    expect(applied.pinnedApps).toEqual(["files", "terminal"]);
  });
});
