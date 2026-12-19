import { describe, expect, it } from "vitest";
import { isPathAllowed, normalizeScopeSegment, normalizeVirtualPath } from "./PathSandbox";

describe("normalizeVirtualPath", () => {
  it("normalizes separators and leading slashes", () => {
    expect(normalizeVirtualPath("/note.txt")).toBe("note.txt");
    expect(normalizeVirtualPath("docs\\a\\b.txt")).toBe("docs/a/b.txt");
    expect(normalizeVirtualPath("a//b/./c.txt")).toBe("a/b/c.txt");
  });

  it("blocks traversal in every form", () => {
    expect(() => normalizeVirtualPath("../secret")).toThrow(/traversal/);
    expect(() => normalizeVirtualPath("a/../../secret")).toThrow(/traversal/);
    expect(() => normalizeVirtualPath("a/..\\secret")).toThrow(/traversal/);
  });

  it("rejects empty, over-long and illegal paths", () => {
    expect(() => normalizeVirtualPath("")).toThrow(/empty/);
    expect(() => normalizeVirtualPath("a".repeat(300))).toThrow(/too long/);
    expect(() => normalizeVirtualPath("bad name.txt")).toThrow(/invalid/);
    expect(() => normalizeVirtualPath("a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q")).toThrow(/too deep/);
    expect(() => normalizeVirtualPath("nul\u0000byte")).toThrow(/invalid/);
  });

  it("allows an explicit empty path when opted in", () => {
    expect(normalizeVirtualPath("/", { allowEmpty: true })).toBe("");
  });
});

describe("normalizeScopeSegment", () => {
  it("accepts storage-safe scopes and rejects the rest", () => {
    expect(normalizeScopeSegment("local")).toBe("local");
    expect(() => normalizeScopeSegment("../local")).toThrow(/storage scope/);
    expect(() => normalizeScopeSegment("a/b")).toThrow(/storage scope/);
  });
});

describe("isPathAllowed", () => {
  const patterns = ["note.txt", "docs/**", "*.log"].map((p) => p);

  it("matches exact paths only", () => {
    expect(isPathAllowed("note.txt", patterns)).toBe(true);
    expect(isPathAllowed("note.txt.bak", patterns)).toBe(false);
    expect(isPathAllowed("notes/note.txt", patterns)).toBe(false);
  });

  it("expands a /** prefix", () => {
    expect(isPathAllowed("docs", patterns)).toBe(true);
    expect(isPathAllowed("docs/a.txt", patterns)).toBe(true);
    expect(isPathAllowed("docs/deep/a.txt", patterns)).toBe(true);
    expect(isPathAllowed("docs2/a.txt", patterns)).toBe(false);
  });

  it("supports wildcards and empty pattern lists", () => {
    expect(isPathAllowed("anything/at/all", ["**"])).toBe(true);
    expect(isPathAllowed("note.txt", [])).toBe(false);
  });
});
