import { joinParts, sliceDto, sliceOsClass } from "./source-slice";

export const OS_EDITOR_SOURCE = joinParts(
  sliceDto("TextStats"),
  sliceDto("ReplaceResult"),
  sliceOsClass("OsEditor"),
  sliceOsClass("OsFormat"),
  sliceOsClass("OsText"),
);
