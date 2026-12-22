import { describe, expect, it } from "vitest";
import { applyTabEdit } from "./editing";
import {
  detectLineEnding,
  fromEditorText,
  toEditorOffset,
  toEditorRanges,
  toEditorText,
  toFileOffset,
} from "./line-endings";

describe("line endings", () => {
  const file = "one\r\ntwo\r\nthree\r\n";

  it("keeps the line ending of a Windows file through an edit", () => {
    const shown = toEditorText(file);
    // The caret a textarea reports before "three".
    const caret = shown.indexOf("three");
    const edited = applyTabEdit(shown, caret, caret, "  ", false);
    expect(fromEditorText(edited.text, detectLineEnding(file))).toBe("one\r\ntwo\r\n  three\r\n");
    expect(fromEditorText(shown, detectLineEnding(file))).toBe(file);
  });

  it("picks the most used line ending", () => {
    expect(detectLineEnding("")).toBe("\n");
    expect(detectLineEnding("a\nb")).toBe("\n");
    expect(detectLineEnding("a\r\nb\r\nc\n")).toBe("\r\n");
    expect(detectLineEnding("a\r\nb\nc\n")).toBe("\n");
    expect(detectLineEnding("a\rb")).toBe("\r");
  });

  it("maps offsets both ways", () => {
    const shown = toEditorText(file);
    for (const word of ["one", "two", "three"]) {
      expect(toEditorOffset(file, file.indexOf(word))).toBe(shown.indexOf(word));
      expect(toFileOffset(file, shown.indexOf(word))).toBe(file.indexOf(word));
    }
    const ranges = ["one", "two", "three"].map((w) => ({ start: file.indexOf(w), end: file.indexOf(w) + w.length }));
    expect(toEditorRanges(file, ranges).map((r) => shown.slice(r.start, r.end))).toEqual(["one", "two", "three"]);
    const across = { start: 0, end: file.indexOf("three") };
    expect(toEditorRanges(file, [across])[0]).toEqual({ start: 0, end: shown.indexOf("three") });
  });
});
