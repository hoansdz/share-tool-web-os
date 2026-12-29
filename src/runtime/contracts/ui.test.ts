import { describe, expect, it } from "vitest";
import { UI_MAX_JSON_BYTES, UI_MAX_NODES, toolEventSchema, validateUiJson } from "./ui";

const valid = JSON.stringify({
  root: {
    type: "column",
    children: [
      { type: "text", value: "Hello", variant: "h1" },
      { type: "button", id: "save", label: "Lưu" },
    ],
  },
});

describe("validateUiJson", () => {
  it("accepts a well formed schema", () => {
    const result = validateUiJson(valid);
    expect(result.ok).toBe(true);
  });

  it("rejects non-strings and broken JSON", () => {
    expect(validateUiJson({ root: {} }).ok).toBe(false);
    expect(validateUiJson("{oops").ok).toBe(false);
  });

  it("rejects unknown node types and missing ids", () => {
    expect(validateUiJson(JSON.stringify({ root: { type: "iframe", src: "https://x" } })).ok).toBe(false);
    expect(validateUiJson(JSON.stringify({ root: { type: "button", label: "no id" } })).ok).toBe(false);
  });

  it("adjusts empty or overlong display text instead of rejecting the window", () => {
    const raw = {
      root: {
        type: "column",
        children: [
          { type: "switch", id: "s", label: "", checked: true },
          { type: "badge", label: "x".repeat(500) },
        ],
      },
    };
    const result = validateUiJson(JSON.stringify(raw));
    if (!result.ok) throw new Error(result.error);
    expect(result.repairs).toHaveLength(2);
    const [toggle, badge] = (result.schema.root as unknown as { children: { label: string }[] }).children;
    expect(toggle.label).toBe(" ");
    expect(badge.label.endsWith("…")).toBe(true);
    // Repairing twice gives the same tree, so patches computed on it stay valid.
    expect(validateUiJson(JSON.stringify(result.schema))).toEqual({ ok: true, schema: result.schema });
  });

  it("does not adjust ids, user input or a schema with another error", () => {
    const ok = (node: unknown) => validateUiJson(JSON.stringify({ root: node })).ok;
    expect(ok({ type: "switch", id: "", label: "x", checked: true })).toBe(false);
    expect(ok({ type: "input", id: "i", label: "x", value: "a".repeat(200_000) })).toBe(false);
    expect(ok({ type: "switch", id: "s", label: "", checked: "yes" })).toBe(false);
  });

  it("rejects schemas over the size limit", () => {
    const huge = JSON.stringify({ root: { type: "text", value: "a".repeat(UI_MAX_JSON_BYTES) } });
    expect(validateUiJson(huge).ok).toBe(false);
  });

  it("rejects schemas with too many nodes", () => {
    const children = Array.from({ length: UI_MAX_NODES + 10 }, () => ({ type: "text", value: "x" }));
    expect(validateUiJson(JSON.stringify({ root: { type: "column", children } })).ok).toBe(false);
  });

  it("rejects deeply nested schemas", () => {
    let node: unknown = { type: "text", value: "leaf" };
    for (let i = 0; i < 40; i += 1) node = { type: "column", children: [node] };
    expect(validateUiJson(JSON.stringify({ root: node })).ok).toBe(false);
  });

  it("rejects out of range field values", () => {
    expect(validateUiJson(JSON.stringify({ root: { type: "progress", value: 42 } })).ok).toBe(false);
    expect(validateUiJson(JSON.stringify({ root: { type: "badge", label: "x", tone: "critical" } })).ok).toBe(false);
  });

  it("accepts layout modifiers and rejects unbounded ones", () => {
    const withModifier = (modifier: unknown) =>
      validateUiJson(JSON.stringify({ root: { type: "text", value: "x", modifier } })).ok;

    expect(withModifier({ padding: 8, fill: 1, width: 200, rounded: 999, align: "center" })).toBe(true);
    expect(withModifier({})).toBe(true);
    expect(withModifier({ padding: 900 })).toBe(false);
    expect(withModifier({ fill: 40 })).toBe(false);
    expect(withModifier({ rounded: -4 })).toBe(false);
    expect(withModifier({ align: "diagonal" })).toBe(false);
    expect(withModifier({ background: "url(https://example.com)" })).toBe(false);
    expect(withModifier({ textAlign: "diagonal" })).toBe(false);
    expect(withModifier({ opacity: 1.5 })).toBe(false);
    expect(withModifier({ borderColor: "#12" })).toBe(false);
  });

  it("validates webview URLs and contextMenu items", () => {
    expect(
      validateUiJson(
        JSON.stringify({
          root: {
            type: "webview",
            url: "https://example.com",
            title: "Example",
            height: 420,
            contextMenu: [{ id: "reload", label: "Tải lại" }],
          },
        }),
      ).ok,
    ).toBe(true);

    expect(
      validateUiJson(
        JSON.stringify({
          root: { type: "webview", url: "javascript:alert(1)" },
        }),
      ).ok,
    ).toBe(false);

    expect(
      toolEventSchema.safeParse({ type: "contextmenu", nodeId: "delete", value: "0", seq: 1 }).success,
    ).toBe(true);
    expect(
      toolEventSchema.safeParse({ type: "resize", nodeId: "window", value: '{"width":800,"height":600}', seq: 2 }).success,
    ).toBe(true);

    expect(
      validateUiJson(
        JSON.stringify({
          root: {
            type: "grid",
            columns: 2,
            children: [
              {
                type: "collapsible",
                title: "Mục",
                children: [
                  {
                    type: "list",
                    id: "lazy",
                    lazy: true,
                    pageSize: 30,
                    searchable: true,
                    items: [{ id: "a", title: "Alpha", subtitle: "Chi tiết", badge: "OK", tone: "info" }],
                  },
                ],
              },
              {
                type: "scroll",
                height: 220,
                children: [{ type: "text", value: "Cuộn" }],
              },
            ],
          },
        }),
      ).ok,
    ).toBe(true);
  });

  it("validates filepicker nodes and bounds", () => {
    const picker = (overrides: Record<string, unknown> = {}) =>
      validateUiJson(
        JSON.stringify({
          root: {
            type: "filepicker",
            id: "pick",
            label: "Chọn tệp",
            value: "Documents/a.txt",
            mode: "dir",
            startDir: "Documents",
            placeholder: "Chọn",
            height: 360,
            emptyText: "Trống",
            ...overrides,
          },
        }),
      ).ok;

    expect(picker()).toBe(true);
    expect(picker({ id: undefined })).toBe(false);
    expect(picker({ height: 100 })).toBe(false);
    expect(picker({ height: 1000 })).toBe(false);
    expect(picker({ mode: "symlink" })).toBe(false);
    expect(picker({ value: "x".repeat(513) })).toBe(false);
  });
});
