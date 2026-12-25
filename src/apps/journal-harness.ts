import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { expect, vi } from "vitest";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { HostAPI } from "@/runtime/contracts/host-api";
import { validateUiJson, type UINode, type UISchema } from "@/runtime/contracts/ui";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { AsyncRequests } from "@/runtime/worker/host/async-requests";

export const APP_DIR = resolve(process.cwd(), "public/apps/journal");

export function loadJournalPackage() {
  const rawManifest = JSON.parse(readFileSync(resolve(APP_DIR, "manifest.json"), "utf8"));
  const manifest = parseManifest(rawManifest);
  const source = readFileSync(resolve(APP_DIR, manifest.entry), "utf8");
  const modules: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (name.endsWith(".atl") || name.endsWith(".json")) {
        if (name.endsWith(".webos-project.json")) continue;
        const rel = relative(APP_DIR, full).replace(/\\/g, "/");
        if (rel === "manifest.json" || rel === manifest.entry) continue;
        modules[rel] = readFileSync(full, "utf8");
      }
    }
  };
  walk(APP_DIR);
  return { manifest, source, modules };
}

export interface CloudRecord {
  content: string;
  updatedAt: string;
}

export interface HarnessOptions {
  deviceIso?: string;
  serverClockUtc?: string;
  initialCloud?: Record<string, string | CloudRecord>;
  initialSharedCloud?: Record<string, Record<string, string>>;
  initialData?: Record<string, string>;
  aiHandler?: (prompt: string, system: string, maxTokens: number) => string;
  aiRemaining?: number;
  cloudReadErrorPaths?: Set<string>;
  cloudWriteErrorPaths?: Set<string>;
  cloudDeleteErrorPaths?: Set<string>;
  sharedCloudReadErrorPaths?: Set<string>;
  cloudExistsErrorPaths?: Set<string>;
  dataWriteErrorPaths?: Set<string>;
  clockUnavailable?: boolean;
  schedulerListHandler?: (script: string) => string;
  schedulerExecuteHandler?: (script: string, operation: string, taskName: string, inputJson: string, triggerJson: string, autoDeleteMode: string, maxAgeSeconds: number) => string;
  schedulerDeleteHandler?: (script: string, taskName: string) => boolean;
  schedulerEnableHandler?: (script: string, taskName: string) => boolean;
}

export function createJournalHarness(options: HarnessOptions = {}) {
  const cloud = new Map<string, CloudRecord>();
  const sharedCloud = new Map<string, string>();
  const kv = new Map<string, string>();
  const data = new Map<string, string>(Object.entries(options.initialData ?? {}));
  const state = new Map<string, string>();
  const timerIds: string[] = [];
  const cancelledTimerIds: string[] = [];
  const notices: string[] = [];
  const cloudCalls: string[] = [];
  const syncCloudCalls: string[] = [];
  const syncAiCalls: number[] = [];
  const schedulerCalls: Array<{ op: string; script?: string; taskName?: string; inputJson?: string; triggerJson?: string; autoDeleteMode?: string }> = [];
  const aiCalls: Array<{ prompt: string; system: string; maxTokens: number; cloudSnapshot: Map<string, CloudRecord> }> = [];
  const readErrorPaths = options.cloudReadErrorPaths ?? new Set<string>();
  const writeErrorPaths = options.cloudWriteErrorPaths ?? new Set<string>();
  const deleteErrorPaths = options.cloudDeleteErrorPaths ?? new Set<string>();
  const sharedReadErrorPaths = options.sharedCloudReadErrorPaths ?? new Set<string>();
  const existsErrorPaths = options.cloudExistsErrorPaths ?? new Set<string>();
  const dataWriteErrorPaths = options.dataWriteErrorPaths ?? new Set<string>();

  for (const [appId, files] of Object.entries(options.initialSharedCloud ?? {})) {
    for (const [path, content] of Object.entries(files)) {
      sharedCloud.set(`${appId}:${path}`, content);
    }
  }

  let dirtyFlag = false;
  let schemaJson = "";
  let currentEvent: { type: string; node: string; value: string } | null = null;
  let serverClockUtc = options.serverClockUtc ?? "2026-12-24T04:00:00.000Z";
  let clockUnavailable = options.clockUnavailable ?? false;
  let aiHandler = options.aiHandler ?? (() => JSON.stringify({ score: 7.5, summary: "Tốt" }));
  let aiRemaining = options.aiRemaining ?? 12;
  let inAsyncCall = false;

  // Serialise event dispatches so asyncresult deliveries never interleave.
  let queue: Promise<void> = Promise.resolve();
  let pendingDeliveries = 0;

  for (const [k, v] of Object.entries(options.initialCloud ?? {})) {
    if (typeof v === "string") {
      cloud.set(k, { content: v, updatedAt: serverClockUtc });
    } else {
      cloud.set(k, { ...v });
    }
  }

  let adapterRef: AutolangEngineAdapter | null = null;

  const asyncHost = new AsyncRequests((deliver) => {
    pendingDeliveries++;
    queue = queue.then(async () => {
      try {
        await deliver(async (id) => {
          if (!adapterRef) return;
          currentEvent = { type: "asyncresult", node: id, value: "" };
          try {
            const res = await adapterRef.dispatchEvent({ type: "asyncresult", nodeId: id, value: "" } as never);
            if (!res.ok) throw new Error(`AsyncResult ${id} failed: ${res.error?.message}`);
          } finally {
            currentEvent = null;
          }
        });
      } finally {
        pendingDeliveries--;
      }
    });
  });

  const wrapAsyncCloud = <T>(fn: () => T): T => {
    inAsyncCall = true;
    try {
      return fn();
    } finally {
      inAsyncCall = false;
    }
  };

  const intents: Array<{ id: string; token: string; data: string }> = [];
  const startIntent = (id: string, data: string) => {
    const token = `t${intents.length}`;
    asyncHost.startExternal(id, token);
    intents.push({ id, token, data });
  };

  const host: HostAPI = {
    intent: {
      start: (id, _action, data) => startIntent(id, data),
      editText: (id, text, title, minWords) => startIntent(id, JSON.stringify({ text, title, minWords })),
      request: () => null,
      finish: () => undefined,
      cancel: () => undefined,
    },
    notify: (msg) => {
      notices.push(msg);
    },
    log: () => undefined,
    app: { launchFile: () => "" },
    ui: {
      render: (json) => {
        schemaJson = json;
      },
      hasEvent: () => (currentEvent ? 1 : 0),
      eventType: () => currentEvent?.type ?? "",
      eventNode: () => currentEvent?.node ?? "",
      eventValue: () => currentEvent?.value ?? "",
    },
    window: {
      setTitle: () => undefined,
      setDirty: (d) => {
        dirtyFlag = Boolean(d);
      },
    },
    timer: {
      setTimeout: (id) => {
        timerIds.push(id);
        return true;
      },
      setInterval: (id) => {
        timerIds.push(id);
        return true;
      },
      cancel: (id) => {
        cancelledTimerIds.push(id);
      },
      cancelAll: () => undefined,
    },
    state: {
      get: (k) => state.get(k) ?? "",
      set: (k, v) => {
        state.set(k, v);
      },
      remove: (k) => {
        state.delete(k);
      },
      clear: () => state.clear(),
    },
    data: {
      exists: (p) => (data.has(p) ? 1 : 0),
      list: () => JSON.stringify([...data.keys()].map((p) => ({ path: p, kind: "file", size: data.get(p)?.length ?? 0, updatedAt: 0 }))),
      remove: (p) => (data.delete(p) ? 1 : 0),
      readText: (p) => {
        const v = data.get(p);
        if (v === undefined) throw new Error(`ENOENT: ${p}`);
        return v;
      },
      writeText: (p, content) => {
        if (dataWriteErrorPaths.has(p)) {
          throw new Error(`QUOTA_EXCEEDED: ${p}`);
        }
        data.set(p, content);
      },
      mkdir: () => 1,
      stat: () => "",
    },
    fs: {
      open: () => 0,
      read: () => "",
      write: () => undefined,
      flush: () => undefined,
      close: () => undefined,
      exists: () => 0,
      list: () => "[]",
      remove: () => 0,
      readText: () => "",
      writeText: () => undefined,
      mkdir: () => 0,
      stat: () => "",
    },
    env: { profileJson: () => '{"platform":"WebOS"}' },
    net: { fetchJson: () => '{"status":403}' },
    clipboard: { get: () => "", set: () => undefined, clear: () => undefined, hasText: () => false },
    json: { escape: (s) => JSON.stringify(s).slice(1, -1) },
    async: asyncHost,
    cloud: {
      writeText(path, content) {
        cloudCalls.push(`write:${path}`);
        if (!inAsyncCall) syncCloudCalls.push(`write:${path}`);
        if (path === "clock.txt" && clockUnavailable) {
          throw new Error("STORAGE_UNAVAILABLE: clock offline");
        }
        if (writeErrorPaths.has(path)) {
          throw new Error(`STORAGE_UNAVAILABLE: write failed for ${path}`);
        }
        cloud.set(path, { content, updatedAt: serverClockUtc });
        return true;
      },
      readText(path) {
        cloudCalls.push(`read:${path}`);
        if (!inAsyncCall) syncCloudCalls.push(`read:${path}`);
        if (readErrorPaths.has(path)) {
          throw new Error(`STORAGE_UNAVAILABLE: read failed for ${path}`);
        }
        const rec = cloud.get(path);
        if (!rec) throw new Error(`FILE_NOT_FOUND: ${path}`);
        return rec.content;
      },
      writeBase64: () => true,
      readBase64: () => "",
      exists(path) {
        cloudCalls.push(`exists:${path}`);
        if (!inAsyncCall) syncCloudCalls.push(`exists:${path}`);
        if (existsErrorPaths.has(path)) {
          throw new Error(`STORAGE_UNAVAILABLE: exists failed for ${path}`);
        }
        return cloud.has(path);
      },
      delete(path) {
        cloudCalls.push(`delete:${path}`);
        if (!inAsyncCall) syncCloudCalls.push(`delete:${path}`);
        if (deleteErrorPaths.has(path)) {
          throw new Error(`STORAGE_UNAVAILABLE: delete failed for ${path}`);
        }
        cloud.delete(path);
        return true;
      },
      readShared(appId, path) {
        const key = `${appId}:${path}`;
        cloudCalls.push(`readShared:${key}`);
        if (!inAsyncCall) syncCloudCalls.push(`readShared:${key}`);
        if (!path.startsWith("shared/")) {
          throw new Error(`PERMISSION_DENIED: ${path}`);
        }
        if (sharedReadErrorPaths.has(key)) {
          throw new Error(`STORAGE_UNAVAILABLE: readShared failed for ${key}`);
        }
        const val = sharedCloud.get(key);
        if (val === undefined) {
          throw new Error(`FILE_NOT_FOUND: ${path}`);
        }
        return val;
      },
      existsShared(appId, path) {
        const key = `${appId}:${path}`;
        cloudCalls.push(`existsShared:${key}`);
        if (!inAsyncCall) syncCloudCalls.push(`existsShared:${key}`);
        if (!path.startsWith("shared/")) {
          throw new Error(`PERMISSION_DENIED: ${path}`);
        }
        return sharedCloud.has(key);
      },
      listShared(appId, rawDir) {
        cloudCalls.push(`listShared:${appId}:${rawDir}`);
        if (!inAsyncCall) syncCloudCalls.push(`listShared:${appId}:${rawDir}`);
        if (!rawDir.startsWith("shared/")) {
          throw new Error(`PERMISSION_DENIED: ${rawDir}`);
        }
        const prefix = `${appId}:${rawDir.replace(/\/+$/g, "")}/`;
        const items: Array<{ name: string; path: string; isDir: boolean; size: number; updatedAt: string }> = [];
        for (const [k, content] of sharedCloud.entries()) {
          if (!k.startsWith(prefix)) continue;
          const fullPath = k.slice(appId.length + 1);
          const rest = k.slice(prefix.length);
          if (!rest.includes("/")) {
            items.push({ name: rest, path: fullPath, isDir: false, size: content.length, updatedAt: serverClockUtc });
          }
        }
        return JSON.stringify(items);
      },
      list(rawDir) {
        cloudCalls.push(`list:${rawDir}`);
        if (!inAsyncCall) syncCloudCalls.push(`list:${rawDir}`);
        const dir = rawDir.trim().replace(/^\/+|\/+$/g, "");
        if (dir === "" && clockUnavailable) {
          throw new Error("STORAGE_UNAVAILABLE: list failed");
        }
        const seen = new Map<string, { name: string; path: string; isDir: boolean; size: number; updatedAt: string }>();
        const prefix = dir ? `${dir}/` : "";
        for (const [fullPath, rec] of cloud.entries()) {
          if (!fullPath.startsWith(prefix)) continue;
          const rest = fullPath.slice(prefix.length);
          const slashIdx = rest.indexOf("/");
          if (slashIdx >= 0) {
            const folder = rest.slice(0, slashIdx);
            const folderPath = dir ? `${dir}/${folder}` : folder;
            if (!seen.has(folderPath)) {
              seen.set(folderPath, { name: folder, path: folderPath, isDir: true, size: 0, updatedAt: rec.updatedAt });
            }
          } else {
            seen.set(fullPath, { name: rest, path: fullPath, isDir: false, size: rec.content.length, updatedAt: rec.updatedAt });
          }
        }
        return JSON.stringify([...seen.values()]);
      },
      size: (path) => cloud.get(path)?.content.length ?? 0,
      copy: () => true,
      move: () => true,
      getUsage: () => 0,
      getQuota: () => 100 * 1024 * 1024,
      set: (k, v) => {
        kv.set(k, v);
        return true;
      },
      get: (k, def) => kv.get(k) ?? def,
      setInt: (k, v) => {
        kv.set(k, String(v));
        return true;
      },
      getInt: (k, def) => (kv.has(k) ? Number(kv.get(k)) : def),
      setDouble: (k, v) => {
        kv.set(k, String(v));
        return true;
      },
      getDouble: (k, def) => (kv.has(k) ? Number(kv.get(k)) : def),
      setBool: (k, v) => {
        kv.set(k, v ? "true" : "false");
        return true;
      },
      getBool: (k, def) => (kv.has(k) ? kv.get(k) === "true" : def),
      has: (k) => kv.has(k),
      remove: (k) => kv.delete(k),
      keys: () => JSON.stringify([...kv.keys()]),
    },
    ai: {
      ask: () => "",
      askJson(prompt, system, maxTokens) {
        if (!inAsyncCall) syncAiCalls.push(1);
        aiCalls.push({ prompt, system, maxTokens, cloudSnapshot: new Map([...cloud.entries()].map(([k, v]) => [k, { ...v }])) });
        return aiHandler(prompt, system, maxTokens);
      },
      remaining: () => {
        if (!inAsyncCall) syncAiCalls.push(1);
        return aiRemaining;
      },
    },
    scheduler: {
      invoke: () => "stub-id",
      execute: (script, operation, taskName, inputJson, triggerJson, autoDeleteMode, maxAgeSeconds) => {
        schedulerCalls.push({ op: `execute:${operation}`, script, taskName, inputJson, triggerJson, autoDeleteMode });
        if (options.schedulerExecuteHandler) {
          return options.schedulerExecuteHandler(script, operation, taskName, inputJson, triggerJson, autoDeleteMode, maxAgeSeconds);
        }
        return taskName || "daily";
      },
      list: (script) => {
        schedulerCalls.push({ op: "list", script });
        if (options.schedulerListHandler) return options.schedulerListHandler(script);
        return "[]";
      },
      get: () => "",
      cancel: () => true,
      restart: () => true,
      delete: (script, taskName) => {
        schedulerCalls.push({ op: "delete", script, taskName });
        if (options.schedulerDeleteHandler) return options.schedulerDeleteHandler(script, taskName);
        return true;
      },
      enable: (script, taskName) => {
        schedulerCalls.push({ op: "enable", script, taskName });
        if (options.schedulerEnableHandler) return options.schedulerEnableHandler(script, taskName);
        return true;
      },
      disable: (script, taskName) => {
        schedulerCalls.push({ op: "disable", script, taskName });
        return true;
      },
      getLogs: () => "[]",
      getHistory: () => "[]",
      getOutput: () => "",
    },
  };

  const origStart = asyncHost.start.bind(asyncHost);
  asyncHost.start = (req) => {
    const wrappedReq = {
      ...req,
      call: () => wrapAsyncCloud(req.call),
    };
    return origStart(wrappedReq);
  };

  const pkg = loadJournalPackage();
  const adapter = new AutolangEngineAdapter({
    instanceId: "inst-journal",
    manifest: pkg.manifest,
    source: pkg.source,
    modules: pkg.modules,
    host,
    setEvent: (ev) => {
      currentEvent = ev ? { type: ev.type, node: ev.nodeId, value: ev.value ?? "" } : null;
    },
  });
  adapterRef = adapter;

  const flushAsync = async (maxRounds = 40) => {
    for (let i = 0; i < maxRounds; i++) {
      await vi.runOnlyPendingTimersAsync();
      await queue;
      await Promise.resolve();
      await Promise.resolve();
      if (pendingDeliveries === 0) {
        const count = vi.getTimerCount();
        if (count === 0) break;
      }
    }
    await queue;
  };

  const getSchema = (): UISchema => {
    const validated = validateUiJson(schemaJson);
    if (!validated.ok) throw new Error(`Invalid UI schema: ${validated.error}`);
    return validated.schema;
  };

  const findNodes = (node: UINode, predicate: (n: UINode) => boolean, out: UINode[] = []): UINode[] => {
    if (predicate(node)) out.push(node);
    const rec = node as unknown as Record<string, unknown>;
    if (Array.isArray(rec.children)) {
      for (const child of rec.children) {
        if (child && typeof child === "object") findNodes(child as UINode, predicate, out);
      }
    }
    if (rec.body && typeof rec.body === "object") findNodes(rec.body as UINode, predicate, out);
    if (rec.content && typeof rec.content === "object") findNodes(rec.content as UINode, predicate, out);
    return out;
  };

  const dispatch = async (type: string, node: string, value = "", flush = true) => {
    let runErr: Error | null = null;
    queue = queue.then(async () => {
      const res = await adapter.dispatchEvent({ type, nodeId: node, value } as never);
      if (!res.ok) runErr = new Error(`Event ${type}:${node} failed: ${res.error?.message}`);
    });
    await queue;
    if (runErr) throw runErr;
    if (flush) await flushAsync();
  };

  const clickButtonByLabel = async (label: string, flush = true) => {
    const schema = getSchema();
    const btns = findNodes(schema.root, (n) => n.type === "button" && (n as { label?: string }).label === label);
    if (btns.length === 0) throw new Error(`Button not found: ${label}`);
    const id = (btns[0] as { id?: string }).id ?? "";
    return dispatch("click", id, "", flush);
  };

  const fireTimer = async (id: string, flush = true) => {
    let runErr: Error | null = null;
    queue = queue.then(async () => {
      const res = await adapter.dispatchEvent({ type: "timer", nodeId: id, value: "" } as never);
      if (!res.ok) runErr = new Error(`Timer ${id} failed: ${res.error?.message}`);
    });
    await queue;
    if (runErr) throw runErr;
    if (flush) await flushAsync();
  };

  const boot = async (flush = true) => {
    const init = await adapter.init();
    expect(init.ok, init.error?.message).toBe(true);
    const run = await adapter.run();
    expect(run.ok, run.error?.message).toBe(true);
    if (flush) await flushAsync();
  };

  return {
    adapter,
    asyncHost,
    cloud,
    sharedCloud,
    data,
    state,
    aiCalls,
    cloudCalls,
    syncCloudCalls,
    syncAiCalls,
    schedulerCalls,
    notices,
    intents,
    settleIntent: async (result: { ok: boolean; text: string; error: string; code: string }) => {
      asyncHost.settleExternal(intents[intents.length - 1].token, result);
      await flushAsync();
    },
    timerIds,
    cancelledTimerIds,
    readErrorPaths,
    writeErrorPaths,
    deleteErrorPaths,
    sharedReadErrorPaths,
    dataWriteErrorPaths,
    isDirty: () => dirtyFlag,
    getSchema,
    findNodes,
    dispatch,
    clickButtonByLabel,
    fireTimer,
    flushAsync,
    boot,
    setServerClockUtc: (iso: string) => {
      serverClockUtc = iso;
    },
    setClockUnavailable: (val: boolean) => {
      clockUnavailable = val;
    },
    setAiHandler: (fn: (prompt: string, system: string, maxTokens: number) => string) => {
      aiHandler = fn;
    },
    dispose: () => adapter.destroy(),
  };
}
