import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseManifest } from "@/runtime/contracts/manifest";
import {
  BACKGROUND_START_DELAY_MS,
  BackgroundServiceCoordinator,
} from "./background-services";

function baseManifest(overrides: Record<string, unknown> = {}) {
  return {
    id: "demo-app",
    name: "Demo App",
    version: "1.0.0",
    author: { name: "Tester" },
    engine: "autolang",
    permissions: { ui: true, notifications: false },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
    ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
    ...overrides,
  };
}

describe("manifest backgroundServices contract", () => {
  it("accepts valid once and interval services for sandbox apps", () => {
    const manifest = parseManifest(
      baseManifest({
        backgroundServices: [
          {
            id: "initial-sync",
            name: "Đồng bộ ban đầu",
            entry: "services/sync.atl",
            mode: "once",
          },
          {
            id: "periodic-check",
            name: "Kiểm tra định kỳ",
            entry: "services/check.atl",
            mode: "interval",
            intervalMinutes: 15,
            enabledByDefault: false,
          },
        ],
      }),
    );

    expect(manifest.backgroundServices).toHaveLength(2);
    expect(manifest.backgroundServices?.[0]?.enabledByDefault).toBe(true);
    expect(manifest.backgroundServices?.[1]?.enabledByDefault).toBe(false);
    expect(manifest.backgroundServices?.[1]?.intervalMinutes).toBe(15);
  });

  it("rejects duplicate ids, wrong extension, missing intervalMinutes, and native apps", () => {
    expect(() =>
      parseManifest(
        baseManifest({
          backgroundServices: [
            { id: "dup", name: "A", entry: "a.atl", mode: "once" },
            { id: "dup", name: "B", entry: "b.atl", mode: "once" },
          ],
        }),
      ),
    ).toThrow(/Trùng mã dịch vụ nền/);

    expect(() =>
      parseManifest(
        baseManifest({
          engine: "quickjs",
          backgroundServices: [{ id: "bad-ext", name: "Bad", entry: "sync.atl", mode: "once" }],
        }),
      ),
    ).toThrow(/\.js/);

    expect(() =>
      parseManifest(
        baseManifest({
          backgroundServices: [{ id: "missing-interval", name: "Bad", entry: "sync.atl", mode: "interval" }],
        }),
      ),
    ).toThrow(/intervalMinutes/);

    expect(() =>
      parseManifest(
        baseManifest({
          engine: "native",
          backgroundServices: [{ id: "sys", name: "Bad", entry: "sync.atl", mode: "once" }],
        }),
      ),
    ).toThrow(/sandbox/);
  });

  it("normalizes relative ./ prefixes for manifest paths while blocking traversal", () => {
    const manifest = parseManifest(
      baseManifest({
        entry: "./main.atl",
        modules: ["./lib/helpers.atl", "././shared/types.atl"],
        tests: ["./tests/./smoke.json"],
        backgroundServices: [
          {
            id: "sync",
            name: "Đồng bộ",
            entry: "./services/./sync.atl",
            mode: "once",
          },
        ],
      }),
    );

    expect(manifest.entry).toBe("main.atl");
    expect(manifest.modules).toEqual(["lib/helpers.atl", "shared/types.atl"]);
    expect(manifest.tests).toEqual(["tests/smoke.json"]);
    expect(manifest.backgroundServices?.[0]?.entry).toBe("services/sync.atl");

    expect(() =>
      parseManifest(
        baseManifest({
          backgroundServices: [{ id: "escape", name: "Bad", entry: "./../secret.atl", mode: "once" }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseManifest(
        baseManifest({
          modules: ["./../other.atl"],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseManifest(
        baseManifest({
          tests: ["./../leak.json"],
        }),
      ),
    ).toThrow();
  });
});

describe("BackgroundServiceCoordinator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for every sync task to settle, then delays 3s before running services sequentially", async () => {
    const enabled = new Map<string, boolean>();
    const coordinator = new BackgroundServiceCoordinator({
      isEnabled: (appId, id, def) => enabled.get(`${appId}:${id}`) ?? def,
    });

    const events: string[] = [];
    coordinator.register({
      appId: "webos",
      appName: "Hệ thống",
      id: "scheduler",
      name: "Nhắc việc",
      source: "system",
      mode: "once",
      enabledByDefault: true,
      async run() {
        events.push("system");
      },
    });
    coordinator.register({
      appId: "demo-app",
      appName: "Demo",
      id: "sync",
      name: "Đồng bộ phụ",
      source: "app",
      mode: "once",
      enabledByDefault: true,
      async run() {
        events.push("app");
      },
    });

    let finishSync!: () => void;
    const slowSync = new Promise<void>((resolve) => {
      finishSync = resolve;
    });
    const failedSync = Promise.reject(new Error("offline"));

    const schedulePromise = coordinator.scheduleAfterSync("user-1", [slowSync, failedSync]);
    expect(coordinator.getSnapshot().phase).toBe("syncing");
    expect(events).toEqual([]);

    finishSync();
    await Promise.resolve();
    await Promise.resolve();

    expect(coordinator.getSnapshot().phase).toBe("waiting");
    await vi.advanceTimersByTimeAsync(BACKGROUND_START_DELAY_MS - 1);
    expect(events).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    await schedulePromise;

    expect(events).toEqual(["system", "app"]);
    expect(coordinator.getSnapshot().phase).toBe("ready");
    const appState = coordinator.getSnapshot().services.find((s) => s.key === "demo-app:sync");
    expect(appState?.status).toBe("stopped");
    expect(appState?.runCount).toBe(1);
  });

  it("cancels pending startup run when switching accounts during the 3s settle window", async () => {
    const coordinator = new BackgroundServiceCoordinator({
      isEnabled: (_appId, _id, def) => def,
    });
    const run = vi.fn(async () => {});
    coordinator.register({
      appId: "demo-app",
      appName: "Demo",
      id: "sync",
      name: "Đồng bộ",
      source: "app",
      mode: "once",
      enabledByDefault: true,
      run,
    });

    const p = coordinator.scheduleAfterSync("user-1", Promise.resolve());
    await Promise.resolve();
    await Promise.resolve();
    expect(coordinator.getSnapshot().phase).toBe("waiting");

    coordinator.cancelAndStopAll();
    await vi.advanceTimersByTimeAsync(BACKGROUND_START_DELAY_MS + 1000);
    await p;

    expect(run).not.toHaveBeenCalled();
    expect(coordinator.getSnapshot().phase).toBe("idle");
  });

  it("supports interval mode and stops immediately when disabled in settings", async () => {
    const overrides = new Map<string, boolean>();
    const coordinator = new BackgroundServiceCoordinator({
      isEnabled: (appId, id, def) => overrides.get(`${appId}:${id}`) ?? def,
      isPageHidden: () => false,
      isOffline: () => false,
    });
    const run = vi.fn(async () => {});
    coordinator.register({
      appId: "demo-app",
      appName: "Demo",
      id: "poll",
      name: "Theo dõi",
      source: "app",
      mode: "interval",
      intervalMinutes: 5,
      enabledByDefault: true,
      run,
    });

    const p = coordinator.scheduleAfterSync("user-1", Promise.resolve());
    await vi.advanceTimersByTimeAsync(BACKGROUND_START_DELAY_MS);
    await p;
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(run).toHaveBeenCalledTimes(2);

    overrides.set("demo-app:poll", false);
    coordinator.syncEnabledState();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(coordinator.getSnapshot().services[0]?.status).toBe("disabled");
  });

  it("respects enabledByDefault when no user override exists", async () => {
    const coordinator = new BackgroundServiceCoordinator({
      isEnabled: (_appId, _id, def) => def,
    });
    const run = vi.fn(async () => {});
    coordinator.register({
      appId: "demo-app",
      appName: "Demo",
      id: "opt-in",
      name: "Tùy chọn",
      source: "app",
      mode: "once",
      enabledByDefault: false,
      run,
    });

    const p = coordinator.scheduleAfterSync("user-1", Promise.resolve());
    await vi.advanceTimersByTimeAsync(BACKGROUND_START_DELAY_MS);
    await p;
    expect(run).not.toHaveBeenCalled();
    expect(coordinator.getSnapshot().services[0]?.status).toBe("disabled");
  });
});
