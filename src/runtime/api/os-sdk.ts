import { TERMINAL_SPECS } from "./terminal-api";
import type { AutolangNativeFunc } from "autolang-compiler";
import type { HostAPI } from "../contracts/host-api";
import { AUTOLANG_OS_API_SOURCE, createAutolangOsMethods } from "./autolang-os-api";
import { bindNativeSpecs, renderNativeDeclaration, type NativeSpec } from "./native-spec";
import { OS_CAPABILITY_SPECS } from "./os-api";
import { COMPOSE_UI_SPECS, UI_SPECS } from "./ui-api";
import { createHandleUiMethods, WidgetHandlePool } from "./widget-handles";

const INTERNAL_UI_PRIMITIVES = new Set([
  "ui_button",
  "ui_input",
  "ui_textarea",
  "ui_select",
  "ui_checkbox",
  "ui_code_editor",
  "ui_tabs",
  "ui_tab_matched",
  "ui_tree",
  "ui_lazy_list",
  "ui_modal",
  "ui_menu_item",
  "ui_badge",
  "ui_stat",
  "ui_alert",
  "ui_list_item",
  "ui_title",
  "ui_heading",
  "ui_tree_node",
  "ui_image",
  "ui_file_picker",
  "ui_collapsible",
]);

const INTERNAL_SAVEABLE_NAMES = new Set([
  "os_restore_int",
  "os_restore_string",
  "os_restore_boolean",
  "os_restore_double",
  "os_save_int",
  "os_save_string",
  "os_save_boolean",
  "os_save_double",
]);

/** Compose names the Autolang framework defines itself (with callbacks or extra parameters) or replaces. */
const HIDDEN_COMPOSE_NAMES = new Set([
  "Title",
  "Heading",
  "Row",
  "Column",
  "Card",
  "CardSub",
  "Toolbar",
  "StatusBar",
  "Modifier",
  "Badge",
  "Stat",
  "Alert",
  "ListItem",
  "Split",
  "TreeNode",
  "Image",
  "FilePicker",
  "Collapsible",
  "Clicked",
  "Changed",
  "RightClicked",
  "Resized",
  "ViewportWidth",
  "ViewportHeight",
  "Value",
  "EventNode",
  "EventType",
]);

/** Full native capability table shared with QuickJS and `@native(...)` bindings. */
export const OS_SDK_SPECS: readonly NativeSpec[] = [...OS_CAPABILITY_SPECS, ...UI_SPECS, ...TERMINAL_SPECS];

const autolangDeclarations: string[] = [
  "// Generated from src/runtime/api — do not edit by hand.",
  ...TERMINAL_SPECS.map((spec) => renderNativeDeclaration(spec, `__${spec.name}`)),
  ...OS_CAPABILITY_SPECS.filter((spec) => INTERNAL_SAVEABLE_NAMES.has(spec.name)).map((spec) =>
    renderNativeDeclaration(spec, `__${spec.name}`),
  ),
  ...UI_SPECS.filter((spec) => INTERNAL_UI_PRIMITIVES.has(spec.name)).map((spec) =>
    renderNativeDeclaration(spec, `__${spec.name}`),
  ),
  ...COMPOSE_UI_SPECS.filter((spec) => !HIDDEN_COMPOSE_NAMES.has(spec.name)).map((spec) =>
    renderNativeDeclaration(spec),
  ),
];

export const OS_SDK_SOURCE = `${autolangDeclarations.join("\n\n")}\n\n${AUTOLANG_OS_API_SOURCE}`;

export function createOsSdkMethods(
  host: HostAPI,
  pool: WidgetHandlePool = new WidgetHandlePool(),
): Record<string, AutolangNativeFunc> {
  return {
    ...bindNativeSpecs([...OS_CAPABILITY_SPECS, ...TERMINAL_SPECS], host),
    ...createHandleUiMethods(host, pool),
    ...createAutolangOsMethods(host, pool),
  };
}
