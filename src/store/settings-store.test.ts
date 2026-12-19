import { beforeEach, describe, expect, it } from "vitest";
import { useSettingsStore } from "./settings-store";

describe("settings-store desktop settings", () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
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
});
