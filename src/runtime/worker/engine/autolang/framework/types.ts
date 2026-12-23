import type { AutolangNativeFunc } from "autolang-compiler";
import type { OsApi } from "../../../../api/os-api";
import type { WidgetHandlePool } from "../../../../api/widget-handles";
import type { HostAPI } from "../../../../contracts/host-api";

/** What a module's natives may use. `api` validates and coerces; prefer it to the raw `host`. */
export interface AutolangNativeContext {
  readonly api: OsApi;
  readonly host: HostAPI;
  readonly pool: WidgetHandlePool;
}

export interface AutolangModuleDef {
  /** Import path used in `@import("...")`, e.g. `"os/core"` or `"ui/navigation"`. */
  readonly id: string;
  /** Default modules are registered with `autoImport: true`. */
  readonly autoImport: boolean;
  /** Short Vietnamese description for docs, autocomplete, and MCP. */
  readonly description: string;
  /** Category grouping for Module Registry consumers. */
  readonly category: "app" | "ui" | "os";
  /** Module IDs that must be registered before this module. */
  readonly deps: readonly string[];
  /** Autolang source code for this module. */
  readonly source: string;
  /** One-line description of each `Os*` class, used by completion and hover. */
  readonly services?: Readonly<Record<string, string>>;
  /** JS implementation of this module's `@native` functions, keyed by native name. */
  readonly natives?: (context: AutolangNativeContext) => Record<string, AutolangNativeFunc>;
  /** Native function names owned by this module (derived from `source`). */
  readonly nativeNames: readonly string[];
}

export function extractNativeNames(source: string): string[] {
  return [...new Set([...source.matchAll(/@native\("([^"]+)"\)/g)].map((m) => m[1]))];
}

export function pickNativeMethods(
  allMethods: Record<string, AutolangNativeFunc>,
  mod: AutolangModuleDef,
): Record<string, AutolangNativeFunc> {
  const out: Record<string, AutolangNativeFunc> = {};
  for (const name of mod.nativeNames) {
    const method = allMethods[name];
    if (!method) throw new Error(`Autolang module "${mod.id}" declares native "${name}" without a binding`);
    out[name] = method;
  }
  return out;
}
