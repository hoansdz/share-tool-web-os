import { AUTOLANG_DESIGN_SYSTEM_SOURCE } from "../../autolang-design-system";
import { sliceBlock, sliceNative } from "../../sdk/source-slice";
import { OS_SDK_SOURCE } from "../../../../../api/os-sdk";
import { AUTOLANG_OS_API_SOURCE } from "../../../../../api/autolang-os-api";

export function dsBlock(header: string): string {
  return sliceBlock(AUTOLANG_DESIGN_SYSTEM_SOURCE, header);
}

export function dsEnum(name: string): string {
  return sliceBlock(AUTOLANG_DESIGN_SYSTEM_SOURCE, `enum ${name} {`);
}

export function dsFun(name: string): string {
  return sliceBlock(AUTOLANG_DESIGN_SYSTEM_SOURCE, `fun ${name}(`);
}

export function osEnum(name: string): string {
  return sliceBlock(AUTOLANG_OS_API_SOURCE, `enum ${name} {`);
}

export function osFun(name: string): string {
  return sliceBlock(AUTOLANG_OS_API_SOURCE, `fun ${name}(`);
}

export function sdkNative(name: string): string {
  return sliceNative(name, OS_SDK_SOURCE);
}

export function uiNative(name: string): string {
  return sliceNative(name, AUTOLANG_OS_API_SOURCE);
}
