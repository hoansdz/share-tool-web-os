import { joinParts, sliceDto, sliceFun, sliceOsClass } from "./source-slice";

export const OS_STORAGE_SOURCE = joinParts(
  `@import("std/json")`,
  sliceDto("FsEntry"),
  sliceFun("__cloneFsEntries"),
  sliceOsClass("OsData"),
  sliceOsClass("OsPreferences"),
);
