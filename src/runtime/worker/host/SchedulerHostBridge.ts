import type { HostSchedulerBridge } from "../../autolang/scheduler/transport/native-bindings";

export interface SchedulerHostBridgeOptions {
  projectId: string;
  gatewayBaseUrl?: string;
  timeoutMs?: number;
}

function syncRequest(
  method: "GET" | "POST" | "DELETE",
  url: string,
  body?: unknown,
  timeoutMs = 15_000,
): { ok: boolean; status: number; text: string; data: unknown } {
  if (typeof XMLHttpRequest === "undefined") {
    throw new Error("STORAGE_UNAVAILABLE: Môi trường thực thi không hỗ trợ XMLHttpRequest đồng bộ.");
  }
  const xhr = new XMLHttpRequest();
  xhr.open(method, url, false);
  xhr.setRequestHeader("Accept", "application/json");
  if (body !== undefined) {
    xhr.setRequestHeader("Content-Type", "application/json");
  }
  try {
    xhr.send(body !== undefined ? JSON.stringify(body) : null);
  } catch (err) {
    throw new Error(
      `STORAGE_UNAVAILABLE: Không thể kết nối tới Scheduler Gateway (${err instanceof Error ? err.message : String(err)}).`,
    );
  }

  const text = xhr.responseText ?? "";
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  // Timeout note: sync XHR in browsers ignores xhr.timeout, so gateway enforces server-side timeout.
  void timeoutMs;
  if (xhr.status === 0) {
    throw new Error("STORAGE_UNAVAILABLE: Mất kết nối tới Scheduler Gateway.");
  }
  if (xhr.status === 504) {
    throw new Error("REQUEST_TIMEOUT: Dịch vụ Scheduler phản hồi quá chậm.");
  }
  return { ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text, data };
}

function extractError(data: unknown, status: number): string {
  if (data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string") {
    return (data as { error: string }).error;
  }
  return `HTTP ${status}`;
}

/**
 * Worker-side Scheduler Host Bridge forwarding synchronous Autolang VM calls
 * (`__sched_*`) through the Next.js `/api/scheduler/v1/*` gateway.
 * Never embeds or exposes `SCHEDULER_API_TOKEN` in the worker or client.
 */
export function createSchedulerHostBridge(options: SchedulerHostBridgeOptions): HostSchedulerBridge {
  const baseUrl = (options.gatewayBaseUrl ?? "/api/scheduler").replace(/\/+$/, "");
  const projectId = options.projectId;
  const timeoutMs = options.timeoutMs ?? 20_000;

  const resolveTaskId = (script: string, taskName: string): string => {
    const qs = new URLSearchParams({ projectId });
    if (script) qs.set("script", script);
    const res = syncRequest("GET", `${baseUrl}/v1/tasks?${qs.toString()}`, undefined, timeoutMs);
    if (!res.ok) {
      throw new Error(extractError(res.data, res.status));
    }
    const items = Array.isArray(res.data) ? res.data : [];
    const found = items.find(
      (item: Record<string, unknown>) =>
        item &&
        String(item.taskName ?? "") === taskName &&
        (!script || String(item.scriptName ?? "") === script),
    ) as Record<string, unknown> | undefined;
    if (!found || typeof found.id !== "string") {
      throw new Error(`FILE_NOT_FOUND: Không tìm thấy tác vụ "${taskName}"${script ? ` của "${script}"` : ""}.`);
    }
    return found.id;
  };

  return {
    invoke(script, taskName, inputJson, triggerJson) {
      return this.execute(script, "start", taskName, inputJson, triggerJson, "", 0);
    },

    execute(script, operation, taskName, inputJson, triggerJson, autoDeleteMode, maxAgeSeconds) {
      let input: Record<string, unknown> = {};
      if (inputJson && inputJson.trim()) {
        input = JSON.parse(inputJson) as Record<string, unknown>;
      }
      let trigger: Record<string, unknown> | undefined;
      if (triggerJson && triggerJson.trim()) {
        trigger = JSON.parse(triggerJson) as Record<string, unknown>;
      }
      const payload: Record<string, unknown> = {
        projectId,
        script,
        operation: operation || "start",
        input,
      };
      if (taskName && taskName !== "none") payload.taskName = taskName;
      if (trigger) payload.trigger = trigger;
      if (autoDeleteMode === "true") payload.autoDelete = true;
      else if (autoDeleteMode === "false") payload.autoDelete = false;
      if (maxAgeSeconds > 0) payload.maxAgeSeconds = maxAgeSeconds;

      const res = syncRequest("POST", `${baseUrl}/v1/execute`, payload, timeoutMs);
      if (!res.ok) {
        throw new Error(extractError(res.data, res.status));
      }
      return res.text || "{}";
    },

    list(script) {
      const qs = new URLSearchParams({ projectId });
      if (script) qs.set("script", script);
      const res = syncRequest("GET", `${baseUrl}/v1/tasks?${qs.toString()}`, undefined, timeoutMs);
      if (!res.ok) {
        throw new Error(extractError(res.data, res.status));
      }
      return res.text || "[]";
    },

    get(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const res = syncRequest("GET", `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, undefined, timeoutMs);
      if (!res.ok) {
        throw new Error(extractError(res.data, res.status));
      }
      return res.text || "{}";
    },

    cancel(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const res = syncRequest("POST", `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/cancel`, {}, timeoutMs);
      if (!res.ok) throw new Error(extractError(res.data, res.status));
      return true;
    },

    restart(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const res = syncRequest("POST", `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/restart`, {}, timeoutMs);
      if (!res.ok) throw new Error(extractError(res.data, res.status));
      return true;
    },

    delete(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const res = syncRequest("DELETE", `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, undefined, timeoutMs);
      if (!res.ok) throw new Error(extractError(res.data, res.status));
      return true;
    },

    enable(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const res = syncRequest("POST", `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/enable`, {}, timeoutMs);
      if (!res.ok) throw new Error(extractError(res.data, res.status));
      return true;
    },

    disable(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const res = syncRequest("POST", `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/disable`, {}, timeoutMs);
      if (!res.ok) throw new Error(extractError(res.data, res.status));
      return true;
    },

    getLogs(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const runsRes = syncRequest(
        "GET",
        `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/runs`,
        undefined,
        timeoutMs,
      );
      if (!runsRes.ok) throw new Error(extractError(runsRes.data, runsRes.status));
      const runs = Array.isArray(runsRes.data) ? (runsRes.data as Array<{ id?: string }>) : [];
      if (runs.length === 0 || !runs[0].id) return "[]";
      const logsRes = syncRequest(
        "GET",
        `${baseUrl}/v1/runs/${encodeURIComponent(runs[0].id)}/logs`,
        undefined,
        timeoutMs,
      );
      if (!logsRes.ok) throw new Error(extractError(logsRes.data, logsRes.status));
      return logsRes.text || "[]";
    },

    getHistory(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const res = syncRequest(
        "GET",
        `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/runs`,
        undefined,
        timeoutMs,
      );
      if (!res.ok) throw new Error(extractError(res.data, res.status));
      return res.text || "[]";
    },

    getOutput(script, taskName) {
      const taskId = resolveTaskId(script, taskName);
      const runsRes = syncRequest(
        "GET",
        `${baseUrl}/v1/tasks/${encodeURIComponent(taskId)}/runs`,
        undefined,
        timeoutMs,
      );
      if (!runsRes.ok) throw new Error(extractError(runsRes.data, runsRes.status));
      const runs = Array.isArray(runsRes.data) ? (runsRes.data as Array<{ id?: string }>) : [];
      if (runs.length === 0 || !runs[0].id) return "";
      const outRes = syncRequest(
        "GET",
        `${baseUrl}/v1/runs/${encodeURIComponent(runs[0].id)}/output`,
        undefined,
        timeoutMs,
      );
      if (!outRes.ok) throw new Error(extractError(outRes.data, outRes.status));
      return outRes.text || "";
    },
  };
}
