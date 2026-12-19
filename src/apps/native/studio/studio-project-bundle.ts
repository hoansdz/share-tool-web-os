import { parseManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import { MAX_STUDIO_FILE_BYTES, byteLengthOfText, formatByteSize } from "./studio-limits";

/**
 * C2: App Studio project bundle (single JSON file).
 *
 * This is intentionally a plain JSON document (no zip dependency): the
 * manifest plus every text source file in the project. Import validates the
 * whole bundle before touching the filesystem so a malformed or oversized
 * file can never partially overwrite an installed app.
 */
export const PROJECT_BUNDLE_FORMAT = "webos-project";
export const PROJECT_BUNDLE_FORMAT_VERSION = 1;
export const PROJECT_BUNDLE_EXTENSION = ".webos-project.json";
export const MAX_BUNDLE_FILES = 64;
export const MAX_BUNDLE_FILE_BYTES = MAX_STUDIO_FILE_BYTES;
export const MAX_BUNDLE_TOTAL_BYTES = 8 * 1024 * 1024;
export const MAX_BUNDLE_JSON_BYTES = 14 * 1024 * 1024;
const MAX_REL_PATH_LENGTH = 512;
const MAX_REL_SEGMENT_LENGTH = 120;

export interface ProjectBundle {
  format: typeof PROJECT_BUNDLE_FORMAT;
  formatVersion: typeof PROJECT_BUNDLE_FORMAT_VERSION;
  exportedAt: string;
  manifest: ToolManifest;
  files: Record<string, string>;
}

export type BundleParseResult =
  | { ok: true; bundle: ProjectBundle }
  | { ok: false; error: string };

export type BundleSerializeResult =
  | { ok: true; json: string; suggestedFileName: string }
  | { ok: false; error: string };

/**
 * Bundle paths are always project-relative POSIX paths. Forward slashes are
 * required (no Windows separators), and absolute/traversal segments are
 * rejected outright.
 */
export function validateBundleRelPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_REL_PATH_LENGTH) return null;
  if (raw.includes("\0") || raw.includes("\\")) return null;
  if (raw.startsWith("/") || raw.endsWith("/")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;

  const segments = raw.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") return null;
    if (segment.length > MAX_REL_SEGMENT_LENGTH) return null;
    if (segment.trim() !== segment) return null;
  }
  return segments.join("/");
}

function isReservedManifestPath(relPath: string): boolean {
  return relPath.toLowerCase() === "manifest.json";
}

function validateBundleFiles(raw: unknown): { ok: true; files: Record<string, string> } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Danh sách tệp dự án không hợp lệ." };
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > MAX_BUNDLE_FILES) {
    return { ok: false, error: `Dự án có quá nhiều tệp (${entries.length}/${MAX_BUNDLE_FILES}).` };
  }

  const files: Record<string, string> = {};
  let totalBytes = 0;
  for (const [rawPath, content] of entries) {
    const relPath = validateBundleRelPath(rawPath);
    if (!relPath) {
      return { ok: false, error: `Đường dẫn tệp không hợp lệ trong gói dự án: ${String(rawPath)}` };
    }
    if (isReservedManifestPath(relPath)) {
      return { ok: false, error: "Tệp manifest.json được dành riêng cho cấu hình gói dự án." };
    }
    if (fsDuplicateKey(files, relPath)) {
      return { ok: false, error: `Tệp trùng lặp trong gói dự án: ${relPath}` };
    }
    if (typeof content !== "string") {
      return { ok: false, error: `Nội dung tệp ${relPath} phải là văn bản.` };
    }
    const bytes = byteLengthOfText(content);
    if (bytes > MAX_BUNDLE_FILE_BYTES) {
      return {
        ok: false,
        error: `Tệp ${relPath} quá lớn (${formatByteSize(bytes)}). Giới hạn mỗi tệp là ${formatByteSize(MAX_BUNDLE_FILE_BYTES)}.`,
      };
    }
    totalBytes += bytes;
    if (totalBytes > MAX_BUNDLE_TOTAL_BYTES) {
      return {
        ok: false,
        error: `Tổng dung lượng dự án vượt quá giới hạn ${formatByteSize(MAX_BUNDLE_TOTAL_BYTES)}.`,
      };
    }
    files[relPath] = content;
  }
  return { ok: true, files };
}

function fsDuplicateKey(target: Record<string, string>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

function validateManifestAndEntry(
  rawManifest: unknown,
  files: Record<string, string>,
): { ok: true; manifest: ToolManifest; entry: string } | { ok: false; error: string } {
  let manifest: ToolManifest;
  try {
    manifest = parseManifest(rawManifest, "manifest.json");
  } catch (cause) {
    return { ok: false, error: `Manifest không hợp lệ: ${cause instanceof Error ? cause.message : String(cause)}` };
  }
  if (manifest.engine === "native") {
    return { ok: false, error: "Gói dự án không hỗ trợ ứng dụng engine native." };
  }
  const entry = validateBundleRelPath(manifest.entry);
  if (!entry) {
    return { ok: false, error: `Đường dẫn tệp khởi chạy không hợp lệ: ${manifest.entry}` };
  }
  if (files[entry] === undefined) {
    return { ok: false, error: `Không tìm thấy tệp khởi chạy '${entry}' trong gói dự án.` };
  }
  return { ok: true, manifest, entry };
}

export function suggestedBundleFileName(manifest: Pick<ToolManifest, "id" | "version">): string {
  const safeId = (manifest.id || "project").replace(/[^a-zA-Z0-9._-]/g, "-");
  const safeVersion = (manifest.version || "1.0.0").replace(/[^a-zA-Z0-9._-]/g, "-");
  return `${safeId}-${safeVersion}${PROJECT_BUNDLE_EXTENSION}`;
}

/**
 * Validate + serialize an exported project. `manifest.json` is taken from the
 * supplied manifest and stripped from `files` if the snapshot included it.
 */
export function serializeProjectBundle(input: {
  manifest: ToolManifest;
  files: Record<string, string>;
  exportedAt?: string;
}): BundleSerializeResult {
  const cleanFiles: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.files)) {
    if (key === "manifest.json" || key === "/manifest.json") continue;
    cleanFiles[key] = value;
  }
  const checkedFiles = validateBundleFiles(cleanFiles);
  if (!checkedFiles.ok) return checkedFiles;
  const checkedManifest = validateManifestAndEntry(input.manifest, checkedFiles.files);
  if (!checkedManifest.ok) return checkedManifest;

  const exportedAt = input.exportedAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(exportedAt))) {
    return { ok: false, error: "Thời điểm xuất dự án không hợp lệ." };
  }
  const bundle: ProjectBundle = {
    format: PROJECT_BUNDLE_FORMAT,
    formatVersion: PROJECT_BUNDLE_FORMAT_VERSION,
    exportedAt,
    manifest: checkedManifest.manifest,
    files: checkedFiles.files,
  };
  const json = JSON.stringify(bundle, null, 2);
  if (byteLengthOfText(json) > MAX_BUNDLE_JSON_BYTES) {
    return { ok: false, error: "Gói dự án vượt quá giới hạn dung lượng JSON." };
  }
  return { ok: true, json, suggestedFileName: suggestedBundleFileName(checkedManifest.manifest) };
}

/** Parse and strictly validate an imported project bundle JSON string. */
export function parseProjectBundle(rawJson: unknown): BundleParseResult {
  if (typeof rawJson !== "string") {
    return { ok: false, error: "Dữ liệu gói dự án phải là chuỗi JSON." };
  }
  if (byteLengthOfText(rawJson) > MAX_BUNDLE_JSON_BYTES) {
    return { ok: false, error: "Tệp gói dự án quá lớn để nhập." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: "Tệp gói dự án không phải JSON hợp lệ." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Nội dung gói dự án không hợp lệ." };
  }
  const record = parsed as Record<string, unknown>;
  if (record.format !== PROJECT_BUNDLE_FORMAT) {
    return { ok: false, error: "Tệp này không phải gói dự án WebOS hợp lệ." };
  }
  if (record.formatVersion !== PROJECT_BUNDLE_FORMAT_VERSION) {
    return { ok: false, error: `Phiên bản gói dự án không được hỗ trợ: ${String(record.formatVersion)}` };
  }
  if (typeof record.exportedAt !== "string" || !record.exportedAt.trim()) {
    return { ok: false, error: "Gói dự án thiếu thời điểm xuất." };
  }

  const checkedFiles = validateBundleFiles(record.files);
  if (!checkedFiles.ok) return checkedFiles;
  const checkedManifest = validateManifestAndEntry(record.manifest, checkedFiles.files);
  if (!checkedManifest.ok) return checkedManifest;

  return {
    ok: true,
    bundle: {
      format: PROJECT_BUNDLE_FORMAT,
      formatVersion: PROJECT_BUNDLE_FORMAT_VERSION,
      exportedAt: record.exportedAt,
      manifest: checkedManifest.manifest,
      files: checkedFiles.files,
    },
  };
}

/** Split a validated bundle into the arguments `saveCustomApp` expects. */
export function bundleToSavePayload(bundle: ProjectBundle): {
  manifest: ToolManifest;
  source: string;
  extraFiles: Record<string, string>;
} {
  const entry = bundle.manifest.entry;
  const entryNorm = validateBundleRelPath(entry) ?? entry.replace(/^\/+/, "");
  const source = bundle.files[entryNorm] ?? "";
  const extraFiles: Record<string, string> = {};
  for (const [relPath, content] of Object.entries(bundle.files)) {
    if (relPath === entryNorm || relPath === "manifest.json") continue;
    extraFiles[relPath] = content;
  }
  return { manifest: bundle.manifest, source, extraFiles };
}

/** Browser-only helper: trigger a download of the JSON bundle. */
export function downloadProjectBundle(fileName: string, json: string): void {
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
