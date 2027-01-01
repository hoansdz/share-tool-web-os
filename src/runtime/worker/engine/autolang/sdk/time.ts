import { asNumber, asString } from "../../../../api/native-spec";
import { defineAutolangModule } from "../framework/define";

export const OS_TIME = defineAutolangModule({
  id: "os/time",
  category: "os",
  autoImport: true,
  description: "Thời gian và hẹn giờ: OsTime, OsTimer",
  deps: ["os/core"],
  services: {
    OsTime: "Làm việc với thời gian và ngày giờ địa phương.",
    OsTimer: "Hẹn giờ một lần hoặc lặp lại; kết quả về onTimer(id).",
  },
  source: `@no_constructor
class OsTime {
    @native("__os_oop_time_now")
    static fun now(): Int

    @native("__os_oop_time_iso")
    static fun iso(): String

    @native("__os_oop_time_local")
    static fun local(): String

    @native("__os_oop_time_add_minutes")
    static fun addMinutes(base: String = "", minutes: Int = 0): String

    @native("__os_oop_time_add_minutes_or_null")
    static fun addMinutesOrNull(base: String = "", minutes: Int = 0): String?

    @native("__os_oop_time_diff_minutes")
    static fun diffMinutes(target: String): Int

    @native("__os_oop_time_diff_minutes_or_null")
    static fun diffMinutesOrNull(target: String): Int?

    @native("__os_oop_time_add_days")
    static fun addDays(base: String = "", days: Int = 0): String

    @native("__os_oop_time_add_days_or_null")
    static fun addDaysOrNull(base: String = "", days: Int = 0): String?

    @native("__os_oop_time_diff_days")
    static fun diffDays(target: String): Int

    @native("__os_oop_time_diff_days_or_null")
    static fun diffDaysOrNull(target: String): Int?

    @native("__os_oop_time_format")
    static fun format(ms: Int, pattern: String = "local"): String

    @native("__os_oop_time_is_valid")
    static fun isValid(dateStr: String): Bool
}

@no_constructor
class OsTimer {
    @native("__os_oop_timer_set_timeout")
    static fun setTimeout(id: String, delayMs: Int): Bool

    @native("__os_oop_timer_set_interval")
    static fun setInterval(id: String, intervalMs: Int): Bool

    @native("__os_oop_timer_cancel")
    static fun cancel(id: String): Void

    @native("__os_oop_timer_cancel_all")
    static fun cancelAll(): Void
}`,
  natives: ({ api, host }) => ({
    // OsTime
    __os_oop_time_now: () => Math.trunc(api.time.now()),
    __os_oop_time_iso: () => api.time.iso(),
    __os_oop_time_local: () => api.time.local(),
    __os_oop_time_add_minutes: (base, minutes) => api.time.addMinutes(asString(base), asNumber(minutes)),
    __os_oop_time_add_minutes_or_null: (base, minutes) => api.time.addMinutesOrNull(asString(base), asNumber(minutes)),
    __os_oop_time_diff_minutes: (target) => api.time.diffMinutes(asString(target)),
    __os_oop_time_diff_minutes_or_null: (target) => api.time.diffMinutesOrNull(asString(target)),
    __os_oop_time_add_days: (base, days) => api.time.addDays(asString(base), asNumber(days)),
    __os_oop_time_add_days_or_null: (base, days) => api.time.addDaysOrNull(asString(base), asNumber(days)),
    __os_oop_time_diff_days: (target) => api.time.diffDays(asString(target)),
    __os_oop_time_diff_days_or_null: (target) => api.time.diffDaysOrNull(asString(target)),
    __os_oop_time_format: (ms, pattern) => api.time.format(asNumber(ms), asString(pattern || "local")),
    __os_oop_time_is_valid: (dateStr) => api.time.isValid(asString(dateStr)),

    // OsTimer
    __os_oop_timer_set_timeout: (id, delayMs) => host.timer?.setTimeout(asString(id), asNumber(delayMs)) ?? false,
    __os_oop_timer_set_interval: (id, intervalMs) => host.timer?.setInterval(asString(id), asNumber(intervalMs)) ?? false,
    __os_oop_timer_cancel: (id) => {
      host.timer?.cancel(asString(id));
    },
    __os_oop_timer_cancel_all: () => {
      host.timer?.cancelAll();
    },
  }),
});
