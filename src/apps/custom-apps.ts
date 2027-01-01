import { recordInstall, removeInstall } from "@/lib/install-repository";
import { osFs } from "@/lib/os-fs";
import { dirname, joinPath } from "@/lib/path";
import { parseManifest, stringifyManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import type { AssetEntry } from "@/runtime/contracts/ui";
import { clearAppAssets, setAppAssets } from "@/runtime/shell/app-assets";
import { useShellStore } from "@/store/shell-store";

export const CUSTOM_APPS_DIR = "/home/Apps";

const ASSETS_FILE = ".assets.json";
const MAX_PROJECT_FILES = 64;
const MAX_PROJECT_BYTES = 1024 * 1024;

export interface CustomAppPackage {
  manifest: ToolManifest;
  source: string;
  modules?: Record<string, string>;
  assets?: Record<string, AssetEntry>;
}

function parseAssetsFile(raw: string): Record<string, AssetEntry> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const assets: Record<string, AssetEntry> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        typeof (value as { mime?: unknown }).mime === "string" &&
        typeof (value as { data?: unknown }).data === "string"
      ) {
        assets[key] = {
          mime: (value as { mime: string }).mime,
          data: (value as { data: string }).data,
        };
      }
    }
    return Object.keys(assets).length > 0 ? assets : undefined;
  } catch {
    return undefined;
  }
}

export interface ProjectNode {
  path: string;
  relPath: string;
  name: string;
  kind: "file" | "dir";
  children?: ProjectNode[];
}

/**
 * A save writes the folder file by file, so a load in between would run a mix of two versions. Loads share the lock, saves and removals hold it alone, in every open tab.
 * Never nest these calls for one app: the inner one would wait for the outer one forever.
 */
function withAppLock<T>(appId: string, mode: LockMode, run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return run();
  return locks.request(`webos-app:${osFs.getUserScope()}:${appId}`, { mode }, run) as Promise<T>;
}

async function ensureDirRecursive(targetDir: string): Promise<void> {
  const segments = targetDir.split("/").filter(Boolean);
  let current = "";
  for (const segment of segments) {
    current = `${current}/${segment}`;
    if (current === "/" || current === "/home") continue;
    if (!(await osFs.exists(current))) {
      await osFs.mkdir(current);
    }
  }
}

async function collectModules(
  rootDir: string,
  skipFiles: Set<string>,
): Promise<Record<string, string>> {
  const modules: Record<string, string> = {};
  let totalBytes = 0;
  let fileCount = 0;

  const walk = async (dir: string, prefix: string): Promise<void> => {
    if (fileCount >= MAX_PROJECT_FILES) return;
    const entries = await osFs.list(dir);
    entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
    for (const entry of entries) {
      if (fileCount >= MAX_PROJECT_FILES) break;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === "dir") {
        await walk(entry.path, rel);
        continue;
      }
      if (rel === ASSETS_FILE || skipFiles.has(rel)) continue;
      if (totalBytes + entry.size > MAX_PROJECT_BYTES) continue;
      try {
        const text = await osFs.readText(entry.path);
        totalBytes += text.length;
        fileCount += 1;
        modules[rel] = text;
      } catch {
        /* ignore unreadable or non-text binary assets */
      }
    }
  };

  await walk(rootDir, "");
  return modules;
}

export async function listProjectTree(appId: string): Promise<ProjectNode[]> {
  const rootDir = joinPath(CUSTOM_APPS_DIR, appId);
  if (!(await osFs.exists(rootDir))) return [];

  const walk = async (dir: string, prefix: string): Promise<ProjectNode[]> => {
    const entries = await osFs.list(dir);
    entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, "en");
    });

    const nodes: ProjectNode[] = [];
    for (const entry of entries) {
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === "dir") {
        nodes.push({
          path: entry.path,
          relPath,
          name: entry.name,
          kind: "dir",
          children: await walk(entry.path, relPath),
        });
      } else {
        nodes.push({
          path: entry.path,
          relPath,
          name: entry.name,
          kind: "file",
        });
      }
    }
    return nodes;
  };

  return walk(rootDir, "");
}

export async function readProjectFiles(appId: string): Promise<Record<string, string>> {
  // Ids and paths are both strings, so a path passed by mistake would only surface as "not found".
  if (!appId || appId.includes("/")) throw new Error(`Mã ứng dụng không hợp lệ: ${appId}`);
  const rootDir = joinPath(CUSTOM_APPS_DIR, appId);
  return collectModules(rootDir, new Set());
}

/** Project files with unsaved editor text laid over what is on disk. `drafts` is keyed by full path. */
export async function readProjectFilesWithDrafts(
  appId: string,
  drafts: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const merged = await readProjectFiles(appId);
  const prefix = `${joinPath(CUSTOM_APPS_DIR, appId)}/`;
  for (const [fullPath, text] of Object.entries(drafts)) {
    if (fullPath.startsWith(prefix)) merged[fullPath.slice(prefix.length)] = text;
  }
  return merged;
}

export async function readProjectSnapshot(appId: string): Promise<{
  tree: ProjectNode[];
  files: Record<string, string>;
}> {
  const [tree, files] = await Promise.all([
    listProjectTree(appId),
    readProjectFiles(appId),
  ]);
  return { tree, files };
}

export async function listCustomApps(): Promise<ToolManifest[]> {
  try {
    if (!(await osFs.exists(CUSTOM_APPS_DIR))) return [];
    const entries = await osFs.list(CUSTOM_APPS_DIR);
    const manifests = await Promise.all(
      entries
        .filter((entry) => entry.kind === "dir" && !entry.name.startsWith("."))
        .map(async (entry) => {
          try {
            const raw = await osFs.readText(joinPath(entry.path, "manifest.json"));
            return parseManifest(JSON.parse(raw), `Apps/${entry.name}`);
          } catch {
            return null;
          }
        }),
    );
    return manifests.filter((item): item is ToolManifest => item !== null);
  } catch {
    return [];
  }
}

/** Folders in `~/Apps` that `listCustomApps` leaves out, with the reason. */
export async function listInvalidApps(): Promise<{ name: string; reason: string }[]> {
  const invalid: { name: string; reason: string }[] = [];
  for (const entry of await osFs.list(CUSTOM_APPS_DIR).catch(() => [])) {
    if (entry.kind !== "dir" || entry.name.startsWith(".")) continue;
    const path = joinPath(entry.path, "manifest.json");
    try {
      if (!(await osFs.exists(path))) throw new Error("thiếu manifest.json");
      parseManifest(JSON.parse(await osFs.readText(path)), "manifest.json");
    } catch (cause) {
      invalid.push({ name: entry.name, reason: cause instanceof Error ? cause.message : String(cause) });
    }
  }
  return invalid;
}

export function loadCustomApp(
  appId: string,
  options?: { strict?: boolean },
): Promise<CustomAppPackage | null> {
  return withAppLock(appId, "shared", () => readCustomApp(appId, options));
}

async function readCustomApp(
  appId: string,
  options?: { strict?: boolean },
): Promise<CustomAppPackage | null> {
  const dir = joinPath(CUSTOM_APPS_DIR, appId);
  try {
    const rawManifest = await osFs.readText(joinPath(dir, "manifest.json"));
    const manifest = parseManifest(JSON.parse(rawManifest), `Apps/${appId}`);
    if (manifest.id !== appId) throw new Error(`Manifest ${appId} khai báo sai id`);
    const entryRel = manifest.entry.replace(/^\/+/, "");
    const source = await osFs.readText(joinPath(dir, entryRel));
    const modules = await collectModules(dir, new Set(["manifest.json", entryRel, ASSETS_FILE]));
    let assets: Record<string, AssetEntry> | undefined;
    const assetsPath = joinPath(dir, ASSETS_FILE);
    if (await osFs.exists(assetsPath)) {
      assets = parseAssetsFile(await osFs.readText(assetsPath).catch(() => ""));
      if (assets) setAppAssets(appId, assets);
    }
    return {
      manifest,
      source,
      ...(Object.keys(modules).length > 0 ? { modules } : {}),
      ...(assets ? { assets } : {}),
    };
  } catch (cause) {
    if (options?.strict && await osFs.exists(dir)) {
      throw new Error(`Không đọc được dự án ~/Apps/${appId}: ${String(cause)}`, { cause });
    }
    return null;
  }
}

export async function saveCustomApp(
  rawManifest: unknown,
  source: string,
  extraFiles: Record<string, string> = {},
  options?: {
    replace?: boolean;
    templateHash?: string;
    source?: string;
    assets?: Readonly<Record<string, AssetEntry>>;
  },
): Promise<ToolManifest> {
  const manifest = parseManifest(rawManifest, "custom-app");
  if (manifest.engine === "native") {
    throw new Error("Ứng dụng tùy chỉnh chỉ hỗ trợ engine quickjs hoặc autolang");
  }
  return withAppLock(manifest.id, "exclusive", () => writeCustomApp(manifest, source, extraFiles, options));
}

/** True when the project folder exists but its manifest or entry file is gone. */
export function isAppIncomplete(appId: string): Promise<boolean> {
  return withAppLock(appId, "shared", () => isFolderIncomplete(joinPath(CUSTOM_APPS_DIR, appId)));
}

async function isFolderIncomplete(dir: string): Promise<boolean> {
  if (!(await osFs.exists(dir))) return false;
  const manifestPath = joinPath(dir, "manifest.json");
  if (!(await osFs.exists(manifestPath))) return true;
  try {
    const { entry } = parseManifest(JSON.parse(await osFs.readText(manifestPath)), "manifest.json");
    return !(await osFs.exists(joinPath(dir, entry)));
  } catch {
    return false; // Present but invalid: someone may be editing it.
  }
}

/** Removes what is in `dir` but not in `keep` (relative paths). */
async function removeLeftovers(dir: string, keep: readonly string[], prefix = ""): Promise<void> {
  for (const entry of await osFs.list(dir)) {
    const rel = prefix + entry.name;
    if (entry.kind === "dir" && keep.some((path) => path.startsWith(`${rel}/`))) {
      await removeLeftovers(entry.path, keep, `${rel}/`);
    } else if (entry.kind === "dir" || !keep.includes(rel)) {
      await osFs.remove(entry.path, { recursive: true });
    }
  }
}

/** An old file named like a folder of the new version would block writing into it. */
async function removeFilesInTheWay(dir: string, relPath: string): Promise<void> {
  const folders = relPath.split("/").slice(0, -1);
  for (let depth = 1; depth <= folders.length; depth += 1) {
    const path = joinPath(dir, folders.slice(0, depth).join("/"));
    if ((await osFs.stat(path))?.kind === "file") await osFs.remove(path);
  }
}

async function writeCustomApp(
  manifest: ToolManifest,
  source: string,
  extraFiles: Record<string, string>,
  options?: {
    replace?: boolean;
    templateHash?: string;
    source?: string;
    assets?: Readonly<Record<string, AssetEntry>>;
  },
): Promise<ToolManifest> {
  const dir = joinPath(CUSTOM_APPS_DIR, manifest.id);
  const files = new Map<string, string>();
  for (const [relPath, content] of Object.entries(extraFiles)) {
    const cleanRel = relPath.replace(/^\/+/, "");
    if (cleanRel && cleanRel !== "manifest.json" && cleanRel !== manifest.entry && cleanRel !== ASSETS_FILE) {
      files.set(cleanRel, content);
    }
  }
  const hasAssets = Boolean(options?.assets && Object.keys(options.assets).length > 0);
  if (hasAssets) {
    files.set(ASSETS_FILE, JSON.stringify(options!.assets));
  }
  // The manifest goes last and old files are removed only after it, so closing the tab
  // halfway never leaves an app without its manifest or entry file.
  files.set(manifest.entry.replace(/^\/+/, ""), source);
  files.set("manifest.json", stringifyManifest(manifest));

  // The cloud copy of a damaged folder may miss files that are still here: send all of them again.
  const rewriteAll = await isFolderIncomplete(dir);
  await ensureDirRecursive(dir);
  for (const [relPath, content] of files) {
    const fullPath = joinPath(dir, relPath);
    const current = await osFs.stat(fullPath);
    if (current?.kind === "dir" && options?.replace) await osFs.remove(fullPath, { recursive: true });
    if (current?.kind === "file" && !rewriteAll && (await osFs.readText(fullPath).catch(() => null)) === content) continue;
    if (options?.replace) await removeFilesInTheWay(dir, relPath);
    await ensureDirRecursive(dirname(fullPath));
    await osFs.writeText(fullPath, content);
  }
  if (options?.replace) await removeLeftovers(dir, [...files.keys()]);

  await recordInstall({
    appId: manifest.id,
    version: manifest.version,
    installedAt: Date.now(),
    ...(options?.templateHash ? { templateHash: options.templateHash } : {}),
    ...(options?.source ? { source: options.source } : {}),
  });
  if (hasAssets) {
    setAppAssets(manifest.id, options!.assets);
  } else if (options?.replace) {
    clearAppAssets(manifest.id);
  }
  useShellStore.getState().registerApp(manifest);
  return manifest;
}

export async function removeCustomApp(appId: string): Promise<void> {
  const dir = joinPath(CUSTOM_APPS_DIR, appId);
  await withAppLock(appId, "exclusive", async () => {
    if (await osFs.exists(dir)) await osFs.remove(dir, { recursive: true });
  });
  clearAppAssets(appId);
  await removeInstall(appId, osFs.getUserScope());
}
