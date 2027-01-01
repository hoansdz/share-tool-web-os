import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SETTINGS_CLOUD_PATH,
  SETTINGS_SYNC_DEBOUNCE_MS,
  initSettingsCloudSync,
  pullSettingsFromCloud,
  pushSettingsToCloud,
  resetSettingsSyncState,
  type SettingsSyncAdapter,
} from "./settings-sync";
import { getSettingsSnapshot, useSettingsStore } from "@/store/settings-store";

function createAdapter(overrides: Partial<SettingsSyncAdapter> = {}): SettingsSyncAdapter {
  return {
    download: vi.fn(async () => null),
    upload: vi.fn(async () => true),
    ...overrides,
  };
}

describe("settings-sync", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T10:00:00.000Z"));
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });
    useSettingsStore.getState().reset();
    resetSettingsSyncState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("applies remote settings when remote updatedAt is strictly newer", async () => {
    const remotePayload = {
      updatedAt: Date.now() + 5_000,
      settings: {
        ...getSettingsSnapshot(),
        wallpaper: "sand",
        accent: "violet",
        editorFontSize: 30,
        pinnedApps: ["editor", "editor", "unknown"],
      },
    };
    const adapter = createAdapter({
      download: vi.fn(async () => JSON.stringify(remotePayload)),
    });

    const result = await pullSettingsFromCloud("user-1", adapter);
    expect(result).toEqual({ ok: true, applied: true });
    expect(adapter.download).toHaveBeenCalledWith("user-1", SETTINGS_CLOUD_PATH);
    expect(useSettingsStore.getState().wallpaper).toBe("sand");
    expect(useSettingsStore.getState().accent).toBe("violet");
    expect(useSettingsStore.getState().editorFontSize).toBe(20);
    expect(useSettingsStore.getState().pinnedApps).toEqual(["editor"]);
  });

  it("ignores remote settings when remote updatedAt is older or equal", async () => {
    const newerTimestamp = Date.now() + 10_000;
    const firstAdapter = createAdapter({
      download: vi.fn(async () =>
        JSON.stringify({
          updatedAt: newerTimestamp,
          settings: { ...getSettingsSnapshot(), wallpaper: "mint" },
        }),
      ),
    });
    await pullSettingsFromCloud("user-1", firstAdapter);
    expect(useSettingsStore.getState().wallpaper).toBe("mint");

    const equalAdapter = createAdapter({
      download: vi.fn(async () =>
        JSON.stringify({
          updatedAt: newerTimestamp,
          settings: { ...getSettingsSnapshot(), wallpaper: "daylight" },
        }),
      ),
    });
    expect(await pullSettingsFromCloud("user-1", equalAdapter)).toEqual({ ok: true, applied: false });
    expect(useSettingsStore.getState().wallpaper).toBe("mint");

    const olderAdapter = createAdapter({
      download: vi.fn(async () =>
        JSON.stringify({
          updatedAt: newerTimestamp - 1_000,
          settings: { ...getSettingsSnapshot(), wallpaper: "sand" },
        }),
      ),
    });
    expect(await pullSettingsFromCloud("user-1", olderAdapter)).toEqual({ ok: true, applied: false });
    expect(useSettingsStore.getState().wallpaper).toBe("mint");
  });

  it("ignores corrupt or invalid remote payloads without throwing or changing state", async () => {
    useSettingsStore.getState().setWallpaper("daylight");
    const cases = [
      "{not-json",
      "null",
      "[]",
      JSON.stringify({ updatedAt: "soon", settings: {} }),
      JSON.stringify({ updatedAt: 1000, settings: "invalid" }),
      JSON.stringify({ updatedAt: -10, settings: {} }),
    ];

    for (const raw of cases) {
      const adapter = createAdapter({
        download: vi.fn(async () => raw),
      });
      const result = await pullSettingsFromCloud("user-1", adapter);
      expect(result).toEqual({ ok: false, applied: false });
      expect(useSettingsStore.getState().wallpaper).toBe("daylight");
    }
  });

  it("skips upload when the snapshot hash has not changed since last sync", async () => {
    const adapter = createAdapter();

    const first = await pushSettingsToCloud("user-1", adapter);
    expect(first).toEqual({ ok: true });
    expect(adapter.upload).toHaveBeenCalledTimes(1);

    const second = await pushSettingsToCloud("user-1", adapter);
    expect(second).toEqual({ ok: true, skipped: true });
    expect(adapter.upload).toHaveBeenCalledTimes(1);

    useSettingsStore.getState().setAccent("amber");
    const third = await pushSettingsToCloud("user-1", adapter);
    expect(third).toEqual({ ok: true });
    expect(adapter.upload).toHaveBeenCalledTimes(2);
  });

  it("does not re-upload immediately after applying a remote pull on init", async () => {
    const remotePayload = {
      updatedAt: Date.now() + 2_000,
      settings: {
        ...getSettingsSnapshot(),
        wallpaper: "mint",
        studioWordWrap: true,
      },
    };
    const adapter = createAdapter({
      download: vi.fn(async () => JSON.stringify(remotePayload)),
    });

    const unsubscribe = initSettingsCloudSync("user-1", adapter);
    await vi.advanceTimersByTimeAsync(SETTINGS_SYNC_DEBOUNCE_MS * 2);

    expect(useSettingsStore.getState().wallpaper).toBe("mint");
    expect(useSettingsStore.getState().studioWordWrap).toBe(true);
    expect(adapter.upload).not.toHaveBeenCalled();

    unsubscribe();
  });

  it("debounces rapid local edits into a single cloud upload and stops after unsubscribe", async () => {
    const adapter = createAdapter();
    const unsubscribe = initSettingsCloudSync("user-1", adapter);
    await vi.advanceTimersByTimeAsync(0);

    useSettingsStore.getState().setWallpaper("sand");
    await vi.advanceTimersByTimeAsync(SETTINGS_SYNC_DEBOUNCE_MS - 200);
    useSettingsStore.getState().setAccent("green");
    useSettingsStore.getState().setTerminalFontSize(16);

    await vi.advanceTimersByTimeAsync(SETTINGS_SYNC_DEBOUNCE_MS - 1);
    expect(adapter.upload).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(adapter.upload).toHaveBeenCalledTimes(1);

    const [, path, payloadText] = (adapter.upload as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      string,
      string,
    ];
    expect(path).toBe(SETTINGS_CLOUD_PATH);
    const uploaded = JSON.parse(payloadText) as { updatedAt: number; settings: ReturnType<typeof getSettingsSnapshot> };
    expect(typeof uploaded.updatedAt).toBe("number");
    expect(uploaded.settings.wallpaper).toBe("sand");
    expect(uploaded.settings.accent).toBe("green");
    expect(uploaded.settings.terminalFontSize).toBe(16);

    unsubscribe();
    useSettingsStore.getState().setWallpaper("daylight");
    await vi.advanceTimersByTimeAsync(SETTINGS_SYNC_DEBOUNCE_MS * 2);
    expect(adapter.upload).toHaveBeenCalledTimes(1);
  });
});
