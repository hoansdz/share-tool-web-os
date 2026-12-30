import { describe, expect, it } from "vitest";
import { createOsApi, dbQuery } from "../../api/os-api";
import { NOOP_WIDGET_HANDLE, WidgetHandlePool } from "../../api/widget-handles";
import { parseManifest, type ToolManifest } from "../../contracts/manifest";
import type { WorkerToShell } from "../../contracts/messages";
import { WorkerHostAPI } from "./WorkerHostAPI";

function makeManifest(overrides: Record<string, unknown> = {}): ToolManifest {
  return parseManifest({
    id: "note",
    name: "Note",
    version: "1.0.0",
    author: { name: "Demo" },
    engine: "quickjs",
    entry: "main.js",
    permissions: { ui: true, notifications: true },
    limits: { maxMemoryBytes: 1_048_576, maxOpcodeCount: 10_000, timeoutMs: 1000 },
    ui: { width: 800, height: 600, minWidth: 240, minHeight: 200 },
    ...overrides,
  });
}

function createHost(
  options: {
    permissions?: Record<string, boolean>;
    manifest?: ToolManifest;
    userId?: string;
  } = {},
) {
  const messages: WorkerToShell[] = [];
  const host = new WorkerHostAPI({
    instanceId: "note-1",
    userId: options.userId ?? "alice",
    manifest: options.manifest ?? makeManifest(),
    permissions: options.permissions,
    post: (message) => void messages.push(message),
  });
  return { host, messages };
}

function toastsOf(messages: WorkerToShell[]) {
  return messages.filter(
    (message): message is Extract<WorkerToShell, { kind: "ui.toast" }> => message.kind === "ui.toast",
  );
}

describe("WorkerHostAPI shell helpers", () => {
  it("exposes user id and explicit permission bits, defaulting missing keys to false", () => {
    const { host } = createHost({ permissions: { "files.write": true, admin: false } });
    expect(host.auth.userId()).toBe("alice");
    expect(host.auth.can("files.write")).toBe(true);
    expect(host.auth.can("admin")).toBe(false);
    expect(host.auth.can("missing")).toBe(false);

    const defaults = createHost().host;
    expect(defaults.auth.userId()).toBe("alice");
    expect(defaults.auth.can("files.write")).toBe(false);
  });

  it("posts toast messages only with notifications permission, clamps durations and rate limits", async () => {
    const { host, messages } = createHost();
    await host.init();
    messages.length = 0;
    const api = createOsApi(host);

    api.ui.toast("Đã lưu", "warn", 2500);
    api.ui.toast("Mặc định", "info", 0);
    api.ui.toast("Quá ngắn", "info", 50);
    api.ui.toast("Quá dài", "error", 999_999);
    api.ui.toast("Đổi cấp", "other", -10);

    const toasts = toastsOf(messages);
    expect(toasts.map((item) => item.durationMs)).toEqual([2500, 0, 1000, 20000, 0]);
    expect(toasts[0]).toEqual({ kind: "ui.toast", level: "warn", message: "Đã lưu", durationMs: 2500 });
    expect(toasts[1]).toEqual({ kind: "ui.toast", level: "info", message: "Mặc định", durationMs: 0 });
    expect(toasts[3].level).toBe("error");
    expect(toasts[4].level).toBe("info");

    // 10 messages per 5 seconds, separate from the notify rate limiter.
    const { host: limited, messages: limitedMessages } = createHost();
    await limited.init();
    limitedMessages.length = 0;
    const limitedApi = createOsApi(limited);
    for (let index = 0; index < 12; index += 1) {
      limitedApi.ui.toast(`Thông báo ${index}`, "info", 1000);
    }
    expect(toastsOf(limitedMessages)).toHaveLength(10);
    limitedApi.notify("Vẫn gửi được", "info");
    expect(limitedMessages.some((message) => message.kind === "notify")).toBe(true);

    const { host: silent, messages: silentMessages } = createHost({
      manifest: makeManifest({ permissions: { ui: true, notifications: false } }),
    });
    await silent.init();
    silentMessages.length = 0;
    createOsApi(silent).ui.toast("Không được phép", "info", 1000);
    expect(toastsOf(silentMessages)).toHaveLength(0);
  });

  it("validates and posts app.open requests", async () => {
    const { host, messages } = createHost();
    await host.init();
    messages.length = 0;
    const api = createOsApi(host);

    api.app.open("note", "Documents/a.txt");
    api.app.open("note-editor");
    api.app.open("note", "x".repeat(600));
    const opens = messages.filter(
      (message): message is Extract<WorkerToShell, { kind: "app.open" }> => message.kind === "app.open",
    );
    expect(opens[0]).toEqual({ kind: "app.open", appId: "note", filePath: "Documents/a.txt" });
    expect(opens[1]).toEqual({ kind: "app.open", appId: "note-editor" });
    expect(opens[2].filePath).toHaveLength(512);

    expect(() => api.app.open("Bad Id")).toThrow("Mã ứng dụng không hợp lệ");
    expect(() => api.app.open("a")).toThrow("Mã ứng dụng không hợp lệ");
    expect(() => api.app.open("")).toThrow("Mã ứng dụng không hợp lệ");
  });

  it("backs os.db collections with per-app private data files", async () => {
    const { host, messages } = createHost();
    await host.init();
    messages.length = 0;
    const api = createOsApi(host);

    api.db.put("notes", "n1", { text: "A", group: "home" });
    api.db.put("notes", "n2", { text: "B", group: "work" });
    expect(api.db.get("notes", "n1")?.value).toEqual({ text: "A", group: "home" });
    expect(api.db.list("notes", { group: "work" }).map((record) => record.id)).toEqual(["n2"]);
    expect(api.db.count("notes")).toBe(2);
    expect(api.db.remove("notes", "n1")).toBe(true);
    expect(api.db.clear("notes")).toBe(1);
    expect(api.db.count("notes")).toBe(0);

    const full = Array.from({ length: 2_000 }, (_, index) => ({
      id: `r${index}`,
      value: index,
      createdAt: 1,
      updatedAt: 1,
    }));
    host.data.writeText("db/full.json", JSON.stringify(full));
    expect(() => api.db.put("full", "overflow", true)).toThrow(/đã đầy/);
    expect(api.db.count("full")).toBe(2_000);
  });

  it("validates renderSchema directly and emits ui.patch without JSON round-trips on updates", async () => {
    const messages: WorkerToShell[] = [];
    const host = new WorkerHostAPI({
      instanceId: "note-inc",
      userId: "alice",
      manifest: makeManifest(),
      incrementalUi: true,
      post: (message) => void messages.push(message),
    });
    await host.init();
    messages.length = 0;

    const makeTree = (label: string) => ({
      root: {
        type: "column",
        gap: 10,
        children: [
          { type: "text", variant: "h1", value: "Header" },
          { type: "text", variant: "body", value: label },
          { type: "button", id: "b1", label: "Save", tone: "primary" },
          { type: "button", id: "b2", label: "Cancel", tone: "ghost" },
          { type: "text", variant: "muted", value: "Footer text line 1" },
          { type: "text", variant: "muted", value: "Footer text line 2" },
        ],
      },
    });

    host.ui.renderSchema?.(makeTree("Before"));
    expect(messages[0]?.kind).toBe("ui.render");

    host.ui.renderSchema?.(makeTree("After"));
    expect(messages[1]?.kind).toBe("ui.patch");
  });

  it("skips widget allocations during pass 1 after skipAlloc is enabled and caches decoded app data text", async () => {
    const pool = new WidgetHandlePool();
    const first = pool.alloc({ type: "text", value: "hello" });
    expect(first).not.toBe(NOOP_WIDGET_HANDLE);
    pool.setSkipAlloc(true);
    const skipped = pool.alloc({ type: "text", value: "ignored" });
    expect(skipped).toBe(NOOP_WIDGET_HANDLE);
    expect(pool.resolveChildren([first])).toEqual([]);
    expect(pool.resolveModifier(first)).toBeUndefined();
    expect(pool.stats().nodeCount).toBe(1);
    expect(pool.stats().skippedAllocs).toBe(1);

    const { host } = createHost();
    await host.init();
    host.data.writeText("cache.txt", "Xin chào");
    expect(host.data.readText("cache.txt")).toBe("Xin chào");
    expect(host.data.readText("cache.txt")).toBe("Xin chào");
    host.data.writeText("cache.txt", "Đã cập nhật");
    expect(host.data.readText("cache.txt")).toBe("Đã cập nhật");
  });

  it("supports paginated dbQuery sorting and indexed id lookup", async () => {
    const { host } = createHost();
    await host.init();
    const api = createOsApi(host);

    for (let i = 1; i <= 5; i += 1) {
      api.db.put("items", `item-${i}`, { index: i, group: i % 2 === 0 ? "even" : "odd" });
    }

    const page1 = dbQuery<{ index: number; group: string }>(host, "items", {
      sortBy: "id",
      sortDir: "asc",
      offset: 0,
      limit: 2,
    });
    expect(page1.total).toBe(5);
    expect(page1.hasMore).toBe(true);
    expect(page1.items.map((r) => r.id)).toEqual(["item-1", "item-2"]);

    const oddPage = dbQuery<{ index: number; group: string }>(host, "items", {
      filter: { group: "odd" },
      sortBy: "id",
      sortDir: "desc",
      offset: 1,
      limit: 2,
    });
    expect(oddPage.total).toBe(3);
    expect(oddPage.hasMore).toBe(false);
    expect(oddPage.items.map((r) => r.id)).toEqual(["item-3", "item-1"]);

    expect(api.db.get("items", "item-4")?.value).toEqual({ index: 4, group: "even" });
  });

  it("denies window actions when permissions.ui is false", () => {
    const { host, messages } = createHost({
      manifest: makeManifest({ permissions: { ui: false, notifications: true } }),
    });
    expect(() => host.window.create!("sub", "Sub")).toThrow("ui permission denied");
    expect(() => host.window.show!("sub")).toThrow("ui permission denied");
    expect(() => host.window.hide!("sub")).toThrow("ui permission denied");
    expect(() => host.window.close!("sub")).toThrow("ui permission denied");
    expect(() => host.window.focus!("sub")).toThrow("ui permission denied");
    expect(() => host.window.setSize!("sub", 400, 300)).toThrow("ui permission denied");
    expect(() => host.window.minimize!("sub")).toThrow("ui permission denied");
    expect(() => host.window.maximize!("sub")).toThrow("ui permission denied");
    expect(() => host.window.restore!("sub")).toThrow("ui permission denied");
    expect(() => host.window.setAlwaysOnTop!("sub", true)).toThrow("ui permission denied");
    expect(messages).toHaveLength(0);
  });

  it("requires net permission and allowedOrigins for webhook schedules", () => {
    const noNet = createHost({
      manifest: makeManifest({ permissions: { ui: true, notifications: true } }),
    });
    expect(() =>
      noNet.host.schedule.set("h1", "Hook", Date.now() + 1000, 0, "msg", {
        actionType: "webhook",
        targetUrl: "https://hooks.example.com/a",
      }),
    ).toThrow(/PERMISSION_DENIED:/);
    expect(noNet.messages).toHaveLength(0);

    const withNet = createHost({
      manifest: makeManifest({
        permissions: {
          ui: true,
          notifications: true,
          net: { allowedOrigins: ["https://hooks.example.com"] },
        },
      }),
    });
    expect(() =>
      withNet.host.schedule.set("h2", "Bad Origin", Date.now() + 1000, 0, "msg", {
        actionType: "webhook",
        targetUrl: "https://evil.example.com/steal",
      }),
    ).toThrow(/PERMISSION_DENIED:/);
    expect(() =>
      withNet.host.schedule.set("h3", "Bad URL", Date.now() + 1000, 0, "msg", {
        actionType: "webhook",
        targetUrl: "not-a-url",
      }),
    ).toThrow(/PERMISSION_DENIED:/);
    expect(withNet.messages).toHaveLength(0);

    withNet.host.schedule.set("h4", "Allowed", Date.now() + 1000, 0, "msg", {
      actionType: "webhook",
      targetUrl: "https://hooks.example.com/ok",
    });
    expect(withNet.messages.some((m) => m.kind === "schedule.set" && m.id === "h4")).toBe(true);
  });

  it("initializes, emits, clears and syncs shared clipboard text", () => {
    const messages: WorkerToShell[] = [];
    const host = new WorkerHostAPI({
      instanceId: "clip-1",
      userId: "alice",
      manifest: makeManifest(),
      clipboardText: "Khởi tạo",
      post: (message) => void messages.push(message),
    });

    expect(host.clipboard.get()).toBe("Khởi tạo");
    expect(host.clipboard.hasText!()).toBe(true);

    host.clipboard.set("Đã chép");
    expect(host.clipboard.get()).toBe("Đã chép");
    expect(messages).toContainEqual({ kind: "clipboard.set", text: "Đã chép" });

    host.clipboard.clear!();
    expect(host.clipboard.get()).toBe("");
    expect(host.clipboard.hasText!()).toBe(false);
    expect(messages).toContainEqual({ kind: "clipboard.set", text: "" });

    host.setClipboardText("Từ app khác");
    expect(host.clipboard.get()).toBe("Từ app khác");
  });
});
