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

export function visibleNodes(ui: UISchema): Node[] {
  const nodes: Node[] = [];
  function walk(node: Node) {
    if (node.type === "modal" && !node.open) return;
    nodes.push(node);
    if (node.type === "collapsible" && node.defaultOpen === false) return;
    if (Array.isArray(node.tabs)) for (const tab of node.tabs) nodes.push({ ...tab, type: "tab" });
    for (const key of ["first","second","content","topBar","body","bottomBar"]) {
      if (node[key]) walk(node[key] as Node);
    }
    if (Array.isArray(node.children)) for (const child of node.children) walk(child);
  }
  walk(ui.root as Node);
  return nodes;
}

export function resolveStep(ui: UISchema, step: Step, seq: number, read: (path: string) => string): ToolEvent | null {
  if (step.action === "restart") throw new Error("Restart must be handled by the host");
  if (step.action === "assert_file") {
    const actual = read(step.path);
    if (actual !== step.equals) throw new Error("File mismatch " + step.path + ": expected " +
      JSON.stringify(step.equals.slice(0,300)) + ", actual " + JSON.stringify(actual.slice(0,300)));
    return null;
  }
  const target = step.target;
  const found = visibleNodes(ui).filter(n =>
    (!target.nodeId || n.id === target.nodeId) && (!target.widget || n.type === target.widget) &&
    (!target.label || n.label === target.label || n.title === target.label));
  if (found.length !== 1) throw new Error("Expected one visible match for " + JSON.stringify(target) + ", got " + found.length);
  const node = found[0];
  if (step.action === "assert_ui") {
    if (step.field || step.equals !== undefined || step.contains !== undefined) {
      const field = step.field ?? "value";
      const actual = node[field];
      if (!Object.hasOwn(node, field) || (step.equals !== undefined && actual !== step.equals) ||
          (step.contains !== undefined && (typeof actual !== "string" || !actual.includes(step.contains)))) {
        throw new Error("UI mismatch " + field + ": expected " + JSON.stringify(step.equals ?? step.contains)?.slice(0,300) +
          ", actual " + (JSON.stringify(actual)?.slice(0,300) ?? "missing"));
      }
    }
    return null;
  }
  if (typeof node.id !== "string" || node.disabled || node.readOnly) throw new Error("Control cannot receive this event");
  if (step.action === "click" && !["button","tab","tabs","tree","list","table","collapsible","modal"].includes(String(node.type)))
    throw new Error("Control does not support click");
  if (step.action === "change" && (step.value === undefined || !["input","textarea","codeeditor","select","checkbox","filepicker"].includes(String(node.type)))) {
    throw new Error("change requires an editable control and a value");
  }
  return { type: step.action, nodeId: node.id, value: step.value ?? (node.type === "tab" ? node.id : ""), seq };
}
