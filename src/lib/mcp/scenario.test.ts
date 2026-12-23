import { describe, expect, it } from "vitest";
import type { UISchema } from "@/runtime/contracts/ui";
import { resolveStep, stepsSchema, visibleNodes } from "./scenario";

const ui = (...children: unknown[]) => ({ root: { type: "column", children } }) as unknown as UISchema;
const run = (schema: UISchema, step: Record<string, unknown>) =>
  resolveStep(schema, stepsSchema.parse([step])[0], 1, () => "");

describe("MCP UI steps", () => {
  it("finds widgets in every child slot", () => {
    const schema = ui(
      { type: "tooltip", text: "t", child: { type: "button", id: "tip", label: "Tip" } },
      { type: "section", actions: [{ type: "button", id: "act", label: "Act" }], children: [] },
      { type: "modal", id: "m", open: true, children: [], footer: [{ type: "button", id: "ok", label: "OK" }] },
      { type: "responsivelayout", desktop: { type: "text", id: "wide" }, mobile: { type: "text", id: "small" } },
    );
    const ids = visibleNodes(schema).map((node) => node.id);
    expect(ids).toEqual(expect.arrayContaining(["tip", "act", "ok", "wide"]));
    expect(ids).not.toContain("small");
  });

  it("hides closed overlays and offers the buttons of open ones", () => {
    const dialog = { type: "confirmdialog", id: "d", confirmId: "yes", cancelId: "no", confirmLabel: "Xóa" };
    const step = { action: "click", target: { label: "Xóa" } };
    expect(() => run(ui({ ...dialog, open: false }), step)).toThrow("got 0");
    expect(run(ui({ ...dialog, open: true }), step)).toMatchObject({ type: "click", nodeId: "yes", value: "confirm" });
  });

  it("reaches a control through its form field label", () => {
    const schema = ui({ type: "formfield", label: "Tên", child: { type: "input", id: "name", value: "" } });
    expect(run(schema, { action: "change", target: { label: "Tên" }, value: "An" }))
      .toMatchObject({ type: "change", nodeId: "name", value: "An" });
  });

  it("sends the on/off value that the SDK reads", () => {
    const schema = ui({ type: "switch", id: "s", label: "Bật", checked: false });
    const target = { label: "Bật" };
    expect(run(schema, { action: "change", target, value: "true" })).toMatchObject({ value: "1" });
    expect(run(schema, { action: "change", target, value: "false" })).toMatchObject({ value: "0" });
    expect(() => run(schema, { action: "change", target, value: "yes" })).toThrow("1");
  });

  it("still refuses text as a click target and ambiguous labels", () => {
    expect(() => run(ui({ type: "text", id: "t", label: "A" }), { action: "click", target: { label: "A" } })).toThrow("does not support");
    const twin = (id: string) => ({ type: "button", id, label: "A" });
    expect(() => run(ui(twin("a"), twin("b")), { action: "click", target: { label: "A" } })).toThrow("got 2");
  });
});
