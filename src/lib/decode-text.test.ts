import { describe, expect, it } from "vitest";
import { decodeTextFile } from "./decode-text";

describe("decodeTextFile", () => {
  it("reads UTF-8 and the UTF-16 files Notepad writes", () => {
    expect(decodeTextFile(new TextEncoder().encode("Tiếng Việt"))).toBe("Tiếng Việt");
    expect(decodeTextFile(new Uint8Array())).toBe("");
    expect(decodeTextFile(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
    expect(decodeTextFile(new Uint8Array([0xff, 0xfe, 0xc7, 0x1e, 0x61, 0x00]))).toBe("ệa");
    expect(decodeTextFile(new Uint8Array([0xfe, 0xff, 0x1e, 0xc7]))).toBe("ệ");
  });

  it("refuses bytes that would be damaged", () => {
    // "café" in Windows-1252, then a file with a zero byte.
    expect(decodeTextFile(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBeNull();
    expect(decodeTextFile(new Uint8Array([0x61, 0x00]))).toBeNull();
  });
});
