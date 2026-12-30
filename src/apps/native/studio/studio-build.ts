import type { ToolManifest } from "@/runtime/contracts/manifest";
import { serializeProjectBundle, validateBundleAssets, type ProjectAsset } from "./studio-project-bundle";

const UTF8_ENCODER = new TextEncoder();

export interface CompactBuildResult {
  files: Record<string, string>;
  rawBytes: number;
  compactBytes: number;
  savedBytes: number;
}

export type StoreArtifactResult =
  | {
      ok: true;
      json: string;
      fileName: string;
      sha256: string;
      rawBytes: number;
      compactBytes: number;
      savedBytes: number;
      excludedPaths: string[];
      clientFiles: Record<string, string>;
    }
  | { ok: false; error: string };

/**
 * Safely strips single-line (`//`) and block (`/* ... *\/`) comments and trims
 * redundant blank lines/trailing spaces while preserving string literals, escapes,
 * and newlines required by Autolang's semicolon-optional syntax.
 */
export function compactAutolangSource(source: string): string {
  const input = source.replace(/\r\n/g, "\n");
  let out = "";
  let i = 0;
  let quote: '"' | "'" | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += "\n";
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 2;
        continue;
      }
      if (ch === "\n") {
        out += "\n";
      }
      i += 1;
      continue;
    }

    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 2;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .filter((line) => line.trim().length > 0)
    .join("\n")
    .concat("\n");
}

function byteSize(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

/**
 * Compacts project files in memory without renaming identifiers or altering paths,
 * so serialization keys, UI bindings, and Schedule targets remain intact.
 */
export function compactProjectFiles(files: Record<string, string>): CompactBuildResult {
  const out: Record<string, string> = {};
  let rawBytes = 0;
  let compactBytes = 0;

  for (const [relPath, content] of Object.entries(files)) {
    const normalized = content.replace(/\r\n/g, "\n");
    rawBytes += byteSize(normalized);

    let result = normalized;
    if (/\.atl$/i.test(relPath)) {
      result = compactAutolangSource(normalized);
    } else if (/\.json$/i.test(relPath)) {
      try {
        result = JSON.stringify(JSON.parse(normalized));
      } catch {
        result = normalized;
      }
    }

    out[relPath] = result;
    compactBytes += byteSize(result);
  }

  return {
    files: out,
    rawBytes,
    compactBytes,
    savedBytes: Math.max(0, rawBytes - compactBytes),
  };
}

function normalizeStoreRelPath(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

/**
 * Determines whether a project-relative file must be excluded from the
 * client-facing App Store bundle (`schedule/**`, `tests/**`, nested
 * `*.webos-project.json`, `manifest.json`, and any declared `manifest.tests`).
 */
export function isExcludedStorePath(relPath: string, testPaths?: readonly string[]): boolean {
  const norm = normalizeStoreRelPath(relPath);
  const lower = norm.toLowerCase();
  if (!norm) return true;
  if (lower === "manifest.json") return true;
  if (lower.startsWith("schedule/") || lower === "schedule") return true;
  if (lower.startsWith("tests/") || lower === "tests") return true;
  if (lower.endsWith(".webos-project.json")) return true;
  if (testPaths && testPaths.length > 0) {
    for (const candidate of testPaths) {
      if (normalizeStoreRelPath(candidate).toLowerCase() === lower) return true;
    }
  }
  return false;
}

async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Môi trường hiện tại không hỗ trợ crypto.subtle để tính SHA-256.");
  }
  const digest = await subtle.digest("SHA-256", UTF8_ENCODER.encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Builds a clean, single-file `.webos-project.json` artifact for App Store
 * distribution: excludes server/test files, compacts client source/JSON,
 * computes a deterministic SHA-256 integrity hash, and strips `tests` from
 * the published manifest.
 */
export async function buildStoreArtifact(input: {
  manifest: ToolManifest;
  files: Record<string, string>;
  assets?: Record<string, ProjectAsset>;
  exportedAt?: string;
}): Promise<StoreArtifactResult> {
  const testPaths = input.manifest.tests ?? [];
  const rawClientFiles: Record<string, string> = {};
  const excludedPaths: string[] = [];

  for (const [relPath, content] of Object.entries(input.files)) {
    const norm = normalizeStoreRelPath(relPath);
    if (norm.toLowerCase() === "manifest.json") continue;
    if (isExcludedStorePath(norm, testPaths)) {
      excludedPaths.push(norm);
      continue;
    }
    rawClientFiles[norm] = content;
  }
  excludedPaths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  let validatedAssets: Record<string, ProjectAsset> | undefined;
  if (input.assets !== undefined) {
    const checkedAssets = validateBundleAssets(input.assets);
    if (!checkedAssets.ok) return checkedAssets;
    if (Object.keys(checkedAssets.assets).length > 0) {
      validatedAssets = checkedAssets.assets;
    }
  }

  const compacted = compactProjectFiles(rawClientFiles);
  const canonicalEntries = Object.entries(compacted.files).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const canonicalAssets = validatedAssets
    ? Object.entries(validatedAssets)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([relPath, asset]) => [relPath, asset.mime, asset.data] as const)
    : [];
  const hashPayload =
    canonicalAssets.length > 0
      ? JSON.stringify({ files: canonicalEntries, assets: canonicalAssets })
      : JSON.stringify(canonicalEntries);
  let sha256: string;
  try {
    sha256 = await sha256Hex(hashPayload);
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : String(cause),
    };
  }

  const { tests: _omittedTests, modules: rawModules, ...manifestBase } = input.manifest;
  void _omittedTests;
  const publishedModules = rawModules
    ? rawModules.filter((mod) => {
        const norm = normalizeStoreRelPath(mod);
        return !isExcludedStorePath(norm, testPaths) && Object.hasOwn(compacted.files, norm);
      })
    : undefined;

  const publishedManifest: ToolManifest = {
    ...manifestBase,
    ...(publishedModules ? { modules: publishedModules } : {}),
    integrity: { sha256 },
  };

  const bundled = serializeProjectBundle({
    manifest: publishedManifest,
    files: compacted.files,
    ...(validatedAssets ? { assets: validatedAssets } : {}),
    exportedAt: input.exportedAt,
  });
  if (!bundled.ok) return bundled;

  const safeId = (publishedManifest.id || "project").replace(/[^a-zA-Z0-9._-]/g, "-");
  return {
    ok: true,
    json: bundled.json,
    fileName: `${safeId}.webos-project.json`,
    sha256,
    rawBytes: compacted.rawBytes,
    compactBytes: compacted.compactBytes,
    savedBytes: compacted.savedBytes,
    excludedPaths,
    clientFiles: compacted.files,
  };
}
