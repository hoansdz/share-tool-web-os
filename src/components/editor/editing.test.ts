import { describe, expect, it } from "vitest";
import { applyEnterEdit, applyTabEdit, detectIndentUnit, EditHistoryStore } from "./editing";

describe("editor editing helpers", () => {
  it("detects indent unit from document content with language defaults", () => {
    expect(detectIndentUnit("fun main() {}\n", "atl")).toBe("    ");
    expect(detectIndentUnit("const x = 1;\n", "ts")).toBe("  ");
    expect(detectIndentUnit("fun a() {\n    val x = 1\n}\n", "ts")).toBe("    ");
    expect(detectIndentUnit("function a() {\n  return 1\n}\n", "atl")).toBe("  ");
    expect(detectIndentUnit("fun a() {\n\tval x = 1\n}\n", "atl")).toBe("\t");
  });

  it("inserts one indent on single caret Tab and outdents on Shift+Tab", () => {
    const tabRes = applyTabEdit("abc", 1, 1, "    ", false);
    expect(tabRes).toEqual({ text: "a    bc", selectionStart: 5, selectionEnd: 5 });

    const shiftRes = applyTabEdit("    abc", 6, 6, "    ", true);
    expect(shiftRes).toEqual({ text: "abc", selectionStart: 2, selectionEnd: 2 });

    const partialShift = applyTabEdit("  abc", 4, 4, "    ", true);
    expect(partialShift).toEqual({ text: "abc", selectionStart: 2, selectionEnd: 2 });
  });

  it("indents and outdents multi-line selections without deleting text", () => {
    const src = "line1\nline2\nline3";
    const indented = applyTabEdit(src, 0, 11, "  ", false);
    expect(indented.text).toBe("  line1\n  line2\nline3");
    expect(indented.selectionStart).toBe(0);
    expect(indented.selectionEnd).toBe(15);

    const outdented = applyTabEdit(indented.text, indented.selectionStart, indented.selectionEnd, "  ", true);
    expect(outdented.text).toBe(src);
    expect(outdented.selectionStart).toBe(0);
    expect(outdented.selectionEnd).toBe(11);
  });

  it("does not indent a final line whose selection ends at column 1", () => {
    const src = "line1\nline2\nline3";
    // Selection "line1\nline2\n" ends right after the second newline (offset 12)
    const indented = applyTabEdit(src, 0, 12, "  ", false);
    expect(indented.text).toBe("  line1\n  line2\nline3");
    expect(indented.selectionStart).toBe(0);
    expect(indented.selectionEnd).toBe(16);
  });

  it("handles smart Enter indentation and splits {|} over three lines", () => {
    const keepIndent = applyEnterEdit("    val x = 1", 13, 13, "    ");
    expect(keepIndent.text).toBe("    val x = 1\n    ");
    expect(keepIndent.selectionStart).toBe(18);

    const afterOpen = applyEnterEdit("    fun run() {", 15, 15, "    ");
    expect(afterOpen.text).toBe("    fun run() {\n        ");
    expect(afterOpen.selectionStart).toBe(24);

    const afterBracket = applyEnterEdit("  val items = [", 15, 15, "  ");
    expect(afterBracket.text).toBe("  val items = [\n    ");
    expect(afterBracket.selectionStart).toBe(20);

    const afterParen = applyEnterEdit("  foo(", 6, 6, "  ");
    expect(afterParen.text).toBe("  foo(\n    ");
    expect(afterParen.selectionStart).toBe(11);

    const splitBraces = applyEnterEdit("  if (ok) {}", 11, 11, "  ");
    expect(splitBraces.text).toBe("  if (ok) {\n    \n  }");
    expect(splitBraces.selectionStart).toBe(16);
    expect(splitBraces.selectionEnd).toBe(16);
  });
});

describe("EditHistoryStore", () => {
  const at = (text: string) => ({ text, start: 0, end: 0 });

  it("records text replaced from outside the editor as one undo step", () => {
    const history = new EditHistoryStore("a.atl");
    history.load("a.atl", "replaced", { text: "original", start: 3, end: 3 });
    expect(history.undoStack).toEqual([{ text: "original", start: 3, end: 3 }]);
    history.load("a.atl", "replaced", at("replaced"));
    expect(history.undoStack).toHaveLength(1);
  });

  it("keeps each file's history when switching tabs", () => {
    const history = new EditHistoryStore("a.atl");
    history.push(at("a0"));
    history.load("b.atl", "b1", at("a1"));
    expect(history.undoStack).toEqual([]);
    history.push(at("b1"));
    history.load("a.atl", "a1", at("b2"));
    expect(history.undoStack).toEqual([at("a0")]);
  });

  it("records changes made to a file while another tab was open", () => {
    const history = new EditHistoryStore("a.atl");
    history.load("b.atl", "b1", at("a1"));
    history.load("a.atl", "a renamed", at("b1"));
    expect(history.undoStack).toEqual([at("a1")]);
  });

  it("never undoes to the blank editor shown while a file loads", () => {
    const history = new EditHistoryStore("a.atl");
    history.load("a.atl", "loaded", at(""));
    expect(history.undoStack).toEqual([]);
  });
});
