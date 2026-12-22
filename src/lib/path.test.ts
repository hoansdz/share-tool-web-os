import { describe, expect, it } from "vitest";
import {
  HOME,
  basename,
  dirname,
  displayPath,
  extension,
  isInside,
  uniqueCopyPath,
  joinPath,
  normalizeFsPath,
} from "./path";

describe("normalizeFsPath", () => {
  it("resolves absolute and relative paths against the cwd", () => {
    expect(normalizeFsPath("/home/Documents/a.txt")).toBe("/home/Documents/a.txt");
    expect(normalizeFsPath("a.txt", "/home/Documents")).toBe("/home/Documents/a.txt");
    expect(normalizeFsPath("./a/../b.txt", "/home")).toBe("/home/b.txt");
    expect(normalizeFsPath("", "/home/Documents")).toBe("/home/Documents");
  });

  it("expands the home shortcut", () => {
    expect(normalizeFsPath("~")).toBe(HOME);
    expect(normalizeFsPath("~/Projects/x.atl")).toBe("/home/Projects/x.atl");
  });

  it("never escapes the home root", () => {
    expect(normalizeFsPath("../../etc/passwd", "/home/Documents")).toBe("/etc/passwd");
    expect(normalizeFsPath("/..")).toBe(HOME);
  });

  it("rejects NUL bytes and very long names", () => {
    expect(() => normalizeFsPath("a\0b")).toThrow();
    expect(() => normalizeFsPath(`/${"x".repeat(200)}`)).toThrow();
  });
});

describe("path helpers", () => {
  it("splits names, directories and extensions", () => {
    expect(basename("/home/Documents/ke-hoach.txt")).toBe("ke-hoach.txt");
    expect(dirname("/home/Documents/ke-hoach.txt")).toBe("/home/Documents");
    expect(dirname("/home")).toBe(HOME);
    expect(extension("/home/Projects/hello.atl")).toBe("atl");
    expect(extension("/home/README")).toBe("");
  });

  it("joins without duplicating slashes", () => {
    expect(joinPath("/home", "Documents")).toBe("/home/Documents");
    expect(joinPath("/home/", "a.txt")).toBe("/home/a.txt");
  });

  it("renders the home directory as ~", () => {
    expect(displayPath(HOME)).toBe("~");
    expect(displayPath("/home/Projects/x.atl")).toBe("~/Projects/x.atl");
    expect(displayPath("/tmp")).toBe("/tmp");
  });

  it("checks containment safely", () => {
    expect(isInside("/home/a/b.txt", "/home/a")).toBe(true);
    expect(isInside("/home/ab/b.txt", "/home/a")).toBe(false);
    expect(isInside("/home/a", "/home/a")).toBe(true);
  });
});

describe("uniqueCopyPath", () => {
  const taken = (...paths: string[]) => async (path: string) => paths.includes(path);

  it("numbers repeated copies and keeps the extension", async () => {
    expect(await uniqueCopyPath("/home", "a.txt", taken())).toBe("/home/a (copy).txt");
    expect(await uniqueCopyPath("/home", "a.txt", taken("/home/a (copy).txt", "/home/a (copy 2).txt"))).toBe(
      "/home/a (copy 3).txt",
    );
  });

  it("keeps dotfiles and folder names whole", async () => {
    expect(await uniqueCopyPath("/home", ".env", taken())).toBe("/home/.env (copy)");
    expect(await uniqueCopyPath("/home", "v1.2", taken(), "dir")).toBe("/home/v1.2 (copy)");
  });
});
