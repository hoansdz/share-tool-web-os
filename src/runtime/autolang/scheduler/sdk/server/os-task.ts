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
