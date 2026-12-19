import { describe, expect, it } from "vitest";
import { parseManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import {
  MAX_BUNDLE_FILES,
  MAX_BUNDLE_FILE_BYTES,
  MAX_BUNDLE_JSON_BYTES,
  MAX_BUNDLE_TOTAL_BYTES,
  PROJECT_BUNDLE_FORMAT,
  PROJECT_BUNDLE_FORMAT_VERSION,
  bundleToSavePayload,
  parseProjectBundle,
  serializeProjectBundle,
  suggestedBundleFileName,
  validateBundleRelPath,
} from "./studio-project-bundle";

function makeManifest(overrides: Record<string, unknown> = {}): ToolManifest {
  return parseManifest({
    id: "demo-app",
    name: "Demo App",
    version: "1.0.0",
    author: { name: "Demo" },
    engine: "quickjs",
    entry: "main.js",
    description: "Demo project",
    permissions: { ui: true, notifications: false },
    limits: { maxMemoryBytes: 1_048_576, maxOpcodeCount: 10_000, timeoutMs: 1000 },
    ui: { width: 800, height: 600, minWidth: 240, minHeight: 200 },
    ...overrides,
  });
}

describe("App Studio project bundle (C2)", () => {
  it("round-trips manifest and files and strips manifest.json", () => {
    const result = serializeProjectBundle({
      manifest: makeManifest(),
      files: {
        "main.js": "console.log('hi')",
        "lib/util.js": "export const x = 1;",
        "manifest.json": "{ignored}",
        "/manifest.json": "{ignored}",
      },
      exportedAt: "2026-01-02T03:04:05.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.suggestedFileName).toBe("demo-app-1.0.0.webos-project.json");

    const parsed = parseProjectBundle(result.json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.bundle.format).toBe(PROJECT_BUNDLE_FORMAT);
    expect(parsed.bundle.formatVersion).toBe(PROJECT_BUNDLE_FORMAT_VERSION);
    expect(parsed.bundle.exportedAt).toBe("2026-01-02T03:04:05.000Z");
    expect(parsed.bundle.manifest).toMatchObject({
      id: "demo-app",
      engine: "quickjs",
      entry: "main.js",
      version: "1.0.0",
    });
    expect(parsed.bundle.files).toEqual({
      "main.js": "console.log('hi')",
      "lib/util.js": "export const x = 1;",
    });

    const payload = bundleToSavePayload(parsed.bundle);
    expect(payload.manifest.id).toBe("demo-app");
    expect(payload.source).toBe("console.log('hi')");
    expect(payload.extraFiles).toEqual({ "lib/util.js": "export const x = 1;" });
  });

  it("validates project-relative POSIX paths strictly", () => {
    expect(validateBundleRelPath("main.js")).toBe("main.js");
    expect(validateBundleRelPath("lib/ui/panel.js")).toBe("lib/ui/panel.js");
    expect(validateBundleRelPath("")).toBeNull();
    expect(validateBundleRelPath("/main.js")).toBeNull();
    expect(validateBundleRelPath("../main.js")).toBeNull();
    expect(validateBundleRelPath("lib/../main.js")).toBeNull();
    expect(validateBundleRelPath("lib\\main.js")).toBeNull();
    expect(validateBundleRelPath("lib//main.js")).toBeNull();
    expect(validateBundleRelPath("lib/main.js/")).toBeNull();
    expect(validateBundleRelPath("./main.js")).toBeNull();
    expect(validateBundleRelPath(" lib/main.js")).toBeNull();
    expect(validateBundleRelPath(`${"a".repeat(121)}.js`)).toBeNull();
    expect(validateBundleRelPath("a".repeat(513))).toBeNull();
    expect(validateBundleRelPath(42)).toBeNull();

    const traversal = serializeProjectBundle({
      manifest: makeManifest(),
      files: { "main.js": "x", "lib/../escape.js": "y" },
    });
    expect(traversal.ok).toBe(false);
    if (!traversal.ok) expect(traversal.error).toContain("Đường dẫn tệp không hợp lệ");
  });

  it("rejects reserved manifest paths, invalid JSON shapes and non-string content", () => {
    const manifest = makeManifest();
    const bundle = (overrides: Record<string, unknown> = {}) =>
      JSON.stringify({
        format: PROJECT_BUNDLE_FORMAT,
        formatVersion: PROJECT_BUNDLE_FORMAT_VERSION,
        exportedAt: "2026-01-02T03:04:05.000Z",
        manifest,
        files: { "main.js": "x" },
        ...overrides,
      });

    expect(parseProjectBundle("not json").ok).toBe(false);
    expect(parseProjectBundle(123).ok).toBe(false);
    expect(parseProjectBundle("[]").ok).toBe(false);
    expect(parseProjectBundle("null").ok).toBe(false);
    expect(parseProjectBundle(bundle({ format: "other" })).ok).toBe(false);
    const wrongVersion = parseProjectBundle(bundle({ formatVersion: 2 }));
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) expect(wrongVersion.error).toContain("không được hỗ trợ");
    expect(parseProjectBundle(bundle({ exportedAt: "" })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ exportedAt: 5 })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ files: null })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ files: { "main.js": 5 } })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ files: { "main.js": "x", "manifest.json": "{}" } })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ files: { "main.js": "x", "MANIFEST.JSON": "{}" } })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ files: { "main.js": "x", "../escape.js": "y" } })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ files: { "main.js": "x", "/abs.js": "y" } })).ok).toBe(false);
    expect(parseProjectBundle(bundle({ files: { "main.js": "x", "a\\b.js": "y" } })).ok).toBe(false);

    const badDate = serializeProjectBundle({
      manifest,
      files: { "main.js": "x" },
      exportedAt: "not-a-date",
    });
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) expect(badDate.error).toContain("Thời điểm xuất");
  });

  it("rejects malformed manifests, native-engine apps and missing entries", () => {
    const invalidManifest = serializeProjectBundle({
      manifest: { id: "Bad Id" } as unknown as ToolManifest,
      files: { "main.js": "x" },
    });
    expect(invalidManifest.ok).toBe(false);
    if (!invalidManifest.ok) expect(invalidManifest.error).toContain("Manifest không hợp lệ");

    const native = serializeProjectBundle({
      manifest: makeManifest({ engine: "native" }),
      files: { "main.js": "x" },
    });
    expect(native.ok).toBe(false);
    if (!native.ok) expect(native.error).toContain("engine native");

    const missingEntry = serializeProjectBundle({
      manifest: makeManifest(),
      files: { "other.js": "x" },
    });
    expect(missingEntry.ok).toBe(false);
    if (!missingEntry.ok) expect(missingEntry.error).toContain("Không tìm thấy tệp khởi chạy");

    const badEntry = serializeProjectBundle({
      manifest: { ...makeManifest(), entry: "../main.js" },
      files: { "main.js": "x" },
    });
    expect(badEntry.ok).toBe(false);
    if (!badEntry.ok) expect(badEntry.error).toContain("Đường dẫn tệp khởi chạy không hợp lệ");
  });

  it("enforces file count, per-file, total and JSON size limits", () => {
    const manifest = makeManifest();

    const tooManyFiles: Record<string, string> = { "main.js": "x" };
    for (let index = 0; index < MAX_BUNDLE_FILES; index += 1) {
      tooManyFiles[`f${index}.js`] = "x";
    }
    const tooMany = serializeProjectBundle({ manifest, files: tooManyFiles });
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.error).toContain("quá nhiều tệp");

    const tooLargeFile = serializeProjectBundle({
      manifest,
      files: { "main.js": "x".repeat(MAX_BUNDLE_FILE_BYTES + 1) },
    });
    expect(tooLargeFile.ok).toBe(false);
    if (!tooLargeFile.ok) expect(tooLargeFile.error).toContain("quá lớn");

    const chunk = "x".repeat(1_900_000);
    const tooLargeTotal = serializeProjectBundle({
      manifest,
      files: {
        "main.js": chunk,
        "a.js": chunk,
        "b.js": chunk,
        "c.js": chunk,
        "d.js": chunk,
      },
    });
    expect(tooLargeTotal.ok).toBe(false);
    if (!tooLargeTotal.ok) expect(tooLargeTotal.error).toContain("Tổng dung lượng");

    const hugeImport = parseProjectBundle("x".repeat(MAX_BUNDLE_JSON_BYTES + 1));
    expect(hugeImport.ok).toBe(false);
    if (!hugeImport.ok) expect(hugeImport.error).toContain("quá lớn để nhập");

    expect(MAX_BUNDLE_TOTAL_BYTES).toBe(8 * 1024 * 1024);
  });

  it("suggests safe bundle file names", () => {
    expect(suggestedBundleFileName({ id: "note", version: "2.1.0" })).toBe(
      "note-2.1.0.webos-project.json",
    );
    expect(suggestedBundleFileName({ id: "a/b c", version: "1.0 beta" })).toBe(
      "a-b-c-1.0-beta.webos-project.json",
    );
  });
});
