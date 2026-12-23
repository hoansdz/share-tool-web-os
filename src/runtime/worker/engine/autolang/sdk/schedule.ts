import { asNumber, asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_SCHEDULE = defineAutolangModule({
  id: "os/schedule",
  category: "os",
  autoImport: false,
  description: "Lịch nhắc việc và hàng đợi tác vụ Edge Function: OsSchedule, TaskAction",
  deps: ["os/core"],
  services: {
    OsSchedule: "Lên lịch nhắc việc định kỳ hoặc tác vụ nền.",
  },
  source: `enum TaskAction {
    NOTIFY,
    WEBHOOK,
    TELEGRAM
}

fun __taskActionStr(action: TaskAction): String {
    return when (action) {
        TaskAction.WEBHOOK -> "webhook"
        TaskAction.TELEGRAM -> "telegram"
        else -> "notify"
    }
}

@no_constructor
class OsSchedule {
    @native("__os_oop_schedule_set")
    static fun set(id: String, title: String, atTime: String, repeatMinutes: Int = 0, message: String = ""): Bool

    @native("__os_oop_schedule_enqueue")
    static fun __enqueueRaw(
        id: String,
        title: String,
        atTime: String,
        repeatMinutes: Int,
        message: String,
        actionType: String,
        targetUrl: String,
        payloadJson: String
    ): Bool

    static fun enqueue(
        id: String,
        title: String,
        atTime: String,
        repeatMinutes: Int = 0,
        message: String = "",
        action: TaskAction = TaskAction.NOTIFY,
        targetUrl: String = "",
        payloadJson: String = ""
    ): Bool {
        return OsSchedule.__enqueueRaw(
            id,
            title,
            atTime,
            repeatMinutes,
            message,
            __taskActionStr(action),
            targetUrl,
            payloadJson
        )
    }

    @native("__os_oop_schedule_cancel")
    static fun cancel(id: String): Void

    @native("__os_oop_schedule_run_now")
    static fun runNow(id: String): Bool

    @native("__os_oop_schedule_get")
    static fun get(id: String): String

    @native("__os_oop_schedule_list_json")
    static fun listJson(): String
}`,
  natives: ({ api }) => ({
    __os_oop_schedule_set: (id, title, atTime, repeatMinutes, message) =>
      api.schedule.set(
        asString(id),
        asString(title),
        asString(atTime),
        asNumber(repeatMinutes),
        asString(message),
      ),
    __os_oop_schedule_enqueue: (id, title, atTime, repeatMinutes, message, actionType, targetUrl, payloadJson) =>
      api.schedule.enqueue(
        asString(id),
        asString(title),
        asString(atTime),
        asNumber(repeatMinutes),
        asString(message),
        asString(actionType) as "notify" | "webhook" | "telegram",
        asString(targetUrl),
        asString(payloadJson),
      ),
    __os_oop_schedule_cancel: (id) => {
      api.schedule.cancel(asString(id));
    },
    __os_oop_schedule_run_now: (id) => api.schedule.runNow(asString(id)),
    __os_oop_schedule_get: (id) => {
      const item = api.schedule.get(asString(id));
      return item ? JSON.stringify(item) : "";
    },
    __os_oop_schedule_list_json: () => api.schedule.listJson(),
  }),
});
