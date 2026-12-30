import type { HostSchedulerBridge } from "../../autolang/scheduler/transport/native-bindings";
import { lookupOnce, syncRequest, type OnNetworkWait, type SyncResponse } from "./syncXhr";

export interface SchedulerHostBridgeOptions {
  projectId: string;
  enabled?: boolean;
  gatewayBaseUrl?: string;
  timeoutMs?: number;
  onWait?: OnNetworkWait;
}

/** Long enough for one refresh of an app to reuse its task list, short enough to notice a new run. */
const TASK_REF_TTL_MS = 10_000;

interface TaskRef {
  taskId: string;
  /** Latest run, when the server named it. */
  runId?: string;
  at: number;
}

function assertOk(res: SyncResponse): SyncResponse {
  if (res.ok) return res;
  const error = (res.data as { error?: unknown } | null)?.error;
  throw new Error(typeof error === "string" ? error : `HTTP ${res.status}`);
}

/**
 * Worker-side Scheduler Host Bridge forwarding synchronous Autolang VM calls
 * (`__sched_*`) through the Next.js `/api/scheduler/v1/*` gateway.
 * Never embeds or exposes `SCHEDULER_API_TOKEN` in the worker or client.
 */
export function createSchedulerHostBridge(options: SchedulerHostBridgeOptions): HostSchedulerBridge {
  const baseUrl = (options.gatewayBaseUrl ?? "/api/scheduler").replace(/\/+$/, "");
  const { projectId, timeoutMs, onWait } = options;
  const refs = new Map<string, TaskRef>();
  const refKey = (script: string, taskName: string) => `${script}\n${taskName}`;

  const scopedHeaders = { "x-webos-app-id": projectId };

  const requirePermission = () => {
    if (options.enabled === false) {
      throw new Error("PERMISSION_DENIED: Ứng dụng chưa được cấp quyền scheduler.");
    }
  };

  const request = (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) =>
    syncRequest(method, `${baseUrl}/v1${path}`, {
      service: "Scheduler",
      body,
      headers: scopedHeaders,
      timeoutMs,
      onWait,
    });

  const withProject = (path: string) => {
    const sep = path.includes("?") ? "&" : "?";
    return `${path}${sep}projectId=${encodeURIComponent(projectId)}`;
  };

  const remember = (script: unknown, taskName: unknown, taskId: unknown, runId: unknown) => {
    if (typeof taskId !== "string" || !taskId) return;
    refs.set(refKey(String(script ?? ""), String(taskName ?? "")), {
      taskId,
      ...(typeof runId === "string" && runId ? { runId } : {}),
      at: Date.now(),
    });
  };

  const listTasks = (script: string): SyncResponse => {
    const qs = new URLSearchParams({ projectId });
    if (script) qs.set("script", script);
    const res = assertOk(request("GET", `/tasks?${qs.toString()}`));
    const items = Array.isArray(res.data) ? (res.data as Array<Record<string, unknown> | null>) : [];
    const filtered = items.filter((item) => {
      if (!item) return false;
      if (item.projectId !== undefined && item.projectId !== null && item.projectId !== "" && item.projectId !== projectId) {
        return false;
      }
      return true;
    });
    for (const item of filtered) {
      remember(item!.scriptName, item!.taskName, item!.id, item!.runId);
    }
    return filtered.length === items.length
      ? res
      : { ...res, data: filtered, text: JSON.stringify(filtered) };
  };

  const findRef = (script: string, taskName: string): TaskRef | undefined => {
    if (script) return refs.get(refKey(script, taskName));
    for (const [key, ref] of refs) if (key.endsWith(`\n${taskName}`)) return ref;
    return undefined;
  };

  const resolveTask = (script: string, taskName: string): TaskRef => {
    const known = findRef(script, taskName);
    if (known && Date.now() - known.at < TASK_REF_TTL_MS) return known;
    refs.clear();
    listTasks(script);
    const found = findRef(script, taskName);
    if (!found) {
      throw new Error(`FILE_NOT_FOUND: Không tìm thấy tác vụ "${taskName}"${script ? ` của "${script}"` : ""}.`);
    }
    return found;
  };

  const taskPath = (ref: TaskRef) => `/tasks/${encodeURIComponent(ref.taskId)}`;

  /** Every change may start, stop or remove a run, so what was known about the tasks is dropped. */
  const change = (method: "POST" | "DELETE", script: string, taskName: string, action = ""): boolean => {
    const ref = lookupOnce(`task:${script}:${taskName}`, () => resolveTask(script, taskName));
    refs.clear();
    assertOk(request(method, withProject(`${taskPath(ref)}${action}`), method === "POST" ? {} : undefined));
    return true;
  };

  const latestRunId = (script: string, taskName: string): string => {
    const ref = resolveTask(script, taskName);
    if (ref.runId) return ref.runId;
    const { data } = assertOk(request("GET", withProject(`${taskPath(ref)}/runs`)));
    const id = Array.isArray(data) ? (data[0] as { id?: unknown } | undefined)?.id : undefined;
    return typeof id === "string" ? id : "";
  };

  return {
    invoke(script, taskName, inputJson, triggerJson) {
      requirePermission();
      return this.execute(script, "start", taskName, inputJson, triggerJson, "", 0);
    },

    /** Returns the task name, which the server picks when the app gave none. */
    execute(script, operation, taskName, inputJson, triggerJson, autoDeleteMode, maxAgeSeconds) {
      requirePermission();
      const payload: Record<string, unknown> = {
        projectId,
        script,
        operation: operation || "start",
        input: inputJson?.trim() ? JSON.parse(inputJson) : {},
      };
      if (taskName && taskName !== "none") payload.taskName = taskName;
      if (triggerJson?.trim()) payload.trigger = JSON.parse(triggerJson);
      if (autoDeleteMode === "true") payload.autoDelete = true;
      else if (autoDeleteMode === "false") payload.autoDelete = false;
      if (maxAgeSeconds > 0) payload.maxAgeSeconds = maxAgeSeconds;

      const { data } = assertOk(request("POST", "/execute", payload));
      const started = (data ?? {}) as { taskId?: unknown; taskName?: unknown; runId?: unknown };
      const name = typeof started.taskName === "string" && started.taskName ? started.taskName : taskName;
      remember(script, name, started.taskId, started.runId);
      return name;
    },

    list(script) {
      requirePermission();
      return listTasks(script).text || "[]";
    },

    get(script, taskName) {
      requirePermission();
      return assertOk(request("GET", withProject(taskPath(resolveTask(script, taskName))))).text || "{}";
    },

    cancel: (script, taskName) => {
      requirePermission();
      return change("POST", script, taskName, "/cancel");
    },
    restart: (script, taskName) => {
      requirePermission();
      return change("POST", script, taskName, "/restart");
    },
    delete: (script, taskName) => {
      requirePermission();
      return change("DELETE", script, taskName);
    },
    enable: (script, taskName) => {
      requirePermission();
      return change("POST", script, taskName, "/enable");
    },
    disable: (script, taskName) => {
      requirePermission();
      return change("POST", script, taskName, "/disable");
    },

    getLogs(script, taskName) {
      requirePermission();
      const runId = latestRunId(script, taskName);
      if (!runId) return "[]";
      return assertOk(request("GET", `/runs/${encodeURIComponent(runId)}/logs`)).text || "[]";
    },

    getHistory(script, taskName) {
      requirePermission();
      return assertOk(request("GET", withProject(`${taskPath(resolveTask(script, taskName))}/runs`))).text || "[]";
    },

    /** The value passed to `setOutput()`, or "" while the latest run has none (unfinished, failed or expired). */
    getOutput(script, taskName) {
      requirePermission();
      const runId = latestRunId(script, taskName);
      if (!runId) return "";
      const res = request("GET", `/runs/${encodeURIComponent(runId)}/output`);
      if (res.status === 404) return "";
      const output = (assertOk(res).data as { output?: unknown } | null)?.output;
      if (output === null || output === undefined) return "";
      return typeof output === "string" ? output : JSON.stringify(output);
    },
  };
}
