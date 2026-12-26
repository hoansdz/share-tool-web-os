import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import { parseProjectBundle } from "@/apps/native/studio/studio-project-bundle";
import { buildProjectSchedules } from "@/runtime/autolang/scheduler";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { HostAPI } from "@/runtime/contracts/host-api";
import { validateUiJson, validateUiSchema } from "@/runtime/contracts/ui";
import { applyUIPatch, diffUISchema } from "@/runtime/contracts/ui-patch";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { AsyncRequests } from "@/runtime/worker/host/async-requests";

function loadUptimeMonitorFiles(): Record<string, string> {
  const root = resolve(process.cwd(), "public/apps/uptime-monitor");
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (name.endsWith(".atl") || name.endsWith(".json")) {
        files[relative(root, full).replace(/\\/g, "/")] = readFileSync(full, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

describe("Uptime Monitor Autolang App", () => {
  it("has a valid WebOS manifest with cloud & UI permissions", () => {
    const files = loadUptimeMonitorFiles();
    const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
    expect(manifest.id).toBe("uptime-monitor");
    expect(manifest.engine).toBe("autolang");
    expect(manifest.permissions.cloud?.read).toBe(true);
    expect(manifest.permissions.cloud?.write).toBe(true);
    expect(manifest.supportsMobile).toBe(true);
  });

  it("discovers and compiles schedule entries and boundaries cleanly", async () => {
    const files = loadUptimeMonitorFiles();
    const build = await buildProjectSchedules(files);
    expect(build.discovery.schedules.map((s) => s.name).sort()).toEqual([
      "checkMonitor",
      "cleanupHistory",
    ]);
    if (!build.ok) {
      console.error("Schedule diagnostics:", JSON.stringify(build.diagnostics, null, 2));
    }
    expect(build.ok).toBe(true);
  });

  it("ships a valid App Studio project bundle with POSIX relative paths", () => {
    const bundlePath = resolve(process.cwd(), "public/apps/uptime-monitor/uptime-monitor.webos-project.json");
    const parsed = parseProjectBundle(readFileSync(bundlePath, "utf8"));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.bundle.manifest.author.id).toBe("a41439fe-3096-402b-873b-6c577daf454c");
      for (const relPath of Object.keys(parsed.bundle.files)) {
        expect(relPath).not.toContain("\\");
      }
    }
  });

  it("compiles client entry, shared modules, and schedule targets with zero errors and warnings", async () => {
    const files = loadUptimeMonitorFiles();
    const diagnostics = await checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files });
    if (diagnostics.length > 0) {
      console.error("Compile diagnostics:", JSON.stringify(diagnostics, null, 2));
    }
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(diagnostics.filter((d) => d.severity === "warn")).toEqual([]);
  }, 30000);

  it("compiles and executes through the real runtime AutolangEngineAdapter and renders valid UI", async () => {
    const files = loadUptimeMonitorFiles();
    const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
    const source = files[manifest.entry];
    const modules: Record<string, string> = {};
    for (const [k, v] of Object.entries(files)) {
      if (k === "manifest.json" || k === manifest.entry) continue;
      modules[k] = v;
    }

    let renderedSchema = "";
    let currentEvent: { type: string; nodeId: string; value: string } | null = null;
    const state = new Map<string, string>();
    const data = new Map<string, string>();
    const host: HostAPI = {
      notify: () => undefined,
      log: () => undefined,
      app: { launchFile: () => "" },
      clipboard: { get: () => "", set: () => undefined, clear: () => undefined, hasText: () => false },
      ui: {
        render: (json: string) => { renderedSchema = json; },
        hasEvent: () => (currentEvent ? 1 : 0),
        eventType: () => currentEvent?.type ?? "",
        eventNode: () => currentEvent?.nodeId ?? "",
        eventValue: () => currentEvent?.value ?? "",
      },
      state: {
        has: (key) => state.has(key),
        keys: () => [...state.keys()],
        get: (k: string) => state.get(k) ?? "",
        set: (k: string, v: string) => { state.set(k, v); },
        remove: (k: string) => { state.delete(k); },
        clear: () => { state.clear(); },
      },
      data: {
        exists: (p: string) => (data.has(p) ? 1 : 0),
        readText: (p: string) => data.get(p) ?? "",
        writeText: (p: string, d: string) => { data.set(p, d); },
        remove: (p: string) => (data.delete(p) ? 1 : 0),
        mkdir: () => 1,
        list: () => "[]",
        stat: () => "",
        usage: () => 0,
        clear: () => { data.clear(); },
      },
      fs: {
        open: () => -1, read: () => "", write: () => 0, flush: () => 0, close: () => undefined,
        exists: () => 0, readText: () => "", writeText: () => undefined, remove: () => 0,
        mkdir: () => 0, list: () => "[]", stat: () => "",
      },
      net: { fetchJson: () => '{"status":403,"body":""}' },
      env: { profileJson: () => "{}" },
      json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
      scheduler: {
        invoke: () => "stub-id",
        execute: (_s, _op, name) => name || "none1",
        list: () => "[]",
        get: () => "",
        cancel: () => true,
        restart: () => true,
        delete: () => true,
        enable: () => true,
        disable: () => true,
        getLogs: () => "[]",
        getHistory: () => "[]",
        getOutput: () => "",
      },
      async: new AsyncRequests(() => undefined),
    };

    const adapter = new AutolangEngineAdapter({
      instanceId: "uptime-monitor-test",
      manifest,
      source,
      modules,
      host,
      setEvent: (ev) => {
        if (ev) {
          currentEvent = { type: ev.type, nodeId: ev.nodeId ?? "", value: ev.value ?? "" };
        } else {
          currentEvent = null;
        }
      },
    });
    try {
      const compiled = await adapter.init();
      if (!compiled.ok) {
        console.error("Runtime compile failed:", compiled.error);
      }
      expect(compiled.ok).toBe(true);

      const run = await adapter.run();
      if (!run.ok) {
        console.error("Runtime execution failed:", run.error);
      }
      expect(run.ok).toBe(true);
      expect(renderedSchema).not.toBe("");
      const validated = validateUiJson(renderedSchema);
      expect(validated.ok).toBe(true);
      let prevSchema = validated.ok ? validated.schema : null;

      // Exercise the editor through the same UI patches used by the shell.
      const findNode = (node: unknown, pred: (n: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
        if (!node || typeof node !== "object") return null;
        const rec = node as Record<string, unknown>;
        if (pred(rec)) return rec;
        for (const key of ["root", "body", "topBar", "bottomBar", "children", "footer"]) {
          const val = rec[key];
          if (Array.isArray(val)) {
            for (const item of val) {
              const hit = findNode(item, pred);
              if (hit) return hit;
            }
          } else if (val && typeof val === "object") {
            const hit = findNode(val, pred);
            if (hit) return hit;
          }
        }
        return null;
      };

      const checkPatch = (label: string) => {
        const nextVal = validateUiJson(renderedSchema);
        expect(nextVal.ok).toBe(true);
        if (prevSchema && nextVal.ok) {
          const patch = diffUISchema(prevSchema, nextVal.schema, { fullSizeBytes: renderedSchema.length });
          if (patch) {
            const applied = applyUIPatch(prevSchema, patch);
            const revalidated = validateUiSchema(applied);
            expect(revalidated.ok).toBe(true);
            prevSchema = revalidated.ok ? revalidated.schema : nextVal.schema;
            console.log(`[${label}] patch ops:`, JSON.stringify(patch.ops));
            return;
          }
          prevSchema = nextVal.schema;
          console.log(`[${label}] full replace`);
        }
      };

      const initial = JSON.parse(renderedSchema);
      const addBtn = findNode(initial, (n) => n.type === "button" && n.label === "Thêm Monitor");
      expect(addBtn).not.toBeNull();
      const afterOpen = await adapter.dispatchEvent({ seq: 1, type: "click", nodeId: String(addBtn!.id), value: "" });
      expect(afterOpen.ok).toBe(true);
      checkPatch("open");

      const modalAfterOpen = findNode(prevSchema, (n) => n.type === "modal");
      expect(modalAfterOpen?.open).toBe(true);
      expect(state.get("ui.editorOpen")).toBe("1");

      for (const value of ["A", "API"]) {
        const input = findNode(prevSchema, (n) => n.id === "form.name");
        expect(input).toBeTruthy();
        const result = await adapter.dispatchEvent({ seq: 2, type: "change", nodeId: String(input!.id), value });
        expect(result.ok).toBe(true);
        checkPatch("name");
        expect(findNode(prevSchema, (n) => n.type === "modal")?.open).toBe(true);
        expect(findNode(prevSchema, (n) => n.id === "form.name")?.value).toBe(value);
      }

      for (let click = 1; click <= 3; click += 1) {
        const cb = findNode(prevSchema, (n) => n.type === "checkbox" && n.label === "Bật giám sát");
        const modal = findNode(prevSchema, (n) => n.type === "modal");
        expect(modal?.open).toBe(true);
        expect(cb).not.toBeNull();
        const nextVal = cb!.checked ? "0" : "1";
        const res = await adapter.dispatchEvent({ seq: 2 + click, type: "change", nodeId: String(cb!.id), value: nextVal });
        expect(res.ok).toBe(true);
        checkPatch(`click-${click}`);
        const modalAfter = findNode(prevSchema, (n) => n.type === "modal");
        expect(modalAfter?.open).toBe(true);
      }
    } finally {
      await (host.async as AsyncRequests).shutdown();
      adapter.destroy();
    }
  }, 30000);

  it("reads stored data from older versions and keeps a copy of a file it cannot read", async () => {
    const files = loadUptimeMonitorFiles();
    const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
    const monitor = {
      id: "m1", name: "API cũ", url: "https://example.com", method: "GET", intervalSeconds: 60, timeoutSeconds: 10,
      retryCount: 1, expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: 1000, enabled: true,
      notifyDown: true, notifyRecovery: true, taskName: "t1", lastStatus: "UP", lastHttpStatus: 200, lastDurationMs: 5,
      lastCheckedAt: 1, lastError: "", consecutiveFailures: 0, createdAt: 1, updatedAt: 1,
    };
    const store = files["lib/store.atl"];
    const fileOf = (name: string) => new RegExp(`val ${name}[^=]*= "([^"]+)"`).exec(store)![1];
    const monitorsFile = fileOf("MONITORS_FILE");
    const incidentsFile = fileOf("INCIDENTS_FILE");
    const probe = `@import("lib/store")
fun main() {
    val items = loadMonitors()
    for (m in items) { OsData.writeText("out." + m.id, m.name + "|" + (m.syncStatus ?? "null")) }
    saveMonitors(items)
    OsData.writeText("incidents", loadIncidents().size().toString())
}
main()
`;
    const data = new Map<string, string>([
      [monitorsFile, JSON.stringify([monitor, { ...monitor, id: "m2", lastStatus: "PENDING_DELETE" }, { ...monitor, id: "m3", syncStatus: "SYNC_FAILED" }])],
      [incidentsFile, "[{hỏng"],
    ]);
    const host = {
      notify: () => undefined, log: () => undefined,
      data: {
        exists: (p: string) => (data.has(p) ? 1 : 0), readText: (p: string) => data.get(p) ?? "",
        writeText: (p: string, d: string) => void data.set(p, d), remove: (p: string) => (data.delete(p) ? 1 : 0),
        mkdir: () => 1, list: () => "[]", stat: () => "", usage: () => 0, clear: () => data.clear(),
      },
      json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
    } as unknown as HostAPI;
    const modules = Object.fromEntries(Object.entries(files).filter(([k]) => k !== "manifest.json" && k !== manifest.entry));
    const adapter = new AutolangEngineAdapter({
      instanceId: "uptime-store", manifest, source: probe, modules, host, setEvent: () => undefined,
    });
    try {
      expect((await adapter.init()).error).toBeUndefined();
      expect((await adapter.run()).error).toBeUndefined();
      expect(data.get("out.m1")).toBe("API cũ|SYNCED");
      expect(data.get("out.m2")).toBe("API cũ|PENDING_DELETE");
      expect(data.get("out.m3")).toBe("API cũ|SYNC_FAILED");
      expect(JSON.parse(data.get(monitorsFile)!)[0]).toEqual({ ...monitor, syncStatus: "SYNCED" });
      expect(data.get("incidents")).toBe("0");
      expect(data.get(`${incidentsFile}.unreadable`)).toBe("[{hỏng");
    } finally {
      adapter.destroy();
    }
  }, 30000);

  describe("non-blocking async Scheduler flows", () => {
    const findNode = (node: unknown, pred: (n: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      const rec = node as Record<string, unknown>;
      if (pred(rec)) return rec;
      for (const key of ["root", "body", "topBar", "bottomBar", "children", "footer", "navigation"]) {
        const val = rec[key];
        if (Array.isArray(val)) {
          for (const item of val) {
            const hit = findNode(item, pred);
            if (hit) return hit;
          }
        } else if (val && typeof val === "object") {
          const hit = findNode(val, pred);
          if (hit) return hit;
        }
      }
      return null;
    };

    async function createHarness(options: {
      initialMonitors?: Array<Record<string, unknown>>;
      listImpl?: () => string;
      getOutputImpl?: (script: string, taskName: string) => string;
      executeImpl?: (script: string, op: string, name: string) => string;
      deleteImpl?: (script: string, taskName: string) => boolean;
      cloudFiles?: Record<string, string>;
      initialHistory?: Array<Record<string, unknown>>;
      initialIncidents?: Array<Record<string, unknown>>;
      holdList?: boolean;
      holdCheckOutput?: boolean;
    } = {}) {
      const files = loadUptimeMonitorFiles();
      const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
      const source = files[manifest.entry];
      const modules: Record<string, string> = {};
      for (const [k, v] of Object.entries(files)) {
        if (k === "manifest.json" || k === manifest.entry) continue;
        modules[k] = v;
      }

      let renderedSchema = "";
      let currentEvent: { type: string; nodeId: string; value: string } | null = null;
      const state = new Map<string, string>();
      const data = new Map<string, string>();
      if (options.initialMonitors) {
        data.set("monitors.json", JSON.stringify(options.initialMonitors));
      }

      if (options.initialHistory) data.set("history.json", JSON.stringify(options.initialHistory));
      if (options.initialIncidents) data.set("incidents.json", JSON.stringify(options.initialIncidents));

      const syncCalls: string[] = [];
      let releaseList: (() => void) | null = null;
      let releaseCheckOut: (() => void) | null = null;
      let chain: Promise<unknown> = Promise.resolve();
      const pendingDeliveries: Array<Promise<unknown>> = [];
      let seq = 0;

      const queueWork = <T,>(fn: () => Promise<T>): Promise<T> => {
        const next = chain.then(fn, fn);
        chain = next.catch(() => undefined);
        return next;
      };

      let adapterRef: AutolangEngineAdapter | null = null;

      const asyncRequests = new AsyncRequests((deliver) => {
        const p = queueWork(async () => {
          await deliver(async (id) => {
            currentEvent = { type: "asyncresult", nodeId: id, value: "" };
            if (adapterRef) {
              await adapterRef.dispatchEvent({ seq: ++seq, type: "asyncresult", nodeId: id, value: "" });
            }
          });
        });
        pendingDeliveries.push(p);
      });

      const host: HostAPI = {
        notify: () => undefined,
        log: () => undefined,
        app: { launchFile: () => "" },
        clipboard: { get: () => "", set: () => undefined, clear: () => undefined, hasText: () => false },
        ui: {
          render: (json: string) => { renderedSchema = json; },
          hasEvent: () => (currentEvent ? 1 : 0),
          eventType: () => currentEvent?.type ?? "",
          eventNode: () => currentEvent?.nodeId ?? "",
          eventValue: () => currentEvent?.value ?? "",
        },
        state: {
          has: (key) => state.has(key),
          keys: () => [...state.keys()],
          get: (k: string) => state.get(k) ?? "",
          set: (k: string, v: string) => { state.set(k, v); },
          remove: (k: string) => { state.delete(k); },
          clear: () => { state.clear(); },
        },
        data: {
          exists: (p: string) => (data.has(p) ? 1 : 0),
          readText: (p: string) => data.get(p) ?? "",
          writeText: (p: string, d: string) => { data.set(p, d); },
          remove: (p: string) => (data.delete(p) ? 1 : 0),
          mkdir: () => 1,
          list: () => "[]",
          stat: () => "",
          usage: () => 0,
          clear: () => { data.clear(); },
        },
        fs: {
          open: () => -1, read: () => "", write: () => 0, flush: () => 0, close: () => undefined,
          exists: () => 0, readText: () => "", writeText: () => undefined, remove: () => 0,
          mkdir: () => 0, list: () => "[]", stat: () => "",
        },
        net: { fetchJson: () => '{"status":403,"body":""}' },
        env: { profileJson: () => "{}" },
        json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
        scheduler: {
          invoke: () => { syncCalls.push("invoke"); return "stub-id"; },
          execute: (s, op, name) => {
            syncCalls.push(`execute:${s}:${op}:${name}`);
            return options.executeImpl ? options.executeImpl(s, op, name) : (name || "none1");
          },
          list: (s) => {
            syncCalls.push(`list:${s}`);
            if (options.holdList) {
              return new Promise<string>((resolve) => {
                releaseList = () => resolve(options.listImpl ? options.listImpl() : "[]");
              }) as unknown as string;
            }
            return options.listImpl ? options.listImpl() : "[]";
          },
          get: (s, name) => { syncCalls.push(`get:${s}:${name}`); return ""; },
          cancel: (s, name) => { syncCalls.push(`cancel:${s}:${name}`); return true; },
          restart: (s, name) => { syncCalls.push(`restart:${s}:${name}`); return true; },
          delete: (s, name) => {
            syncCalls.push(`delete:${s}:${name}`);
            return options.deleteImpl ? options.deleteImpl(s, name) : true;
          },
          enable: (s, name) => { syncCalls.push(`enable:${s}:${name}`); return true; },
          disable: (s, name) => { syncCalls.push(`disable:${s}:${name}`); return true; },
          getLogs: () => { syncCalls.push("getLogs"); return "[]"; },
          getHistory: () => { syncCalls.push("getHistory"); return "[]"; },
          getOutput: (s, name) => {
            syncCalls.push(`getOutput:${s}:${name}`);
            if (options.holdCheckOutput && name.startsWith("uptime-")) {
              return new Promise<string>((resolve) => {
                releaseCheckOut = () => resolve(options.getOutputImpl ? options.getOutputImpl(s, name) : "");
              }) as unknown as string;
            }
            return options.getOutputImpl ? options.getOutputImpl(s, name) : "";
          },
        },
        cloud: {
          readText: (path: string) => {
            const text = options.cloudFiles?.[path];
            if (text === undefined) throw new Error("FILE_NOT_FOUND: " + path);
            return text;
          },
        } as unknown as HostAPI["cloud"],
        async: asyncRequests,
      };

      const adapter = new AutolangEngineAdapter({
        instanceId: "uptime-async-test",
        manifest,
        source,
        modules,
        host,
        setEvent: (ev) => {
          currentEvent = ev ? { type: ev.type, nodeId: ev.nodeId ?? "", value: ev.value ?? "" } : null;
        },
      });
      adapterRef = adapter;

      const init = await adapter.init();
      expect(init.ok).toBe(true);

      const drain = async (rounds = 6) => {
        for (let i = 0; i < rounds; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          await chain;
          await Promise.allSettled([...pendingDeliveries]);
        }
      };

      return {
        adapter,
        state,
        data,
        syncCalls,
        schema: () => (renderedSchema ? JSON.parse(renderedSchema) : null),
        rawSchema: () => renderedSchema,
        run: () => queueWork(() => adapter.run()),
        click: (nodeId: string, value = "") =>
          queueWork(() => adapter.dispatchEvent({ seq: ++seq, type: "click", nodeId, value })),
        selectNav: (tabId: string) => {
          const parsed = renderedSchema ? JSON.parse(renderedSchema) : null;
          const nav = findNode(parsed, (n) => n.type === "adaptivescaffold");
          return queueWork(() => adapter.dispatchEvent({ seq: ++seq, type: "click", nodeId: String(nav?.id ?? ""), value: tabId }));
        },
        drain,
        releaseList: () => releaseList?.(),
        releaseCheckOut: () => releaseCheckOut?.(),
        asyncRequests,
        destroy: async () => {
          await asyncRequests.shutdown();
          adapter.destroy();
        },
      };
    }

    it("does not call scheduler synchronously on constructor or tab click, and switches tab before listAsync answers", async () => {
      const h = await createHarness({ holdList: true });
      try {
        const res = await h.run();
        expect(res.ok).toBe(true);
        // Right after run(), listAsync has only been queued; no synchronous scheduler call occurred.
        expect(h.syncCalls).toEqual([]);
        expect(h.rawSchema()).toContain("Đang kết nối Scheduler");

        // Switch to Settings tab while sched:list is still pending.
        const tabRes = await h.selectNav("settings");
        expect(tabRes.ok).toBe(true);
        expect(h.rawSchema()).toContain("Cài đặt giám sát");
        // Wait until AsyncRequests invokes host.scheduler.list in a macrotask.
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(h.syncCalls).toEqual(["list:checkMonitor"]);

        h.releaseList();
        await h.drain();
        expect(h.rawSchema()).toContain("Scheduler đã kết nối");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("applies monitor outputs returned after async refresh", async () => {
      const monitor = {
        id: "m1",
        name: "API Prod",
        url: "https://example.com/health",
        method: "GET",
        intervalSeconds: 60,
        timeoutSeconds: 10,
        retryCount: 1,
        expectedStatusMin: 200,
        expectedStatusMax: 299,
        slowThresholdMs: 1000,
        enabled: true,
        notifyDown: true,
        notifyRecovery: true,
        taskName: "uptime-m1",
        lastStatus: "PENDING",
        lastHttpStatus: 0,
        lastDurationMs: 0,
        lastCheckedAt: 0,
        lastError: "",
        consecutiveFailures: 0,
        createdAt: 1,
        updatedAt: 1,
        syncStatus: "SYNCED",
      };
      const outPayload = JSON.stringify({
        monitorId: "m1",
        status: "UP",
        statusCode: 200,
        durationMs: 123,
        checkedAt: "2026-12-24T04:00:00Z",
        attempts: 1,
        errorType: "",
        error: "",
        runId: "run-1",
        checkedAtMs: Date.now(),
      });
      const h = await createHarness({
        initialMonitors: [monitor],
        listImpl: () => JSON.stringify([{ taskName: "uptime-m1" }]),
        getOutputImpl: () => outPayload,
      });
      try {
        await h.run();
        await h.drain();
        const savedMonitors = JSON.parse(h.data.get("monitors.json") ?? "[]");
        expect(savedMonitors).toHaveLength(1);
        expect(savedMonitors[0].lastStatus).toBe("UP");
        expect(savedMonitors[0].lastHttpStatus).toBe(200);
        expect(savedMonitors[0].lastDurationMs).toBe(123);
        const savedHistory = JSON.parse(h.data.get("history.json") ?? "[]");
        expect(savedHistory).toHaveLength(1);
        expect(savedHistory[0].runId).toBe("run-1");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("fills in checks and incidents the Scheduler recorded while the app was closed", async () => {
      const now = Date.now();
      const step = 600_000;
      const monitor = {
        id: "m1", name: "API", url: "https://example.com", method: "GET", intervalSeconds: 600, timeoutSeconds: 10,
        retryCount: 1, expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: 1000, enabled: true,
        notifyDown: true, notifyRecovery: true, taskName: "uptime-m1", lastStatus: "UP", lastHttpStatus: 200,
        lastDurationMs: 5, lastCheckedAt: 1, lastError: "", consecutiveFailures: 0, createdAt: 1, updatedAt: 1,
        syncStatus: "SYNCED",
      };
      const check = (monitorId: string, runId: string, timestamp: number, i = 0) => ({
        monitorId, runId, timestamp, status: "UP", httpStatus: 200, durationMs: 50 + ((i * 37) % 400),
        attempts: 1, errorType: "", errorMessage: "",
      });
      const server = Array.from({ length: 500 }, (_, i) => check("m1", `run-${i}`, now - (499 - i) * step, i));
      const incident = {
        id: "inc-server", monitorId: "m1", monitorName: "API", startedAt: now - 5 * step, resolvedAt: now - 4 * step,
        failureCount: 2, reason: "TIMEOUT", status: "RESOLVED",
      };
      const older = Array.from({ length: 1498 }, (_, i) => check("m1", `old-${i}`, now - (3000 - i) * step, i));
      const h = await createHarness({
        initialMonitors: [monitor],
        initialHistory: [...older, server[100], check("other", "x-1", now - 50 * step - 1), server[499]],
        initialIncidents: [{ ...incident, id: "inc-local", resolvedAt: 0, status: "OPEN" }],
        listImpl: () => JSON.stringify([{ taskName: "uptime-m1" }]),
        getOutputImpl: () => JSON.stringify({
          monitorId: "m1", status: "UP", statusCode: 200, durationMs: 50, checkedAt: "x", attempts: 1,
          errorType: "", error: "", runId: "run-499", checkedAtMs: now,
        }),
        cloudFiles: {
          "uptime/checks/m1.json": JSON.stringify(server),
          "uptime/incidents.json": JSON.stringify([incident, { ...incident, id: "gone", monitorId: "deleted" }]),
        },
      });
      try {
        await h.run();
        await h.drain(12);
        const history = JSON.parse(h.data.get("history.json") ?? "[]") as Array<{ runId: string; timestamp: number }>;
        expect(history).toHaveLength(1999);
        expect(new Set(history.map((row) => row.runId)).size).toBe(1999);
        expect(history.map((row) => row.timestamp)).toEqual(history.map((row) => row.timestamp).sort((a, b) => a - b));
        expect(JSON.parse(h.data.get("incidents.json") ?? "[]")).toEqual([incident]);

        expect((await h.selectNav("history")).ok).toBe(true);
        // The detail page does the heaviest work: every statistic over a full local history.
        h.state.set("ui.activeTab", "monitors");
        h.state.set("ui.selectedMonitorId", "m1");
        const started = performance.now();
        const detail = await h.run();
        console.log("detail ms", Math.round(performance.now() - started));
        expect(detail.error).toBeUndefined();
        expect(h.rawSchema()).toContain("P95");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("does not resurrect a monitor deleted while a check is pending", async () => {
      const monitor = {
        id: "m1",
        name: "API Delete",
        url: "https://example.com/health",
        method: "GET",
        intervalSeconds: 60,
        timeoutSeconds: 10,
        retryCount: 1,
        expectedStatusMin: 200,
        expectedStatusMax: 299,
        slowThresholdMs: 1000,
        enabled: true,
        notifyDown: true,
        notifyRecovery: true,
        taskName: "uptime-m1",
        lastStatus: "PENDING",
        lastHttpStatus: 0,
        lastDurationMs: 0,
        lastCheckedAt: 0,
        lastError: "",
        consecutiveFailures: 0,
        createdAt: 1,
        updatedAt: 1,
        syncStatus: "SYNCED",
      };
      const outPayload = JSON.stringify({
        monitorId: "m1",
        status: "UP",
        statusCode: 200,
        durationMs: 88,
        checkedAt: "2026-12-24T04:01:00Z",
        attempts: 1,
        errorType: "",
        error: "",
        runId: "run-del",
        checkedAtMs: Date.now(),
      });
      const h = await createHarness({
        initialMonitors: [monitor],
        listImpl: () => JSON.stringify([{ taskName: "uptime-m1" }]),
        getOutputImpl: () => outPayload,
        holdCheckOutput: true,
      });
      try {
        await h.run();
        await h.drain(2);
        const deleteBtn = findNode(h.schema(), (n) => n.type === "button" && n.label === "Xóa");
        expect(deleteBtn).not.toBeNull();
        await h.click(String(deleteBtn!.id));
        await h.drain(3);
        expect(JSON.parse(h.data.get("monitors.json") ?? "[]")).toHaveLength(0);

        // Now let the late check output arrive.
        h.releaseCheckOut();
        await h.drain(3);
        expect(JSON.parse(h.data.get("monitors.json") ?? "[]")).toHaveLength(0);
        expect(JSON.parse(h.data.get("history.json") ?? "[]")).toHaveLength(0);
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("shows not connected when listAsync fails", async () => {
      const h = await createHarness({
        listImpl: () => { throw new Error("NETWORK_ERROR: offline"); },
      });
      try {
        await h.run();
        await h.drain();
        expect(h.rawSchema()).toContain("Scheduler chưa kết nối");
      } finally {
        await h.destroy();
      }
    }, 30000);
  });
});
