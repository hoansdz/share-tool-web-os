import type { AutolangNativeFunc } from "autolang-compiler";

/**
 * Server-side static service `OsTask`.
 * Registered ONLY in the `schedule` compiler target (never in `client` or `shared`).
 */
export const OS_TASK_SERVER_SDK_SOURCE = `
@native("__task_get_id")
fun __task_get_id(): String

@native("__task_get_name")
fun __task_get_name(): String

@native("__task_get_run_id")
fun __task_get_run_id(): String

@native("__task_now_ms")
fun __task_now_ms(): Int

@native("__task_now_iso")
fun __task_now_iso(): String

@native("__task_log")
fun __task_log(message: String): Void

@native("__task_set_message")
fun __task_set_message(message: String): Void

@native("__task_set_progress")
fun __task_set_progress(percent: Int): Void

@native("__task_is_cancelled")
fun __task_is_cancelled(): Bool

@native("__task_fail")
fun __task_fail(message: String): Void

@native("__task_get_checkpoint")
fun __task_get_checkpoint(): String

@native("__task_set_checkpoint")
fun __task_set_checkpoint(data: String): Void

@native("__task_get_input_json")
fun __task_get_input_json(): String

@native("__task_set_output_json")
fun __task_set_output_json(outputJson: String): Void

@native("__task_json_quote")
fun __task_json_quote(value: String): String

@native("__task_parent_id")
fun __task_parent_id(): String

@native("__task_root_id")
fun __task_root_id(): String

@native("__task_spawn")
fun __task_spawn(scriptName: String, inputJson: String, childKey: String): String

@native("__task_wait")
fun __task_wait(childId: String): String

@native("__task_wait_all")
fun __task_wait_all(): String

@native("__task_wait_any")
fun __task_wait_any(): String

@native("__task_children")
fun __task_children(): String

@native("__task_result")
fun __task_result(childId: String): String

@native("__task_cancel_child")
fun __task_cancel_child(childId: String): Bool

@native("__task_retry_child")
fun __task_retry_child(childId: String): String

@no_constructor
class OsTask {
    static fun getId(): String {
        return __task_get_id()
    }
    static fun getName(): String {
        return __task_get_name()
    }
    static fun getRunId(): String {
        return __task_get_run_id()
    }
    static fun now(): Int {
        return __task_now_ms()
    }
    static fun iso(): String {
        return __task_now_iso()
    }
    static fun parentId(): String {
        return __task_parent_id()
    }
    static fun rootId(): String {
        return __task_root_id()
    }
    static fun log(message: String): Void {
        __task_log(message)
    }
    static fun setMessage(message: String): Void {
        __task_set_message(message)
    }
    static fun setProgress(percent: Int): Void {
        __task_set_progress(percent)
    }
    static fun isCancelled(): Bool {
        return __task_is_cancelled()
    }
    static fun fail(message: String): Void {
        __task_fail(message)
    }
    static fun getCheckpoint(): String {
        return __task_get_checkpoint()
    }
    static fun setCheckpoint(data: String): Void {
        __task_set_checkpoint(data)
    }
    static fun spawn(scriptName: String, inputJson: String = "{}", childKey: String = ""): String {
        return __task_spawn(scriptName, inputJson, childKey)
    }
    static fun wait(childId: String): String {
        return __task_wait(childId)
    }
    static fun waitAll(): String {
        return __task_wait_all()
    }
    static fun waitAny(): String {
        return __task_wait_any()
    }
    static fun children(): String {
        return __task_children()
    }
    static fun result(childId: String): String {
        return __task_result(childId)
    }
    static fun cancelChild(childId: String): Bool {
        return __task_cancel_child(childId)
    }
    static fun retryChild(childId: String): String {
        return __task_retry_child(childId)
    }
}
`;

export interface ServerTaskRuntimeBindings {
  getId: () => string;
  getName: () => string;
  getRunId: () => string;
  log: (message: string) => void;
  setMessage: (message: string) => void;
  setProgress: (percent: number) => void;
  isCancelled: () => boolean;
  fail: (message: string) => void;
  getCheckpoint: () => string;
  setCheckpoint: (data: string) => void;
  getInputJson: () => string;
  setOutputJson: (outputJson: string) => void;
}

export function createServerTaskNativeMethods(
  bindings: ServerTaskRuntimeBindings,
): Record<string, AutolangNativeFunc> {
  return {
    __task_get_id: () => bindings.getId(),
    __task_get_name: () => bindings.getName(),
    __task_get_run_id: () => bindings.getRunId(),
    __task_now_ms: () => Date.now(),
    __task_now_iso: () => new Date().toISOString(),
    __task_log: (msg) => {
      bindings.log(String(msg ?? ""));
      return undefined;
    },
    __task_set_message: (msg) => {
      bindings.setMessage(String(msg ?? ""));
      return undefined;
    },
    __task_set_progress: (pct) => {
      bindings.setProgress(Math.max(0, Math.min(100, Math.round(Number(pct ?? 0)))));
      return undefined;
    },
    __task_is_cancelled: () => bindings.isCancelled(),
    __task_fail: (msg) => {
      bindings.fail(String(msg ?? "Task failed"));
      return undefined;
    },
    __task_get_checkpoint: () => bindings.getCheckpoint(),
    __task_set_checkpoint: (data) => {
      bindings.setCheckpoint(String(data ?? ""));
      return undefined;
    },
    __task_get_input_json: () => bindings.getInputJson(),
    __task_set_output_json: (json) => {
      bindings.setOutputJson(String(json ?? "{}"));
      return undefined;
    },
    __task_json_quote: (v) => JSON.stringify(String(v ?? "")),
    __task_parent_id: () => "",
    __task_root_id: () => bindings.getRunId(),
    __task_spawn: () => "",
    __task_wait: () => "DONE",
    __task_wait_all: () => "DONE",
    __task_wait_any: () => "DONE",
    __task_children: () => "[]",
    __task_result: () => "{}",
    __task_cancel_child: () => false,
    __task_retry_child: () => "",
  };
}

export function createServerTaskStubs(): Record<string, AutolangNativeFunc> {
  return createServerTaskNativeMethods({
    getId: () => "stub-task-id",
    getName: () => "stub-task",
    getRunId: () => "stub-run-id",
    log: () => {},
    setMessage: () => {},
    setProgress: () => {},
    isCancelled: () => false,
    fail: () => {},
    getCheckpoint: () => "",
    setCheckpoint: () => {},
    getInputJson: () => "{}",
    setOutputJson: () => {},
  });
}
