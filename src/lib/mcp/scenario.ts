import { z } from "zod";
import type { UISchema, ToolEvent } from "@/runtime/contracts/ui";

const str = z.string().min(1).max(512);
const selector = z.object({
  nodeId: str.optional(), label: str.optional(), widget: str.optional(),
}).strict().refine(s => s.nodeId || s.label || s.widget, "Specify nodeId, label or widget");
export const stepSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["click","change","contextmenu"]), target: selector, value: z.string().optional() }).strict(),
  z.object({ action: z.literal("assert_ui"), target: selector, field: str.optional(),
    equals: z.union([z.string(),z.number(),z.boolean()]).optional(), contains: str.optional() }).strict(),
  z.object({ action: z.literal("assert_file"), path: str, equals: z.string() }).strict(),
  z.object({ action: z.literal("restart") }).strict(),
]);
export const stepsSchema = z.array(stepSchema).min(1).max(50);
export type Step = z.infer<typeof stepSchema>;
type Node = Record<string, unknown>;

/** Overlays the renderer draws only while `open` is true. */
const OVERLAYS = new Set(["modal","drawer","bottomsheet","sidesheet","confirmdialog","snackbar"]);
const CHILD_KEYS = ["child","first","second","content","topBar","body","bottomBar","desktop"];
const CHILD_LIST_KEYS = ["children","actions","footer","sidebarFooter","trailingActions"];
/** Row menus send the row's own id, which the caller passes as `value`. */
const ROW_MENU_OWNERS = new Set(["list","table","tree","filepicker"]);

const CLICKABLE = new Set([
  "button","iconbutton","fab","splitbutton","dropdownbutton","actionmenu","link","chip","tag",
  "tab","tabs","tree","list","virtuallist","table","datagrid","collapsible","modal",
  "sidebar","navigationrail","bottomnavigation","adaptivescaffold","menubar","breadcrumb","stepper",
  "calendar","weekcalendar","agenda","kanban","snackbar",
]);
const EDITABLE = new Set([
  "input","textarea","codeeditor","richtexteditor","select","checkbox","switch","togglebutton","slider","radiogroup",
  "filepicker","filedropzone","searchbar","autocomplete","combobox","multiselect","taginput","colorpicker",
  "daterangepicker","rating","segmentedcontrol","pagination","datagrid","calendarmonth",
]);
const BOOLEAN_CONTROLS = new Set(["checkbox","switch","togglebutton","popover"]);

function asNodes(value: unknown): Node[] {
  return Array.isArray(value) ? value.filter((item): item is Node => !!item && typeof item === "object") : [];
}

/** Buttons the renderer draws for a widget under an id that is not the widget's own. */
function builtInControls(node: Node): Node[] {
  const out: Node[] = [];
  const button = (id: unknown, label: unknown, value = "") => {
    if (typeof id === "string" && id) out.push({ type: "button", id, label, eventValue: value });
  };
  if (OVERLAYS.has(String(node.type))) button(node.closeId, "Đóng");
  switch (node.type) {
    case "list": case "virtuallist":
      for (const row of asNodes(node.items)) button(row.clickId, row.title, String(row.id ?? ""));
      break;
    case "appbar": button(node.backId, "Quay lại"); button(node.menuId, "Menu"); break;
    case "confirmdialog":
      button(node.cancelId, node.cancelLabel ?? "Hủy", "cancel");
      button(node.confirmId, node.confirmLabel ?? "Xác nhận", "confirm");
      break;
    case "emptystate": if (node.actionLabel) button(node.actionId, node.actionLabel); break;
    case "banner":
      if (node.actionLabel) button(node.actionId, node.actionLabel);
      button(node.dismissId, "Ẩn thông báo");
      break;
    case "chip": if (node.id && node.removable) button(node.id + ":remove", "Xóa " + String(node.label), String(node.label)); break;
    case "searchbar": if (node.shortcut) button(node.id + ":shortcut", node.shortcut); break;
    case "calendar": out.push({ type: "calendarmonth", id: node.id + ":month", value: node.month }); break;
    case "tabs":
      if (node.closable) for (const tab of asNodes(node.tabs)) {
        out.push({ type: "tabclose", id: node.id + ":close", label: "Đóng " + String(tab.label), eventValue: tab.id });
      }
      break;
  }
  return out;
}

/**
 * Widgets on screen. Collapsible and popover content counts too: the user opens
 * those without an app event, so no test step could reveal it.
 */
export function visibleNodes(ui: UISchema): Node[] {
  const nodes: Node[] = [];
  function walk(node: Node) {
    if (OVERLAYS.has(String(node.type)) && !node.open) return;
    nodes.push(node, ...builtInControls(node));
    for (const tab of asNodes(node.tabs)) nodes.push({ ...tab, type: "tab" });
    for (const key of CHILD_KEYS) if (node[key]) {
      const child = node[key] as Node;
      // The field's label is what a user sees next to its unlabelled control.
      walk(node.type === "formfield" && !child.label ? { ...child, label: node.label } : child);
    }
    for (const key of CHILD_LIST_KEYS) for (const child of asNodes(node[key])) walk(child);
  }
  walk(ui.root as Node);
  return nodes;
}

function menuItems(nodes: Node[]): Node[] {
  return nodes.flatMap(node => asNodes(node.contextMenu).map(item => ({
    type: "menuitem", id: item.id, label: item.label,
    eventValue: ROW_MENU_OWNERS.has(String(node.type)) ? "" : node.id ?? "",
  })));
}

function supports(node: Node, action: string): boolean {
  if (typeof node.id !== "string") return false;
  const type = String(node.type);
  if (action === "click") return CLICKABLE.has(type) || type === "tabclose" || Boolean(node.clickable);
  if (action === "change") return EDITABLE.has(type) || (type === "popover" && Boolean(node.notify));
  return true;
}

function findTarget(ui: UISchema, step: Extract<Step, { target: unknown }>): Node {
  const target = step.target;
  const matches = (n: Node) =>
    (!target.nodeId || n.id === target.nodeId) && (!target.widget || n.type === target.widget) &&
    (!target.label || n.label === target.label || n.title === target.label);
  const nodes = visibleNodes(ui);
  let found = nodes.filter(matches);
  if (found.length === 0 && step.action === "contextmenu") found = menuItems(nodes).filter(matches);
  if (found.length > 1) {
    // A label shared with a wrapper or caption means the control that can take the step.
    const narrowed = found.filter(n => step.action === "assert_ui" ? n.type !== "formfield" : supports(n, step.action));
    if (narrowed.length > 0) found = narrowed;
  }
  if (found.length !== 1) throw new Error("Expected one visible match for " + JSON.stringify(target) + ", got " + found.length);
  return found[0];
}

export function resolveStep(ui: UISchema, step: Step, seq: number, read: (path: string) => string): ToolEvent | null {
  if (step.action === "restart") throw new Error("Restart must be handled by the host");
  if (step.action === "assert_file") {
    const actual = read(step.path);
    if (actual !== step.equals) throw new Error("File mismatch " + step.path + ": expected " +
      JSON.stringify(step.equals.slice(0,300)) + ", actual " + JSON.stringify(actual.slice(0,300)));
    return null;
  }
  const node = findTarget(ui, step);
  if (step.action === "assert_ui") {
    if (step.field || step.equals !== undefined || step.contains !== undefined) {
      const field = step.field ?? "value";
      const actual = node[field];
      if (!Object.hasOwn(node, field) || (step.equals !== undefined && actual !== step.equals) ||
          (step.contains !== undefined && !((typeof actual === "string" || Array.isArray(actual)) && actual.includes(step.contains)))) {
        throw new Error("UI mismatch " + field + ": expected " + JSON.stringify(step.equals ?? step.contains)?.slice(0,300) +
          ", actual " + (JSON.stringify(actual)?.slice(0,300) ?? "missing"));
      }
    }
    return null;
  }
  if (typeof node.id !== "string" || node.disabled || node.readOnly) throw new Error("Control cannot receive this event");
  if (step.action === "click" && !supports(node, "click")) throw new Error("Control does not support click");
  if (step.action === "change" && (step.value === undefined || !supports(node, "change"))) {
    throw new Error("change requires an editable control and a value");
  }
  let value = step.value ?? (node.type === "tab" ? node.id : String(node.eventValue ?? ""));
  if (step.action === "change" && BOOLEAN_CONTROLS.has(String(node.type))) {
    // The SDK reads anything but "1" as off, so "true" would silently switch the control off.
    if (value === "true") value = "1";
    else if (value === "false") value = "0";
    if (value !== "1" && value !== "0") throw new Error('This control takes "1" (on) or "0" (off)');
  }
  return { type: step.action, nodeId: node.id, value, seq };
}
