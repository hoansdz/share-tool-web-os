import { describe, expect, it } from "vitest";
import {
  autolangPositionToUtf16Offset,
  autolangRangeToUtf16Range,
  codePointColumnToUtf16OffsetInLine,
  utf16OffsetToAutolangPosition,
} from "./source-range";

describe("Autolang source range conversion (Unicode code point <-> UTF-16)", () => {
  it("handles ASCII single-line exclusive end range", () => {
    const src = "println(unknownName)";
    const r = autolangRangeToUtf16Range(src, {
      startLine: 1,
      startColumn: 9,
      endLine: 1,
      endColumn: 20,
    });
    expect(src.slice(r.start, r.end)).toBe("unknownName");
    expect(r.line).toBe(1);
    expect(r.column).toBe(9);
    expect(r.endColumn).toBe(20);
  });

  it("handles Vietnamese BMP characters", () => {
    const src = 'val s = "Tiếng Việt" + badVar';
    // Count code points up to badVar
    const idx = src.indexOf("badVar");
    const pos = utf16OffsetToAutolangPosition(src, idx);
    const r = autolangRangeToUtf16Range(src, {
      startLine: pos.line,
      startColumn: pos.column,
      endLine: pos.line,
      endColumn: pos.column + 6,
    });
    expect(src.slice(r.start, r.end)).toBe("badVar");
  });

  it("handles emoji surrogate pairs outside BMP", () => {
    const line = 'val e = "😀" + oops';
    //😀 is 1 code point but 2 UTF-16 code units
    const oopsUtf16 = line.indexOf("oops");
    const pos = utf16OffsetToAutolangPosition(line, oopsUtf16);
    expect(pos.column).toBeLessThan(oopsUtf16 + 1);
    expect(codePointColumnToUtf16OffsetInLine(line, pos.column)).toBe(oopsUtf16);

    const r = autolangRangeToUtf16Range(line, {
      startLine: 1,
      startColumn: pos.column,
      endLine: 1,
      endColumn: pos.column + 4,
    });
    expect(line.slice(r.start, r.end)).toBe("oops");
    expect(r.column).toBe(oopsUtf16 + 1);
    expect(r.endColumn).toBe(oopsUtf16 + 5);
  });

  it("handles tabs, LF, CRLF, empty lines, and multiline expressions", () => {
    const src = "\tval a = 1\r\n\r\nval b = foo +\r\n  bar";
    const fooPos = utf16OffsetToAutolangPosition(src, src.indexOf("foo"));
    const barEndPos = utf16OffsetToAutolangPosition(src, src.indexOf("bar") + 3);
    expect(fooPos.line).toBe(3);
    expect(barEndPos.line).toBe(4);

    const r = autolangRangeToUtf16Range(src, {
      startLine: fooPos.line,
      startColumn: fooPos.column,
      endLine: barEndPos.line,
      endColumn: barEndPos.column,
    });
    expect(src.slice(r.start, r.end)).toBe("foo +\r\n  bar");
  });

  it("handles missing end position and out-of-bounds positions safely", () => {
    const src = "abc\ndef";
    const noEnd = autolangRangeToUtf16Range(src, {
      startLine: 2,
      startColumn: 2,
    });
    expect(noEnd.start).toBe(noEnd.end);
    expect(src.slice(noEnd.start, noEnd.start + 1)).toBe("e");

    const oob = autolangRangeToUtf16Range(src, {
      startLine: 99,
      startColumn: 99,
      endLine: 120,
      endColumn: 120,
    });
    expect(oob.start).toBeLessThanOrEqual(src.length);
    expect(oob.end).toBeLessThanOrEqual(src.length);
    expect(autolangPositionToUtf16Offset("", 5, 5)).toBe(0);
    expect(autolangPositionToUtf16Offset(src, 0, -3)).toBe(0);
  });
});
