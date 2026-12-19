import { joinParts, sliceEnum, sliceFun, sliceOsClass } from "./source-slice";

export const OS_SCHEDULE_SOURCE = joinParts(
  sliceEnum("TaskAction"),
  sliceFun("__taskActionStr"),
  sliceOsClass("OsSchedule"),
);
