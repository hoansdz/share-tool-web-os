import type { AssetEntry } from "@/runtime/contracts/ui";

const FONT_MIMES = new Set([
  "font/woff2",
  "font/woff",
  "font/ttf",
  "font/otf",
]);

const appAssetsStore = new Map<string, Readonly<Record<string, AssetEntry>>>();

export interface ExtractedFontAsset {
  path: string;
  family: string;
  mime: string;
  data: string;
}

function sanitizeFontSegment(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function fontBaseName(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/");
  const fileName = normalized.split("/").pop() ?? normalized;
  const withoutExt = fileName.replace(/\.(woff2|woff|ttf|otf)$/i, "");
  return sanitizeFontSegment(withoutExt) || "font";
}

function deriveFontFamily(relPath: string, appId?: string): string {
  const base = fontBaseName(relPath);
  const safeAppId = appId ? sanitizeFontSegment(appId) : "";
  return safeAppId ? `webos-app-${safeAppId}-${base}` : base;
}

export function setAppAssets(
  appId: string,
  assets?: Readonly<Record<string, AssetEntry>>,
): void {
  if (!appId) return;
  if (!assets || Object.keys(assets).length === 0) {
    appAssetsStore.delete(appId);
    return;
  }
  appAssetsStore.set(appId, assets);
}

export function getAppAssets(
  appId: string,
): Readonly<Record<string, AssetEntry>> | undefined {
  if (!appId) return undefined;
  return appAssetsStore.get(appId);
}

export function clearAppAssets(appId: string): void {
  if (!appId) return;
  appAssetsStore.delete(appId);
}

export function buildFontFamilyMap(
  appId: string,
  assets?: Readonly<Record<string, AssetEntry>>,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!assets) return result;
  for (const [relPath, entry] of Object.entries(assets)) {
    if (!entry || typeof entry.mime !== "string" || typeof entry.data !== "string") continue;
    const mime = entry.mime.trim().toLowerCase();
    if (!FONT_MIMES.has(mime)) continue;
    result[relPath] = deriveFontFamily(relPath, appId);
  }
  return result;
}

export function extractFontAssets(
  assets?: Readonly<Record<string, AssetEntry>>,
  appId?: string,
): ExtractedFontAsset[] {
  if (!assets) return [];
  const fonts: ExtractedFontAsset[] = [];
  for (const [relPath, entry] of Object.entries(assets)) {
    if (!entry || typeof entry.mime !== "string" || typeof entry.data !== "string") continue;
    const mime = entry.mime.trim().toLowerCase();
    if (!FONT_MIMES.has(mime) || entry.data.length === 0) continue;
    fonts.push({
      path: relPath,
      family: deriveFontFamily(relPath, appId),
      mime,
      data: entry.data,
    });
  }
  return fonts;
}
