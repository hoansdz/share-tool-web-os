import { describe, expect, it } from "vitest";
import { parseManifest } from "./manifest";
import type { WorkerToShell } from "./messages";
import { validateUiJson, validateUiSchema, type UISchema } from "./ui";
import { applyUIPatch, diffUISchema } from "./ui-patch";
import { WorkerHostAPI } from "../worker/host/WorkerHostAPI";

function buildLargeSchema(activeValue: string, itemsCount = 30): UISchema {
  const children = Array.from({ length: itemsCount }, (_, idx) => ({
    type: "text" as const,
    variant: "body" as const,
    value: idx === 22 ? activeValue : `Dòng dữ liệu ổn định số ${idx}`,
  }));
  return {
    root: {
      type: "column",
      gap: 10,
      children: [
        { type: "text", variant: "h1", value: "Báo cáo tồn kho" },
        {
          type: "card",
          title: "Danh sách mặt hàng",
          children,
        },
      ],
    },
  };
}

describe("Incremental UI Schema Diff & Patch", () => {
  it("produces minimal patches with structural sharing and >80% payload reduction", () => {
    const prev = buildLargeSchema("Số lượng: 10");
    const next = buildLargeSchema("Số lượng: 11");
    const fullSizeBytes = JSON.stringify(next).length;

    const patch = diffUISchema(prev, next, { fullSizeBytes });
    expect(patch).not.toBeNull();
    if (!patch) return;

    expect(patch.ops).toEqual([
      {
        op: "set",
        path: ["children", 1, "children", 22, "value"],
        value: "Số lượng: 11",
      },
    ]);
    expect(JSON.stringify(patch).length).toBeLessThan(fullSizeBytes * 0.2);

    const patched = applyUIPatch(prev, patch);
    expect(validateUiSchema(patched).ok).toBe(true);
    expect(patched).toEqual(next);

    // Structural sharing: untouched header node keeps identical reference
    if (prev.root.type === "column" && patched.root.type === "column") {
      expect(patched.root.children[0]).toBe(prev.root.children[0]);
      const prevCard = prev.root.children[1];
      const nextCard = patched.root.children[1];
      if (prevCard.type === "card" && nextCard.type === "card") {
        expect(nextCard.children[0]).toBe(prevCard.children[0]);
        expect(nextCard.children[22]).not.toBe(prevCard.children[22]);
      }
    }
  });

  it("falls back to full render (null) when root type changes or patch exceeds threshold", () => {
    const prev: UISchema = { root: { type: "column", children: [{ type: "text", value: "A" }] } };
    const next: UISchema = { root: { type: "row", children: [{ type: "text", value: "A" }] } };
    expect(diffUISchema(prev, next)).toBeNull();

    const small = buildLargeSchema("A", 2);
    const smallChanged = buildLargeSchema("B", 2);
    expect(diffUISchema(small, smallChanged, { maxPatchRatio: 0.01, fullSizeBytes: 100 })).toBeNull();
  });

  it("streams initial ui.render followed by ui.patch via WorkerHostAPI when incrementalUi is enabled", async () => {
    const messages: WorkerToShell[] = [];
    const manifest = parseManifest({
      id: "inc-ui",
      name: "Incremental UI",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "autolang",
      permissions: { ui: true, notifications: false },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3000 },
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    });

    const host = new WorkerHostAPI({
      instanceId: "inc-1",
      userId: "user-1",
      manifest,
      incrementalUi: true,
      post: (msg) => messages.push(msg),
    });
    await host.init();

    const first = buildLargeSchema("Bước 1");
    const second = buildLargeSchema("Bước 2");
    host.ui.render(JSON.stringify(first));
    host.ui.render(JSON.stringify(second));

    const uiMessages = messages.filter((m) => m.kind === "ui.render" || m.kind === "ui.patch");
    expect(uiMessages).toHaveLength(2);
    expect(uiMessages[0].kind).toBe("ui.render");
    expect(uiMessages[1].kind).toBe("ui.patch");

    if (uiMessages[0].kind === "ui.render" && uiMessages[1].kind === "ui.patch") {
      const base = validateUiJson(uiMessages[0].schemaJson);
      expect(base.ok).toBe(true);
      if (base.ok) {
        const applied = applyUIPatch(base.schema, uiMessages[1].patch);
        expect(applied).toEqual(second);
      }
    }
  });
});
