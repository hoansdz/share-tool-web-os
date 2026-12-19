import { joinParts } from "../sdk/source-slice";
import { FRAMEWORK_LIFECYCLE_SOURCE } from "./lifecycle";
import { FRAMEWORK_SAVEABLE_SOURCE } from "./saveable";

export const FRAMEWORK_CORE_SOURCE = joinParts(
  FRAMEWORK_SAVEABLE_SOURCE,
  FRAMEWORK_LIFECYCLE_SOURCE,
);
