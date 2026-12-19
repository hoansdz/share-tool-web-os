import type { AutolangNativeFunc } from "autolang-compiler";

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
  /** Native function names owned by this module (filtered from the full native map). */
  readonly nativeNames?: readonly string[];
}

export function extractNativeNames(source: string): string[] {
  return [...new Set([...source.matchAll(/@native\("([^"]+)"\)/g)].map((m) => m[1]))];
}

export function pickNativeMethods(
  allMethods: Record<string, AutolangNativeFunc>,
  nativeNames: readonly string[],
): Record<string, AutolangNativeFunc> {
  const out: Record<string, AutolangNativeFunc> = {};
  for (const name of nativeNames) {
    if (name in allMethods) {
      out[name] = allMethods[name];
    }
  }
  return out;
}
