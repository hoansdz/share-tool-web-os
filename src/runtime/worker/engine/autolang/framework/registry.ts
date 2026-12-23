import { SDK_MODULES } from "../sdk/registry";
import { APP_CORE } from "./core";
import { APP_TERMINAL } from "./terminal";
import type { AutolangModuleDef } from "./types";
import { UI_BASIC } from "./ui/basic";
import { UI_CALENDAR } from "./ui/calendar";
import { UI_CANVAS } from "./ui/canvas";
import { UI_CHART } from "./ui/chart";
import { UI_DATA } from "./ui/data";
import { UI_EDITOR } from "./ui/editor";
import { UI_FORMS } from "./ui/forms";
import { UI_INPUT } from "./ui/input";
import { UI_LAYOUT } from "./ui/layout";
import { UI_MEDIA } from "./ui/media";
import { UI_NAVIGATION } from "./ui/navigation";
import { UI_OVERLAY } from "./ui/overlay";

/** Every `app/*` and `ui/*` module. To add one: write its file with `defineAutolangModule`, then list it here. */
export const FRAMEWORK_MODULES: readonly AutolangModuleDef[] = [
  APP_CORE,
  UI_BASIC,
  UI_LAYOUT,
  UI_INPUT,
  APP_TERMINAL,
  UI_NAVIGATION,
  UI_FORMS,
  UI_DATA,
  UI_OVERLAY,
  UI_EDITOR,
  UI_CALENDAR,
  UI_CHART,
  UI_CANVAS,
  UI_MEDIA,
];

/** Unified registry shared across compiler, autocomplete, docs, and MCP. */
export const ALL_AUTOLANG_MODULES: readonly AutolangModuleDef[] = [
  ...SDK_MODULES.filter((m) => m.autoImport),
  ...FRAMEWORK_MODULES.filter((m) => m.autoImport),
  ...SDK_MODULES.filter((m) => !m.autoImport),
  ...FRAMEWORK_MODULES.filter((m) => !m.autoImport),
];

export const DEFAULT_AUTOLANG_MODULE_IDS: readonly string[] = ALL_AUTOLANG_MODULES
  .filter((m) => m.autoImport)
  .map((m) => m.id);

export const SPECIALIZED_AUTOLANG_MODULE_IDS: readonly string[] = ALL_AUTOLANG_MODULES
  .filter((m) => !m.autoImport)
  .map((m) => m.id);

export function getAutolangModule(id: string): AutolangModuleDef | undefined {
  return ALL_AUTOLANG_MODULES.find((m) => m.id === id);
}

/** One-line description of every `Os*` service, shown by completion and hover. */
export const AUTOLANG_SERVICE_DOCS: Readonly<Record<string, string>> = Object.assign(
  {},
  ...ALL_AUTOLANG_MODULES.map((m) => m.services ?? {}),
);

/** Combined source of all modules (used by docs/LSP metadata indexers and MCP resource). */
export function buildAllModulesSourceText(): string {
  return ALL_AUTOLANG_MODULES.map((m) => `// === module: ${m.id} (autoImport=${m.autoImport}) ===\n${m.source}`).join("\n\n");
}
