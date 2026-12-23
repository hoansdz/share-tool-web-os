import { renderNativeDeclaration, type NativeSpec } from "../../../../api/native-spec";
import { OS_CAPABILITY_SPECS } from "../../../../api/os-api";
import { TERMINAL_SPECS } from "../../../../api/terminal-api";
import { COMPOSE_UI_SPECS, UI_SPECS } from "../../../../api/ui-api";
import { extractNativeNames, type AutolangModuleDef } from "./types";

/**
 * Declare one Autolang module. A module file holds everything about it: import
 * path, description, Autolang source and, for `os/*`, the JS side of its natives.
 * Adding it to a registry makes it available to the runtime, App Studio and MCP.
 */
export function defineAutolangModule(def: Omit<AutolangModuleDef, "nativeNames">): AutolangModuleDef {
  const source = def.source.trim();
  return { ...def, source, nativeNames: extractNativeNames(source) };
}

/** Join Autolang source fragments, one blank line apart. */
export function joinParts(...parts: string[]): string {
  return parts.filter((part) => part.trim() !== "").join("\n\n");
}

/** Autolang name -> spec. Widgets keep their name; `os_*` / `ui_*` specs become internal `__` functions. */
const SPECS = new Map<string, NativeSpec>([
  ...[...OS_CAPABILITY_SPECS, ...UI_SPECS, ...TERMINAL_SPECS]
    .filter((spec) => /^(?:os|ui)_/.test(spec.name))
    .map((spec) => [`__${spec.name}`, spec] as const),
  ...COMPOSE_UI_SPECS.map((spec) => [spec.name, spec] as const),
]);

/** Render `@native` declarations for natives whose signature lives in a spec table shared with QuickJS. */
export function specNatives(...names: string[]): string {
  return joinParts(
    ...names.map((name) => {
      const spec = SPECS.get(name);
      if (!spec) throw new Error(`Autolang module uses unknown native spec "${name}"`);
      return renderNativeDeclaration(spec, name);
    }),
  );
}
