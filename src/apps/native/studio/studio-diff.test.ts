import { describe, expect, it } from "vitest";
import { computeLineDiff } from "./studio-diff";

describe("computeLineDiff", () => {
  it("reports equal lines when texts match", () => {
    const res = computeLineDiff("a\nb\nc", "a\nb\nc");
    expect(res.added).toBe(0);
    expect(res.removed).toBe(0);
    expect(res.unchanged).toBe(3);
  });

  it("detects added and removed lines accurately", () => {
    const res = computeLineDiff("line1\nold\nline3", "line1\nnew1\nnew2\nline3");
    expect(res.removed).toBe(1);
    expect(res.added).toBe(2);
    expect(res.unchanged).toBe(2);
    expect(res.lines.some((l) => l.kind === "removed" && l.text === "old")).toBe(true);
    expect(res.lines.some((l) => l.kind === "added" && l.text === "new1")).toBe(true);
    expect(res.lines.some((l) => l.kind === "added" && l.text === "new2")).toBe(true);
  });

  it("handles empty inputs", () => {
    const res = computeLineDiff("", "hello\nworld");
    expect(res.added).toBe(2);
    expect(res.removed).toBe(0);
  });
});
