import { joinParts } from "../../sdk/source-slice";
import { dsFun, uiNative } from "./ui-slice";

export const UI_CALENDAR_SOURCE = joinParts(
  uiNative("__ui_calendar_event"),
  uiNative("__ui_calendar"),
  uiNative("__ui_week_calendar"),
  uiNative("__ui_agenda"),
  uiNative("__ui_timeline_item"),
  uiNative("__ui_timeline"),
  dsFun("CalendarEvent"),
  dsFun("Calendar"),
  dsFun("WeekCalendar"),
  dsFun("Agenda"),
  dsFun("TimelineItem"),
  dsFun("Timeline"),
);
