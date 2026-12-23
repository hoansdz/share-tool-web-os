import type { AutolangNativeFunc } from "autolang-compiler";
import type { HostAPI } from "../contracts/host-api";
import { SDK_MODULES } from "../worker/engine/autolang/sdk/registry";
import { bindNativeSpecs, type NativeSpec } from "./native-spec";
import { createOsApi, OS_CAPABILITY_SPECS } from "./os-api";
import { TERMINAL_SPECS } from "./terminal-api";
import { UI_SPECS } from "./ui-api";
import { createHandleUiMethods, WidgetHandlePool } from "./widget-handles";

/** Full native capability table shared with QuickJS and `@native(...)` bindings. */
export const OS_SDK_SPECS: readonly NativeSpec[] = [...OS_CAPABILITY_SPECS, ...UI_SPECS, ...TERMINAL_SPECS];

/** JS side of every Autolang `@native`: spec-backed ones, widgets, then each `os/*` module's own. */
export function createOsSdkMethods(
  host: HostAPI,
  pool: WidgetHandlePool = new WidgetHandlePool(),
): Record<string, AutolangNativeFunc> {
  const context = { api: createOsApi(host), host, pool };
  return Object.assign(
    bindNativeSpecs([...OS_CAPABILITY_SPECS, ...TERMINAL_SPECS], host),
    createHandleUiMethods(host, pool),
    ...SDK_MODULES.map((mod) => mod.natives?.(context)),
  );
}
