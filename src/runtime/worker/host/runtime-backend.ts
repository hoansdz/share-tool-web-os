import type { HostAPI, HostDataStore } from "../../contracts/host-api";
import type { PreviewBackendConfig, RuntimeMode } from "../../contracts/runtime-mode";

const MAX_STATE_KEYS = 256;
const MAX_STATE_VALUE_BYTES = 64 * 1024;
const STATE_KEY_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface RuntimeBackendHandle {
  mode: RuntimeMode;
  host: HostAPI;
  getStateSnapshot(): Record<string, string>;
  restoreStateSnapshot(snapshot: Record<string, string>): void;
  getDataSnapshot(): Record<string, string>;
  clearState(): void;
}

function createIsolatedDataStore(initial: Record<string, string> = {}): {
  store: HostDataStore;
  snapshot(): Record<string, string>;
} {
  const files = new Map<string, string>();
  for (const [k, v] of Object.entries(initial)) {
    if (typeof k === "string" && typeof v === "string") {
      files.set(normalizeDataKey(k), v);
    }
  }
  const dirs = new Set<string>(["/"]);

  function normalizeDataKey(raw: string): string {
    return String(raw ?? "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/").trim();
  }

  const store: HostDataStore = {
    exists: (path) => {
      const key = normalizeDataKey(path);
      return files.has(key) || dirs.has(key) ? 1 : 0;
    },
    list: (dir) => {
      const prefix = normalizeDataKey(dir);
      const out: string[] = [];
      for (const key of files.keys()) {
        if (!prefix || key.startsWith(`${prefix}/`)) {
          out.push(prefix ? key.slice(prefix.length + 1) : key);
        }
      }
      return JSON.stringify(out.sort());
    },
    remove: (path) => {
      const key = normalizeDataKey(path);
      return files.delete(key) ? 1 : 0;
    },
    readText: (path) => {
      const key = normalizeDataKey(path);
      return files.get(key) ?? "";
    },
    writeText: (path, data) => {
      const key = normalizeDataKey(path);
      if (!key) return;
      files.set(key, String(data ?? ""));
    },
    mkdir: (path) => {
      const key = normalizeDataKey(path);
      if (key) dirs.add(key);
      return 1;
    },
    stat: (path) => {
      const key = normalizeDataKey(path);
      if (!files.has(key)) return JSON.stringify({ exists: false });
      const content = files.get(key) ?? "";
      return JSON.stringify({ exists: true, kind: "file", size: content.length, updatedAt: Date.now() });
    },
    clear: () => {
      files.clear();
    },
    usage: () => {
      let total = 0;
      for (const v of files.values()) total += v.length;
      return total;
    },
  };

  return {
    store,
    snapshot: () => {
      const out: Record<string, string> = {};
      for (const [k, v] of files.entries()) out[k] = v;
      return out;
    },
  };
}

function sanitizeStateMap(raw: Record<string, string> | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!raw || typeof raw !== "object") return map;
  for (const [k, v] of Object.entries(raw)) {
    if (map.size >= MAX_STATE_KEYS) break;
    if (!STATE_KEY_RE.test(k)) continue;
    if (typeof v !== "string" || v.length > MAX_STATE_VALUE_BYTES) continue;
    map.set(k, v);
  }
  return map;
}

/**
 * Runtime Backend Abstraction layer.
 * - Production: returns the base `HostAPI` unchanged (zero overhead).
 * - Preview: wraps side-effecting services (state snapshot/restore, isolated
 *   `OsData`, safe network guard, simulated notifications and scheduler)
 *   while keeping the exact same native binding contract and Autolang SDK.
 */
export function createRuntimeBackend(
  baseHost: HostAPI,
  mode: RuntimeMode = "production",
  config?: PreviewBackendConfig,
): RuntimeBackendHandle {
  if (mode === "production") {
    const emptySnapshot = () => ({});
    return {
      mode,
      host: baseHost,
      getStateSnapshot: () => {
        const out: Record<string, string> = {};
        const keys = baseHost.state.keys?.() ?? [];
        for (const k of keys) out[k] = baseHost.state.get(k);
        return out;
      },
      restoreStateSnapshot: (snapshot) => {
        const clean = sanitizeStateMap(snapshot);
        for (const [k, v] of clean.entries()) baseHost.state.set(k, v);
      },
      getDataSnapshot: emptySnapshot,
      clearState: () => baseHost.state.clear(),
    };
  }

  const stateMap = sanitizeStateMap(config?.initialState);
  for (const [k, v] of stateMap.entries()) {
    try {
      baseHost.state.set(k, v);
    } catch {
      /* ignore state key cap errors */
    }
  }

  const isolatedData = createIsolatedDataStore(config?.initialData);
  const allowNetworkWrites = Boolean(config?.allowNetworkWrites);

  const previewHost: HostAPI = {
    ...baseHost,
    notify: (message, level) => {
      baseHost.log(`[Preview][notify:${level}] ${String(message ?? "")}`);
    },
    log: (line) => {
      baseHost.log(String(line ?? ""));
    },
    ui: {
      ...baseHost.ui,
      toast: (message, level, durationMs) => {
        baseHost.log(`[Preview][toast:${level}:${durationMs}ms] ${String(message ?? "")}`);
      },
    },
    state: {
      get: (key) => stateMap.get(String(key ?? "")) ?? "",
      set: (key, value) => {
        const k = String(key ?? "");
        const v = String(value ?? "");
        if (!STATE_KEY_RE.test(k) || v.length > MAX_STATE_VALUE_BYTES) return;
        if (!stateMap.has(k) && stateMap.size >= MAX_STATE_KEYS) return;
        stateMap.set(k, v);
        try {
          baseHost.state.set(k, v);
        } catch {
          /* ignore */
        }
      },
      remove: (key) => {
        const k = String(key ?? "");
        stateMap.delete(k);
        baseHost.state.remove(k);
      },
      clear: () => {
        stateMap.clear();
        baseHost.state.clear();
      },
      has: (key) => stateMap.has(String(key ?? "")),
      keys: () => Array.from(stateMap.keys()),
    },
    data: isolatedData.store,
    net: {
      fetchJson: (requestJson) => {
        if (!allowNetworkWrites) {
          try {
            const parsed = JSON.parse(requestJson) as { method?: string; url?: string };
            const method = String(parsed.method ?? "GET").toUpperCase();
            if (MUTATING_METHODS.has(method)) {
              const url = String(parsed.url ?? "");
              baseHost.log(`[Preview][net blocked] ${method} ${url}`);
              return JSON.stringify({
                ok: false,
                status: 403,
                error: "preview_write_blocked",
                body: "Preview chặn request ghi dữ liệu để bảo vệ hệ thống Production.",
              });
            }
          } catch {
            /* fall through to baseHost for malformed JSON error reporting */
          }
        }
        return baseHost.net.fetchJson(requestJson);
      },
    },
    schedule: baseHost.schedule
      ? {
          set: (id, title, triggerAtMs, repeatMinutes, message) => {
            baseHost.log(`[Preview][schedule blocked] set "${id}" (${title}) at ${triggerAtMs} repeat=${repeatMinutes}m: ${message}`);
          },
          cancel: (id) => {
            baseHost.log(`[Preview][schedule simulated] cancel "${id}"`);
          },
          runNow: (id) => {
            baseHost.log(`[Preview][schedule blocked] runNow "${id}"`);
          },
          listJson: () => "[]",
        }
      : undefined,
    scheduler: baseHost.scheduler
      ? {
          invoke: (script, taskName) => {
            baseHost.log(`[Preview][scheduler blocked] invoke ${script}:${taskName}`);
            return JSON.stringify({ ok: false, previewBlocked: true, error: "Scheduler bị chặn trong chế độ Preview" });
          },
          execute: (script, operation, taskName) => {
            baseHost.log(`[Preview][scheduler blocked] execute ${operation} ${script}:${taskName}`);
            return JSON.stringify({ ok: false, previewBlocked: true, error: "Scheduler bị chặn trong chế độ Preview" });
          },
          list: () => "[]",
          get: () => "",
          cancel: () => {
            baseHost.log("[Preview][scheduler simulated] cancel");
            return false;
          },
          restart: () => false,
          delete: () => false,
          enable: () => false,
          disable: () => false,
          getLogs: () => "[]",
          getHistory: () => "[]",
          getOutput: () => "",
        }
      : undefined,
  };

  return {
    mode,
    host: previewHost,
    getStateSnapshot: () => {
      const out: Record<string, string> = {};
      for (const [k, v] of stateMap.entries()) out[k] = v;
      return out;
    },
    restoreStateSnapshot: (snapshot) => {
      const clean = sanitizeStateMap(snapshot);
      stateMap.clear();
      baseHost.state.clear();
      for (const [k, v] of clean.entries()) {
        stateMap.set(k, v);
        try {
          baseHost.state.set(k, v);
        } catch {
          /* ignore */
        }
      }
    },
    getDataSnapshot: () => isolatedData.snapshot(),
    clearState: () => {
      stateMap.clear();
      baseHost.state.clear();
    },
  };
}
