import { joinParts, sliceDto, sliceOsClass } from "./source-slice";

export const OS_DB_SOURCE = joinParts(
  sliceDto("DbPage"),
  sliceOsClass("OsDb"),
);
