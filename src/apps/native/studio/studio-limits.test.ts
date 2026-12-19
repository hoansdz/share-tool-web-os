import { describe, expect, it } from "vitest";
import {
  MAX_STUDIO_FILE_BYTES,
  assertInsideStudioHome,
  assertStudioFileReadable,
  assertStudioTextSize,
  byteLengthOfText,
  formatByteSize,
  isInsideStudioHome,
  studioFileTooLargeMessage,
  studioPathError,
} from "./studio-limits";

describe("App Studio E1/E3 limits", () => {
  it("formats byte sizes and oversized-file messages readably", () => {
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(2048)).toBe("2.0 KB");
    expect(formatByteSize(MAX_STUDIO_FILE_BYTES)).toBe("2 MB");
    expect(formatByteSize(1.5 * 1024 * 1024)).toBe("1.5 MB");

    const message = studioFileTooLargeMessage(MAX_STUDIO_FILE_BYTES + 1);
    expect(message).toContain("App Studio");
    expect(message).toContain("2 MB");
  });

  it("counts UTF-8 bytes rather than UTF-16 code units", () => {
    expect(byteLengthOfText("abc")).toBe(3);
    expect(byteLengthOfText("đ")).toBe(2);
    expect(byteLengthOfText("😀")).toBe(4);
  });

  it("allows only paths inside the shared /home tree", () => {
    expect(isInsideStudioHome("/home")).toBe(true);
    expect(isInsideStudioHome("/home/Apps/demo/main.js")).toBe(true);
    expect(isInsideStudioHome("Apps/demo/main.js")).toBe(true);
    expect(isInsideStudioHome("../etc/passwd")).toBe(false);
    expect(isInsideStudioHome("/etc/passwd")).toBe(false);
    expect(isInsideStudioHome("/home/../etc/passwd")).toBe(false);
    expect(isInsideStudioHome("/home2/file.txt")).toBe(false);
    expect(isInsideStudioHome(123 as unknown as string)).toBe(false);

    expect(() => assertInsideStudioHome("/etc/passwd")).toThrow("Đường dẫn nằm ngoài thư mục ~:");
    expect(studioPathError("/etc/passwd")).toBe("Đường dẫn nằm ngoài thư mục ~: /etc/passwd");
    expect(() => assertInsideStudioHome("/home/Apps/demo/main.js")).not.toThrow();
  });

  it("rejects oversized text before saving and refuses unsafe paths before stat", async () => {
    expect(assertStudioTextSize("xin chào")).toBeGreaterThan(0);
    expect(() => assertStudioTextSize("a".repeat(MAX_STUDIO_FILE_BYTES + 1))).toThrow(
      /Tệp quá lớn .* App Studio/,
    );
    await expect(assertStudioFileReadable("/etc/passwd")).rejects.toThrow(
      "Đường dẫn nằm ngoài thư mục ~:",
    );
  });
});
