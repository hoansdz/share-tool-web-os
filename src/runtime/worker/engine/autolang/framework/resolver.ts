import type { ACompiler, AutolangNativeFunc } from "autolang-compiler";
import { ALL_AUTOLANG_MODULES } from "./registry";
import { pickNativeMethods, type AutolangModuleDef } from "./types";

const MODULE_MAP = new Map<string, AutolangModuleDef>(
  ALL_AUTOLANG_MODULES.map((m) => [m.id, m]),
);

const FORBIDDEN_IMPORTS = new Set(["app/all"]);
const IMPORT_RE = /@import\(\s*"([^"]+)"\s*\)/g;

/** Extract explicit `@import("...")` module IDs from source code. */
export function extractImports(source: string): string[] {
  const out: string[] = [];
  IMPORT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMPORT_RE.exec(source)) !== null) {
    out.push(match[1]);
  }
  return out;
}

/**
 * Topologically sort modules so every dependency is registered before its dependents,
 * and every module is processed exactly once.
 */
export function resolveOrderedModules(modules: readonly AutolangModuleDef[] = ALL_AUTOLANG_MODULES): AutolangModuleDef[] {
  const ordered: AutolangModuleDef[] = [];
  const state = new Map<string, "visiting" | "done">();

  const visit = (mod: AutolangModuleDef) => {
    const cur = state.get(mod.id);
    if (cur === "done") return;
    if (cur === "visiting") {
      throw new Error(`Circular Autolang module dependency detected involving "${mod.id}"`);
    }
    state.set(mod.id, "visiting");
    for (const depId of mod.deps) {
      const dep = MODULE_MAP.get(depId);
      if (dep) visit(dep);
    }
    state.set(mod.id, "done");
    ordered.push(mod);
  };

  for (const mod of modules) {
    visit(mod);
  }
  return ordered;
}

/** Check user source files for forbidden module imports like `@import("app/all")`. */
export function validateModuleImports(sources: readonly string[]): string | null {
  for (const src of sources) {
    for (const imp of extractImports(src)) {
      if (FORBIDDEN_IMPORTS.has(imp)) {
        return `Module "${imp}" không tồn tại. Hãy import trực tiếp từng module chuyên dụng cần dùng.`;
      }
    }
  }
  return null;
}

/**
 * Register the entire modular Autolang runtime on an `ACompiler` instance.
 * - Default modules (`app/core`, `ui/basic`, `ui/layout`, `ui/input`, `os/core`,
 *   `os/storage`, `os/time`, `os/theme`) are registered with `autoImport: true`.
 * - Specialized modules are registered with `autoImport: false` and require
 *   explicit `@import("...")`.
 * - Each module receives only the native function bindings it owns.
 */
export function registerAutolangModules(
  compiler: ACompiler,
  allNativeMethods: Record<string, AutolangNativeFunc> | "checkOnly",
): void {
  const ordered = resolveOrderedModules(ALL_AUTOLANG_MODULES);
  const registered = new Set<string>();

  for (const mod of ordered) {
    if (registered.has(mod.id)) continue;
    registered.add(mod.id);
    if (allNativeMethods === "checkOnly") {
      compiler.registerBuiltInLibrary(mod.id, mod.source, { autoImport: mod.autoImport, checkOnly: true });
      continue;
    }
    const methods =
      mod.nativeNames && mod.nativeNames.length > 0
        ? pickNativeMethods(allNativeMethods, mod.nativeNames)
        : undefined;
    compiler.registerBuiltInLibrary(
      mod.id,
      mod.source,
      { autoImport: mod.autoImport },
      methods && Object.keys(methods).length > 0 ? methods : undefined,
    );
  }
}
