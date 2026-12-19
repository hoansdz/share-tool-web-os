import { joinParts, sliceOsClass } from "./source-slice";

export const OS_ENV_SOURCE = joinParts(
  sliceOsClass("OsEnv"),
  sliceOsClass("OsAuth"),
);
