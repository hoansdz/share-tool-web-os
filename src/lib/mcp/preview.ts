import type { HostAPI } from "@/runtime/contracts/host-api";
import { type ToolManifest } from "@/runtime/contracts/manifest";
import type { TerminalOutput } from "@/runtime/contracts/messages";
import { validateUiJson, type UISchema } from "@/runtime/contracts/ui";
import {
  AutolangEngineAdapter,
} from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { normalizeVirtualPath } from "@/runtime/worker/host/PathSandbox";

/** Files in a map, with the parent folders of every file and those made by `mkdir`. */
function memoryFs(files: Map<string, string>) {
  const dirs = new Set<string>();
  // Same rules as the real storage, so a path that fails there also fails here.
  const clean = (path: string) => normalizeVirtualPath(path);
  const isDir = (path: string) => dirs.has(path) || [...files.keys(), ...dirs].some((k) => k.startsWith(`${path}/`));
  const entry = (path: string) => {
    const text = files.get(path);
    if (text !== undefined) return { path, kind: "file", size: Buffer.byteLength(text), updatedAt: 1 };
    return isDir(path) ? { path, kind: "dir", size: 0, updatedAt: 1 } : null;
  };
  return {
    exists: (p: string) => (entry(clean(p)) ? 1 : 0),
    list: (dir: string) => {
      const path = normalizeVirtualPath(dir, { allowEmpty: true });
      const prefix = path ? `${path}/` : "";
      const names = new Set<string>();
      for (const key of [...files.keys(), ...dirs]) {
        if (key.startsWith(prefix)) names.add(prefix + key.slice(prefix.length).split("/")[0]);
      }
      return JSON.stringify([...names].map(entry));
    },
    remove: (p: string) => {
      const path = clean(p);
      if (!entry(path)) return 0;
      for (const key of [...files.keys()]) if (key === path || key.startsWith(`${path}/`)) files.delete(key);
      for (const key of [...dirs]) if (key === path || key.startsWith(`${path}/`)) dirs.delete(key);
      return 1;
    },
    readText: (p: string) => {
      const text = files.get(clean(p));
      if (text === undefined) throw new Error(`missing: ${p}`);
      return text;
    },
    writeText: (p: string, text: string) => void files.set(clean(p), text),
    mkdir: (p: string) => {
      const path = clean(p);
      if (files.has(path)) throw new Error(`file exists at path: ${path}`);
      if (dirs.has(path)) return 0;
      dirs.add(path);
      return 1;
    },
    stat: (p: string) => {
      const found = entry(clean(p));
      return found ? JSON.stringify(found) : "";
    },
  };
}

function createSandboxHarness(seedFiles?: Record<string, string>, cli?: { command: string; args: string[] }) {
  let schemaJson = "";
  let currentEvent: { type: string; nodeId: string; value?: string } | null = null;
  const stdoutLines: string[] = [];
  const notifications: Array<{ message: string; level: string }> = [];
  const scheduledTasks: Array<{
    op: "set" | "run_now" | "cancel";
    id: string;
    title?: string;
    triggerAtMs?: number;
    repeatMinutes?: number;
    message?: string;
    actionType?: string;
    targetUrl?: string;
    payloadJson?: string;
  }> = [];
  const snapshotMap = new Map<string, Record<string, unknown>>();
  const state = new Map<string, string>();
  const dataFiles = new Map<string, string>();
  const files = new Map<string, string>([
    ["README.md", "# WebOS Sandbox\nTài liệu mẫu."],
    ["Documents/chao-mung.md", "# Xin chào\nNội dung kiểm thử."],
  ]);

  if (seedFiles) {
    for (const [k, v] of Object.entries(seedFiles)) {
      files.set(normalizeVirtualPath(k), v);
    }
  }

  const host: HostAPI = {
    notify: (message, level) => void notifications.push({ message, level }),
    log: () => undefined,
    app: { launchFile: () => "" },
    ui: {
      render: (json) => {
        schemaJson = json;
      },
      hasEvent: () => (currentEvent ? 1 : 0),
      eventType: () => currentEvent?.type ?? "",
      eventNode: () => currentEvent?.nodeId ?? "",
      eventValue: () => currentEvent?.value ?? "",
    },
    state: {
      get: (k) => state.get(k) ?? "",
      set: (k, v) => void state.set(k, v),
      remove: (k) => void state.delete(k),
      clear: () => void state.clear(),
    },
    data: memoryFs(dataFiles),
    fs: {
      open: () => 1,
      read: () => "",
      write: () => undefined,
      flush: () => undefined,
      close: () => undefined,
      ...memoryFs(files),
    },
    clipboard: { get: () => "", set: () => undefined },
    env: { profileJson: () => '{"platform":"WebOS"}' },
    net: { fetchJson: () => '{"ok":true,"status":200,"body":{"status":"ok"}}' },
    json: { escape: (v) => JSON.stringify(v).slice(1, -1) },
    schedule: {
      set: (id, title, triggerAtMs, repeatMinutes, message, options) => {
        scheduledTasks.push({
          op: "set",
          id,
          title,
          triggerAtMs,
          repeatMinutes,
          message,
          actionType: options?.actionType ?? "notify",
          targetUrl: options?.targetUrl ?? "",
          payloadJson: options?.payloadJson ?? "{}",
        });
        snapshotMap.set(id, {
          id,
          title,
          message,
          runAt: triggerAtMs > 0 ? new Date(triggerAtMs).toISOString() : new Date().toISOString(),
          repeatMinutes,
          actionType: options?.actionType ?? "notify",
          targetUrl: options?.targetUrl ?? "",
          payloadJson: options?.payloadJson ?? "{}",
          status: "queued",
          attempts: 0,
          lastRunAt: "",
          lastResult: "",
          lastError: "",
        });
      },
      cancel: (id) => {
        scheduledTasks.push({ op: "cancel", id });
        const existing = snapshotMap.get(id);
        if (existing) {
          snapshotMap.set(id, { ...existing, status: "cancelled" });
        }
      },
      runNow: (id) => {
        scheduledTasks.push({ op: "run_now", id });
        const existing = snapshotMap.get(id);
        if (existing) {
          snapshotMap.set(id, {
            ...existing,
            status: "succeeded",
            attempts: Number(existing.attempts ?? 0) + 1,
            lastRunAt: new Date().toISOString(),
            lastResult: "Chạy thử thành công trong preview",
          });
        }
      },
      listJson: () => JSON.stringify([...snapshotMap.values()]),
    },
    ...(cli
      ? {
          terminal: {
            command: cli.command,
            args: cli.args,
            emit(op: TerminalOutput) {
              if (op.op === "print" || op.op === "println") stdoutLines.push(op.text);
              else if (op.op === "prompt") stdoutLines.push(`[prompt] ${op.text}`);
            },
          },
        }
      : {}),
  };

  return {
    host,
    schemaJson: () => schemaJson,
    stdout: () => stdoutLines.join("\n"),
    notifications,
    scheduledTasks,
    setEvent: (evt: { type: string; nodeId: string; value?: string } | null) => {
      currentEvent = evt;
    },
  };
}

export async function runAppPreviewInternal(options: {
  manifest: ToolManifest;
  files: Record<string, string>;
  args?: string[];
  seedFiles?: Record<string, string>;
  events?: Array<{ type: string; nodeId: string; value?: string }>;
}): Promise<{
  ok: boolean;
  stage: "compile" | "runtime" | "schema" | "done";
  manifestId: string;
  ui: UISchema | null;
  stdout: string;
  eventsApplied: number;
  notifications: Array<{ message: string; level: string }>;
  scheduledTasks: Array<Record<string, unknown>>;
  error?: string;
}> {
  const isCli = options.manifest.mode === "cli" || options.args !== undefined;
  const harness = createSandboxHarness(
    options.seedFiles,
    isCli
      ? { command: options.manifest.terminal?.commands[0] ?? options.manifest.id, args: options.args ?? [] }
      : undefined,
  );

  const entrySource = options.files[options.manifest.entry] ?? "";
  const modules: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.files)) {
    if (k !== options.manifest.entry) modules[k] = v;
  }

  const engine = new AutolangEngineAdapter({
    instanceId: `mcp-preview-${options.manifest.id}`,
    manifest: options.manifest,
    source: entrySource,
    modules,
    host: harness.host,
    setEvent: (evt) => harness.setEvent(evt),
  });

  try {
    const initRes = await engine.init();
    if (!initRes.ok) {
      return {
        ok: false,
        stage: "compile",
        manifestId: options.manifest.id,
        ui: null,
        stdout: harness.stdout(),
        eventsApplied: 0,
        notifications: harness.notifications,
        scheduledTasks: harness.scheduledTasks,
        error: initRes.error?.message ?? "Biên dịch thất bại.",
      };
    }

    const firstRun = await engine.run();
    if (!firstRun.ok) {
      return {
        ok: false,
        stage: "runtime",
        manifestId: options.manifest.id,
        ui: null,
        stdout: harness.stdout(),
        eventsApplied: 0,
        notifications: harness.notifications,
        scheduledTasks: harness.scheduledTasks,
        error: firstRun.error?.message ?? "Lỗi chạy lần đầu.",
      };
    }

    let latestUi: UISchema | null = null;
    if (!isCli) {
      const checked = validateUiJson(harness.schemaJson());
      if (!checked.ok) {
        return {
          ok: false,
          stage: "schema",
          manifestId: options.manifest.id,
          ui: null,
          stdout: harness.stdout(),
          eventsApplied: 0,
          notifications: harness.notifications,
          scheduledTasks: harness.scheduledTasks,
          error: `Schema giao diện không hợp lệ: ${checked.error}`,
        };
      }
      latestUi = checked.schema;
    }

    let applied = 0;
    for (const [idx, ev] of (options.events ?? []).entries()) {
      const res = await engine.dispatchEvent({
        type: ev.type === "change" || ev.type === "contextmenu" ? ev.type : "click",
        nodeId: ev.nodeId,
        value: ev.value,
        seq: idx + 1,
      });
      if (!res.ok) {
        return {
          ok: false,
          stage: "runtime",
          manifestId: options.manifest.id,
          ui: latestUi,
          stdout: harness.stdout(),
          eventsApplied: applied,
          notifications: harness.notifications,
          scheduledTasks: harness.scheduledTasks,
          error: res.error?.message ?? `Lỗi khi gửi sự kiện #${idx + 1}.`,
        };
      }
      if (!isCli) {
        const checked = validateUiJson(harness.schemaJson());
        if (!checked.ok) {
          return {
            ok: false,
            stage: "schema",
            manifestId: options.manifest.id,
            ui: latestUi,
            stdout: harness.stdout(),
            eventsApplied: applied,
            notifications: harness.notifications,
            scheduledTasks: harness.scheduledTasks,
            error: `Schema giao diện không hợp lệ sau sự kiện #${idx + 1}: ${checked.error}`,
          };
        }
        latestUi = checked.schema;
      }
      applied += 1;
    }

    return {
      ok: true,
      stage: "done",
      manifestId: options.manifest.id,
      ui: latestUi,
      stdout: harness.stdout(),
      eventsApplied: applied,
      notifications: harness.notifications,
      scheduledTasks: harness.scheduledTasks,
    };
  } finally {
    engine.destroy();
  }
}

