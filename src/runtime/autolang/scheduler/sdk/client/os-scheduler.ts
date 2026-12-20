import type { AutolangNativeFunc } from "autolang-compiler";

/**
 * Client-side static service `OsScheduler` and `ScheduleTrigger` helper.
 * Registered ONLY in the `client` compiler target (never in `schedule` or `shared`).
 */
export const OS_SCHEDULER_CLIENT_SDK_SOURCE = `
@native("__sched_invoke")
fun __sched_invoke(script: String, taskName: String, inputJson: String, triggerJson: String): String

@native("__sched_execute")
fun __sched_execute(script: String, operation: String, taskName: String, inputJson: String, triggerJson: String, autoDeleteMode: String, maxAgeSeconds: Int): String

@native("__sched_list")
fun __sched_list(script: String): String

@native("__sched_get")
fun __sched_get(script: String, taskName: String): String

@native("__sched_cancel")
fun __sched_cancel(script: String, taskName: String): Bool

@native("__sched_restart")
fun __sched_restart(script: String, taskName: String): Bool

@native("__sched_delete")
fun __sched_delete(script: String, taskName: String): Bool

@native("__sched_enable")
fun __sched_enable(script: String, taskName: String): Bool

@native("__sched_disable")
fun __sched_disable(script: String, taskName: String): Bool

@native("__sched_get_logs")
fun __sched_get_logs(script: String, taskName: String): String

@native("__sched_get_history")
fun __sched_get_history(script: String, taskName: String): String

@native("__sched_get_output")
fun __sched_get_output(script: String, taskName: String): String

@native("__sched_json_quote")
fun __sched_json_quote(value: String): String

@no_constructor
class ScheduleTrigger {
    static fun immediate(): String {
        return "{\\"type\\":\\"immediate\\"}"
    }
    static fun delay(seconds: Int): String {
        return "{\\"type\\":\\"delay\\",\\"delaySeconds\\":" + seconds.toString() + "}"
    }
    static fun at(isoTime: String): String {
        return "{\\"type\\":\\"at\\",\\"runAt\\":" + __sched_json_quote(isoTime) + "}"
    }
    static fun interval(seconds: Int): String {
        return "{\\"type\\":\\"interval\\",\\"intervalSeconds\\":" + seconds.toString() + "}"
    }
    static fun cron(expression: String, timezone: String = "UTC"): String {
        return "{\\"type\\":\\"cron\\",\\"cron\\":" + __sched_json_quote(expression) + ",\\"timezone\\":" + __sched_json_quote(timezone) + "}"
    }
}

@no_constructor
class OsScheduler {
    static fun list(script: String = ""): String {
        return __sched_list(script)
    }
    static fun get(script: String, taskName: String): String {
        return __sched_get(script, taskName)
    }
    static fun cancel(script: String, taskName: String): Bool {
        return __sched_cancel(script, taskName)
    }
    static fun restart(script: String, taskName: String): Bool {
        return __sched_restart(script, taskName)
    }
    static fun delete(script: String, taskName: String): Bool {
        return __sched_delete(script, taskName)
    }
    static fun enable(script: String, taskName: String): Bool {
        return __sched_enable(script, taskName)
    }
    static fun disable(script: String, taskName: String): Bool {
        return __sched_disable(script, taskName)
    }
    static fun getLogs(script: String, taskName: String): String {
        return __sched_get_logs(script, taskName)
    }
    static fun getHistory(script: String, taskName: String): String {
        return __sched_get_history(script, taskName)
    }
    static fun getOutput(script: String, taskName: String): String {
        return __sched_get_output(script, taskName)
    }
}
`;

export function createClientSchedulerStubs(): Record<string, AutolangNativeFunc> {
  return {
    __sched_invoke: () => "stub-task-id",
    __sched_execute: (_script, _op, taskName) => String(taskName || "none1"),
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
