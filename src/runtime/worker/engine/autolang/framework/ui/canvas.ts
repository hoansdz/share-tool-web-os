import { joinParts } from "../../sdk/source-slice";
import { dsFun, uiNative } from "./ui-slice";

export const UI_CANVAS_SOURCE = joinParts(
  uiNative("__ui_canvas"),
  dsFun("Canvas"),
);
