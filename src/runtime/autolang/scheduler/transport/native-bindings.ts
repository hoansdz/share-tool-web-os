import type { AutolangNativeFunc } from "autolang-compiler";

/**
 * Host bridge interface implemented by the WebOS runtime/shell to connect
 * Autolang client native bindings (`__sched_*`) to either the Local Scheduler
 * or the Next.js Scheduler API Gateway (`/api/scheduler/v1/*`).
 */
export interface HostSchedulerBridge {
  invoke(script: string, taskName: string, inputJson: string, triggerJson: string): string;
  execute(
    script: string,
    operation: string,
    taskName: string,
    inputJson: string,
    triggerJson: string,
    autoDeleteMode: string,
    maxAgeSeconds: number,
  ): string;
  list(script: string): string;
  get(script: string, taskName: string): string;
  cancel(script: string, taskName: string): boolean;
  restart(script: string, taskName: string): boolean;
  delete(script: string, taskName: string): boolean;
  enable(script: string, taskName: string): boolean;
  disable(script: string, taskName: string): boolean;
  getLogs(script: string, taskName: string): string;
  getHistory(script: string, taskName: string): string;
  getOutput(script: string, taskName: string): string;
}

/**
 * Builds the complete set of Autolang native bindings for the client scheduler SDK.
 * Safely falls back to empty/false responses when no scheduler bridge is attached.
 */
export function createSchedulerNativeBindings(
  bridge?: HostSchedulerBridge,
): Record<string, AutolangNativeFunc> {
  if (!bridge) {
    return {
      __sched_invoke: () => "",
      __sched_execute: () => "",
      __sched_list: () => "[]",
      __sched_get: () => "",
      __sched_cancel: () => false,
      __sched_restart: () => false,
      __sched_delete: () => false,
      __sched_enable: () => false,
      __sched_disable: () => false,
      __sched_get_logs: () => "[]",
      __sched_get_history: () => "[]",
      __sched_get_output: () => "",
      __sched_json_quote: (v) => JSON.stringify(String(v ?? "")),
    };
  }

  return {
    __sched_invoke: (script, taskName, inputJson, triggerJson) =>
      bridge.invoke(
        String(script ?? ""),
        String(taskName ?? ""),
        String(inputJson ?? "{}"),
        String(triggerJson ?? ""),
      ),
    __sched_execute: (script, operation, taskName, inputJson, triggerJson, autoDeleteMode, maxAgeSeconds) =>
      bridge.execute(
        String(script ?? ""),
        String(operation ?? "start"),
        String(taskName ?? ""),
        String(inputJson ?? "{}"),
        String(triggerJson ?? ""),
        String(autoDeleteMode ?? ""),
        Number(maxAgeSeconds ?? 0) || 0,
      ),
    __sched_list: (script) => bridge.list(String(script ?? "")),
    __sched_get: (script, taskName) => bridge.get(String(script ?? ""), String(taskName ?? "")),
    __sched_cancel: (script, taskName) => bridge.cancel(String(script ?? ""), String(taskName ?? "")),
    __sched_restart: (script, taskName) => bridge.restart(String(script ?? ""), String(taskName ?? "")),
    __sched_delete: (script, taskName) => bridge.delete(String(script ?? ""), String(taskName ?? "")),
    __sched_enable: (script, taskName) => bridge.enable(String(script ?? ""), String(taskName ?? "")),
    __sched_disable: (script, taskName) => bridge.disable(String(script ?? ""), String(taskName ?? "")),
    __sched_get_logs: (script, taskName) => bridge.getLogs(String(script ?? ""), String(taskName ?? "")),
    __sched_get_history: (script, taskName) => bridge.getHistory(String(script ?? ""), String(taskName ?? "")),
    __sched_get_output: (script, taskName) => bridge.getOutput(String(script ?? ""), String(taskName ?? "")),
    __sched_json_quote: (v) => JSON.stringify(String(v ?? "")),
  };
}
