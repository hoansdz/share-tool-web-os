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
});
