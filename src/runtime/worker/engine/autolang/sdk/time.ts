import { joinParts, sliceOsClass } from "./source-slice";

export const OS_TIME_SOURCE = joinParts(
  sliceOsClass("OsTime"),
  sliceOsClass("OsTimer"),
);
