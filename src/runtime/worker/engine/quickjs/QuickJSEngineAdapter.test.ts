import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { HostAPI } from "../../../contracts/host-api";
import { parseManifest } from "../../../contracts/manifest";
import { validateUiJson, type ToolEvent } from "../../../contracts/ui";
import { QuickJSEngineAdapter } from "./QuickJSEngineAdapter";

function createHost() {
  let schemaJson = "";
  const logs: string[] = [];
  const state = new Map<string, string>();
  const files = new Map<string, string>();
  const open = new Map<number, string>();
  let nextFd = 1;

  let clipboardText = "";
  const host: HostAPI = {
    notify: () => undefined,
    log: (message: string) => {
      logs.push(message);
    },
    app: { launchFile: () => "" },
    ui: {
      render: (json: string) => {
        schemaJson = json;
      },
      hasEvent: () => 0,
      eventType: () => "",
      eventNode: () => "",
      eventValue: () => "",
    },
    state: {
      get: (key: string) => state.get(key) ?? "",
      set: (key: string, value: string) => state.set(key, value),
      remove: (key: string) => state.delete(key),
      clear: () => state.clear(),
    },
    data: {
      exists: () => 0,
      list: () => "[]",
      remove: () => 0,
      readText: () => "",
      writeText: () => undefined,
      mkdir: () => 0,
      stat: () => "",
    },
    fs: {
      open: (path: string) => {
        const fd = nextFd++;
        open.set(fd, path);
        return fd;
      },
      read: (fd: number) => files.get(open.get(fd) ?? "") ?? "",
      write: (fd: number, data: string) => {
        const path = open.get(fd);
        if (!path) throw new Error(`bad fd ${fd}`);
        files.set(path, data);
      },
      flush: () => undefined,
      close: (fd: number) => open.delete(fd),
      exists: (path: string) => (files.has(path) ? 1 : 0),
      list: () => "[]",
      remove: (path: string) => (files.delete(path) ? 1 : 0),
      readText: (path: string) => {
        const value = files.get(path);
        if (value === undefined) throw new Error(`no such file: ${path}`);
        return value;
      },
      writeText: (path: string, data: string) => files.set(path, data),
      mkdir: () => 1,
      stat: (path: string) => (files.has(path) ? JSON.stringify({ path, kind: "file" }) : ""),
    },
    clipboard: {
      get: () => clipboardText,
      set: (value: string) => {
        clipboardText = value;
      },
    },
    env: { profileJson: () => '{"platform":"WebOS"}' },
    net: { fetchJson: () => '{"ok":true,"status":200}' },
    json: { escape: (value: string) => JSON.stringify(value).slice(1, -1) },
  };

  return {
    host,
    schema: () => schemaJson,
    files,
    logs,
    setEvent: (evt: ToolEvent | null) => {
      if (!evt) {
        host.ui.hasEvent = () => 0;
        host.ui.eventType = () => "";
        host.ui.eventNode = () => "";
        host.ui.eventValue = () => "";
        return;
      }
      host.ui.hasEvent = () => 1;
      host.ui.eventType = () => evt.type;
      host.ui.eventNode = () => evt.nodeId;
      host.ui.eventValue = () => evt.value ?? "";
    },
  };
}

function loadManifest(id: string) {
  const raw = readFileSync(resolve(process.cwd(), `public/apps/${id}/manifest.json`), "utf8");
  return parseManifest(JSON.parse(raw), id);
}

describe("QuickJSEngineAdapter", () => {
  it("runs the QuickJS Lab app and produces a valid UI schema", async () => {
    const harness = createHost();
    const manifest = loadManifest("quickjs-lab");
    const source = readFileSync(resolve(process.cwd(), "public/apps/quickjs-lab/main.js"), "utf8");
    const engine = new QuickJSEngineAdapter({
      instanceId: "test",
      manifest,
      source,
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const init = await engine.init();
      expect(init.ok).toBe(true);
      const result = await engine.run();
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);

      const validated = validateUiJson(harness.schema());
      if (!validated.ok) throw new Error(`schema invalid: ${validated.error}`);
      expect(validated.schema.root.type).toBe("column");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("reports a syntax error as a compile failure", async () => {
    const harness = createHost();
    const manifest = loadManifest("quickjs-lab");
    const engine = new QuickJSEngineAdapter({
      instanceId: "test",
      manifest,
      source: "const = ;",
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const result = await engine.run();
      expect(result.ok).toBe(false);
      expect(result.error?.kind).toBe("compile");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("applies declared defaults when JS omits trailing arguments", async () => {
    const harness = createHost();
    const manifest = loadManifest("quickjs-lab");
    const source = `
      Render(Column([
        Text("Xin chào"),
        Button("Chạy"),
        Badge("Mới"),
        TextArea({ label: "Nội dung", value: "abc" })
      ]));
    `;
    const engine = new QuickJSEngineAdapter({
      instanceId: "test",
      manifest,
      source,
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const result = await engine.run();
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);

      const validated = validateUiJson(harness.schema());
      if (!validated.ok) throw new Error(`schema invalid: ${validated.error}`);
      if (validated.schema.root.type !== "column") throw new Error("expected column root");
      const children = validated.schema.root.children;

      const button = children.find((node) => node.type === "button");
      expect(button?.type === "button" ? button.tone : undefined).toBe("primary");
      const badge = children.find((node) => node.type === "badge");
      expect(badge?.type === "badge" ? badge.tone : undefined).toBe("info");
      const textarea = children.find((node) => node.type === "textarea");
      expect(textarea?.type === "textarea" ? textarea.rows : undefined).toBe(8);
      expect(textarea?.type === "textarea" ? textarea.placeholder : undefined).toBe("");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("does not expose browser globals or host modules to app code", async () => {
    const harness = createHost();
    const manifest = loadManifest("quickjs-lab");
    const source = `
      os_fs_write_text("probe.txt", [
        "fetch=" + typeof fetch,
        "document=" + typeof document,
        "window=" + typeof window,
        "localStorage=" + typeof localStorage,
        "XMLHttpRequest=" + typeof XMLHttpRequest,
        "WebSocket=" + typeof WebSocket,
        "std=" + typeof std,
        "require=" + typeof require,
        "process=" + typeof process
      ].join("\\n"));
      Render(Column([Text("sandbox")]));
    `;
    const engine = new QuickJSEngineAdapter({
      instanceId: "test",
      manifest,
      source,
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const result = await engine.run();
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      const probe = harness.files.get("probe.txt") ?? "";
      expect(probe.split("\n")).toEqual([
        "fetch=undefined",
        "document=undefined",
        "window=undefined",
        "localStorage=undefined",
        "XMLHttpRequest=undefined",
        "WebSocket=undefined",
        "std=undefined",
        "require=undefined",
        "process=undefined",
      ]);
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("stops an infinite loop at the manifest deadline", async () => {
    const harness = createHost();
    const manifest = loadManifest("quickjs-lab");
    const engine = new QuickJSEngineAdapter({
      instanceId: "test",
      manifest: { ...manifest, limits: { ...manifest.limits, timeoutMs: 100 } },
      source: "while (true) {}",
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const result = await engine.run();
      expect(result.ok).toBe(false);
      expect(result.error?.kind).toBe("limit");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("keeps persistent Application context and single-pass callbacks across clicks", async () => {
    const harness = createHost();
    const manifest = loadManifest("quickjs-lab");
    let bootCount = 0;
    const origLog = harness.host.log;
    harness.host.log = (msg: string) => {
      if (msg === "BOOT_ONCE") bootCount += 1;
      origLog(msg);
    };

    const source = `
      console.log("BOOT_ONCE");
      class CounterApp extends Application {
        onCreate() {
          this.inMemoryCount = 0;
        }
        onBuild() {
          return Column([
            Title("Count:" + this.inMemoryCount),
            Button("Inc", () => {
              this.inMemoryCount += 1;
            }),
          ]);
        }
      }
    `;
    const engine = new QuickJSEngineAdapter({
      instanceId: "test-persistent",
      manifest,
      source,
      host: harness.host,
      setEvent: (evt) => harness.setEvent(evt),
    });

    try {
      const r1 = await engine.run();
      expect(r1.ok).toBe(true);
      expect(harness.schema()).toContain("Count:0");
      expect(bootCount).toBe(1);

      const r2 = await engine.dispatchEvent({ type: "click", nodeId: "__w_0", seq: 1 });
      expect(r2.ok).toBe(true);
      expect(harness.schema()).toContain("Count:1");
      expect(bootCount).toBe(1);

      const r3 = await engine.dispatchEvent({ type: "click", nodeId: "__w_0", seq: 2 });
      expect(r3.ok).toBe(true);
      expect(harness.schema()).toContain("Count:2");
      expect(bootCount).toBe(1);
    } finally {
      engine.destroy();
    }
  }, 30_000);
});

it("persists rememberSaveable assignments across QuickJS restarts", async () => {
  const harness = createHost();
  for (const expected of ["1", "2"]) {
    const engine = new QuickJSEngineAdapter({
      instanceId: "saved", manifest: loadManifest("quickjs-lab"), host: harness.host,
      setEvent: () => undefined,
      source: `const count = rememberSaveable("count", 0);
        count.value += 1;
        Render(Text(String(count.value)));`,
    });
    try {
      expect((await engine.init()).ok).toBe(true);
      expect((await engine.run()).error).toBeUndefined();
      const result = validateUiJson(harness.schema());
      expect(result.ok && result.schema.root).toMatchObject({ value: expected });
    } finally {
      engine.destroy();
    }
  }
}, 30000);
