import { recordInstall, removeInstall } from "@/lib/install-repository";
import { osFs } from "@/lib/os-fs";
import { dirname, joinPath } from "@/lib/path";
import { parseManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import { useShellStore } from "@/store/shell-store";

export const CUSTOM_APPS_DIR = "/home/Apps";

const MAX_PROJECT_FILES = 64;
const MAX_PROJECT_BYTES = 1024 * 1024;

export interface CustomAppPackage {
  manifest: ToolManifest;
  source: string;
  modules?: Record<string, string>;
}

export interface ProjectNode {
  path: string;
  relPath: string;
  name: string;
  kind: "file" | "dir";
  children?: ProjectNode[];
}

/**
 * A save removes the folder and writes it back file by file, so a load in between would run
 * half a package. Loads share the lock, saves and removals hold it alone, in every open tab.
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
      if (skipFiles.has(rel)) continue;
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
    const modules = await collectModules(dir, new Set(["manifest.json", entryRel]));
    return {
      manifest,
      source,
      ...(Object.keys(modules).length > 0 ? { modules } : {}),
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
  options?: { replace?: boolean; templateHash?: string; source?: string },
): Promise<ToolManifest> {
  const manifest = parseManifest(rawManifest, "custom-app");
  if (manifest.engine === "native") {
    throw new Error("Ứng dụng tùy chỉnh chỉ hỗ trợ engine quickjs hoặc autolang");
  }
  return withAppLock(manifest.id, "exclusive", () => writeCustomApp(manifest, source, extraFiles, options));
}

async function writeCustomApp(
  manifest: ToolManifest,
  source: string,
  extraFiles: Record<string, string>,
  options?: { replace?: boolean; templateHash?: string; source?: string },
): Promise<ToolManifest> {
  const dir = joinPath(CUSTOM_APPS_DIR, manifest.id);
  if (options?.replace && (await osFs.exists(dir))) {
    await osFs.remove(dir, { recursive: true });
  }
  await ensureDirRecursive(dir);

  const entryPath = joinPath(dir, manifest.entry);
  await ensureDirRecursive(dirname(entryPath));
  await osFs.writeText(joinPath(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  await osFs.writeText(entryPath, source);

  for (const [relPath, content] of Object.entries(extraFiles)) {
    const cleanRel = relPath.replace(/^\/+/, "");
    if (!cleanRel || cleanRel === "manifest.json" || cleanRel === manifest.entry) continue;
    const fullPath = joinPath(dir, cleanRel);
    await ensureDirRecursive(dirname(fullPath));
    await osFs.writeText(fullPath, content);
  }

  await recordInstall({
    appId: manifest.id,
    version: manifest.version,
    installedAt: Date.now(),
    ...(options?.templateHash ? { templateHash: options.templateHash } : {}),
    ...(options?.source ? { source: options.source } : {}),
  });
  useShellStore.getState().registerApp(manifest);
  return manifest;
}

export async function removeCustomApp(appId: string): Promise<void> {
  const dir = joinPath(CUSTOM_APPS_DIR, appId);
  await withAppLock(appId, "exclusive", async () => {
    if (await osFs.exists(dir)) await osFs.remove(dir, { recursive: true });
  });
  await removeInstall(appId, osFs.getUserScope());
}
