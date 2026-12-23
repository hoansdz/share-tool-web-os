import { defineAutolangModule } from "../define";

export const UI_CALENDAR = defineAutolangModule({
  id: "ui/calendar",
  category: "ui",
  autoImport: false,
  description: "CalendarEvent, Calendar, WeekCalendar, Agenda, TimelineItem, Timeline",
  deps: ["app/core", "os/core"],
  source: `@native("__ui_calendar_event")
fun __ui_calendar_event(id: String, title: String, date: String, time: String, endTime: String, tone: String, description: String): String

@native("__ui_calendar")
fun __ui_calendar(id: String, month: String, selectedDate: String, events: String[], showNavigation: Int, modifier: String): String

@native("__ui_week_calendar")
fun __ui_week_calendar(id: String, weekStart: String, selectedDate: String, events: String[], modifier: String): String

@native("__ui_agenda")
fun __ui_agenda(id: String, items: String[], emptyText: String, modifier: String): String

@native("__ui_timeline_item")
fun __ui_timeline_item(title: String, time: String, description: String, tone: String, id: String): String

@native("__ui_timeline")
fun __ui_timeline(items: String[], modifier: String): String

fun CalendarEvent(
    id: String,
    title: String,
    date: String,
    time: String = "",
    endTime: String = "",
    tone: Tone = Tone.INFO,
    description: String = ""
): String {
    return __ui_calendar_event(id, title, date, time, endTime, __toneStr(tone), description)
}

fun Calendar(
    month: String,
    selectedDate: String = "",
    events: String[] = [],
    onSelectDate: (String) -> Void = __os_noop_str,
    onMonthChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = "",
    showNavigation: Bool = true
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(wid)) {
            __os_event_handled = 1
            onSelectDate(OsUi.value())
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.changed(wid + ":month")) {
            __os_event_handled = 1
            onMonthChange(OsUi.value())
            OsUi.__setSkipAlloc(1)
        }
    }
    val navFlag = if (showNavigation) 1 else 0
    return __ui_calendar(wid, month, selectedDate, events, navFlag, modifier)
}

fun WeekCalendar(
    weekStart: String,
    selectedDate: String = "",
    events: String[] = [],
    onSelectDate: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelectDate(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_week_calendar(wid, weekStart, selectedDate, events, modifier)
}

fun Agenda(
    items: String[],
    emptyText: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_agenda(wid, items, emptyText, modifier)
}

fun TimelineItem(title: String, time: String = "", description: String = "", tone: Tone = Tone.INFO, id: String = ""): String {
    return __ui_timeline_item(title, time, description, __toneStr(tone), id)
}

fun Timeline(items: String[], modifier: String = ""): Widget {
    return __ui_timeline(items, modifier)
}`,
});
