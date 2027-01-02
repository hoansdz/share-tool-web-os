import {
  CUSTOM_APPS_DIR,
  isAppIncomplete,
  listCustomApps,
  loadCustomApp,
  removeCustomApp,
  saveCustomApp,
  type CustomAppPackage,
} from "@/apps/custom-apps";
import { buildProjectManifest, PROJECT_TEMPLATES, RELEASED_STARTER_HASHES, type ProjectTemplate } from "@/apps/native/studio/templates";
import { bundleToSavePayload, parseProjectBundle, type BundleParseResult } from "@/apps/native/studio/studio-project-bundle";
import { listBuiltInApps, nativeManifest } from "@/apps/registry";
import { editorAliases, editorAppId } from "@/lib/editor-links";
import { listInstalls, recordInstall, type InstallRecord } from "@/lib/install-repository";
import { osFs } from "@/lib/os-fs";
import { joinPath } from "@/lib/path";
import { parseManifest, permissionsSchema, type ToolManifest } from "@/runtime/contracts/manifest";
import { setAppAssets } from "@/runtime/shell/app-assets";

export type AppRegistrySource = "system" | "studio-template" | "custom";

export interface AppVersionSnapshot {
  id: string;
  version: string;
  savedAt: number;
  reason: "pre-update" | "manual" | "pre-rollback";
  manifest: ToolManifest;
  source: string;
  modules?: Record<string, string>;
}

export interface AppRegistryEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  installedVersion: string | null;
  latestVersion: string;
  engine: "native" | "autolang" | "quickjs";
  source: AppRegistrySource;
  installed: boolean;
  modified: boolean;
  updateAvailable: boolean;
  aliases: string[];
  supportsMobile: boolean;
  snapshotCount: number;
  /** Source size of the installed package, or of the template when not installed. */
  sizeBytes: number | null;
}

const HISTORY_DIR = joinPath(CUSTOM_APPS_DIR, ".history");
const MAX_SNAPSHOTS_PER_APP = 5;

function fnv1aHex(input: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Deterministic content hash across normalized source files (safe for browser & SSR). */
export function computeFilesHash(files: Record<string, string>): string {
  const canonical = Object.entries(files)
    .filter(([rel]) => rel !== "manifest.json")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([rel, body]) => [rel, body.replace(/\r\n/g, "\n")]);
  const payload = JSON.stringify(canonical);
  return fnv1aHex(payload, 0x811c9dc5) + fnv1aHex(payload, 0x9e3779b9);
}

export function packageFilesMap(pkg: CustomAppPackage): Record<string, string> {
  return {
    [pkg.manifest.entry]: pkg.source,
    ...(pkg.modules ?? {}),
  };
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function buildTemplateManifest(tpl: ProjectTemplate): ToolManifest {
  return buildProjectManifest({
    id: tpl.id,
    name: tpl.name,
    authorName: tpl.author,
    version: tpl.version,
    engine: tpl.engine,
    entry: tpl.entry,
    description: tpl.description,
    fsPaths: tpl.fsPaths,
    multiInstance: tpl.multiInstance,
    supportsMobile: tpl.supportsMobile ?? true,
    mode: tpl.mode,
    terminal: tpl.terminal,
    fileAssociations: tpl.fileAssociations,
    ui: tpl.ui,
  });
}

async function ensureHistoryDir(appId: string): Promise<string> {
  if (!(await osFs.exists(CUSTOM_APPS_DIR))) await osFs.mkdir(CUSTOM_APPS_DIR);
  if (!(await osFs.exists(HISTORY_DIR))) await osFs.mkdir(HISTORY_DIR);
  const appHistoryDir = joinPath(HISTORY_DIR, appId);
  if (!(await osFs.exists(appHistoryDir))) await osFs.mkdir(appHistoryDir);
  return appHistoryDir;
}

export async function listLocalAppSnapshots(appId: string): Promise<AppVersionSnapshot[]> {
  const appHistoryDir = joinPath(HISTORY_DIR, appId);
  try {
    if (!(await osFs.exists(appHistoryDir))) return [];
    const entries = await osFs.list(appHistoryDir);
    const snapshots: AppVersionSnapshot[] = [];
    for (const entry of entries) {
      if (entry.kind !== "file" || !entry.name.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(await osFs.readText(entry.path)) as Partial<AppVersionSnapshot>;
        if (
          parsed &&
          typeof parsed.savedAt === "number" &&
          typeof parsed.source === "string" &&
          parsed.manifest
        ) {
          snapshots.push({
            id: appId,
            version: parsed.version || parsed.manifest.version || "1.0.0",
            savedAt: parsed.savedAt,
            reason:
              parsed.reason === "manual" || parsed.reason === "pre-rollback"
                ? parsed.reason
                : "pre-update",
            manifest: parseManifest(parsed.manifest, `history/${appId}`),
            source: parsed.source,
            ...(parsed.modules ? { modules: parsed.modules } : {}),
          });
        }
      } catch {
        /* skip corrupt snapshot */
      }
    }
    return snapshots.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function saveLocalAppSnapshot(
  appId: string,
  pkg: CustomAppPackage,
  reason: AppVersionSnapshot["reason"],
): Promise<AppVersionSnapshot> {
  const dir = await ensureHistoryDir(appId);
  const existing = await listLocalAppSnapshots(appId);
  const latestSavedAt = existing[0]?.savedAt ?? 0;
  const savedAt = Math.max(Date.now(), latestSavedAt + 1);
  const snapshot: AppVersionSnapshot = {
    id: appId,
    version: pkg.manifest.version,
    savedAt,
    reason,
    manifest: pkg.manifest,
    source: pkg.source,
    ...(pkg.modules ? { modules: pkg.modules } : {}),
  };
  await osFs.writeText(joinPath(dir, `${savedAt}.json`), JSON.stringify(snapshot, null, 2));

  const updated = [snapshot, ...existing];
  for (const stale of updated.slice(MAX_SNAPSHOTS_PER_APP)) {
    await osFs.remove(joinPath(dir, `${stale.savedAt}.json`)).catch(() => undefined);
  }
  return snapshot;
}

export async function createManualAppSnapshot(appId: string): Promise<AppVersionSnapshot | null> {
  const pkg = await loadCustomApp(appId);
  if (!pkg) return null;
  return saveLocalAppSnapshot(appId, pkg, "manual");
}

function detectTemplateStatus(
  pkg: CustomAppPackage,
  tpl: ProjectTemplate,
  installRecord: InstallRecord | undefined,
): { modified: boolean; updateAvailable: boolean; latestVersion: string } {
  const latestManifest = buildTemplateManifest(tpl);
  const latestVersion = latestManifest.version;
  const currentHash = computeFilesHash(packageFilesMap(pkg));
  const latestHash = computeFilesHash(tpl.files);

  if (installRecord?.templateHash) {
    const modified = currentHash !== installRecord.templateHash;
    const updateAvailable =
      latestHash !== installRecord.templateHash ||
      compareVersions(latestVersion, pkg.manifest.version) > 0;
    return { modified, updateAvailable, latestVersion };
  }

  // Older builds lost the hash when the app was opened: recognise released code.
  const released = currentHash !== latestHash && Boolean(RELEASED_STARTER_HASHES[tpl.id]?.includes(currentHash));
  if (released) return { modified: false, updateAvailable: true, latestVersion };

  const modified = currentHash !== latestHash;
  const updateAvailable = compareVersions(latestVersion, pkg.manifest.version) > 0;
  return { modified, updateAvailable, latestVersion };
}

export async function listAppRegistryEntries(): Promise<AppRegistryEntry[]> {
  const [customManifests, installs] = await Promise.all([
    listCustomApps().catch(() => []),
    listInstalls().catch(() => []),
  ]);
  const installById = new Map(installs.map((rec) => [rec.appId, rec]));
  const customById = new Map(customManifests.map((m) => [m.id, m]));
  const templateById = new Map(PROJECT_TEMPLATES.map((t) => [t.id, t]));
  const entries: AppRegistryEntry[] = [];

  for (const item of listBuiltInApps()) {
    const manifest = nativeManifest(item);
    entries.push({
      id: manifest.id,
      name: manifest.name,
      description: manifest.description ?? "",
      version: manifest.version,
      installedVersion: manifest.version,
      latestVersion: manifest.version,
      engine: "native",
      source: "system",
      installed: true,
      modified: false,
      updateAvailable: false,
      aliases: manifest.id === "editor" ? [...editorAliases] : [],
      supportsMobile: Boolean(manifest.supportsMobile),
      snapshotCount: 0,
      sizeBytes: null,
    });
  }

  const seenSandboxIds = new Set<string>();

  for (const tpl of PROJECT_TEMPLATES) {
    if (editorAppId(tpl.id) !== tpl.id) continue;
    seenSandboxIds.add(tpl.id);
    const tplManifest = buildTemplateManifest(tpl);
    const installedManifest = customById.get(tpl.id);
    const pkg = installedManifest ? await loadCustomApp(tpl.id) : null;
    const snapshots = await listLocalAppSnapshots(tpl.id);
    const status = pkg
      ? detectTemplateStatus(pkg, tpl, installById.get(tpl.id))
      : { modified: false, updateAvailable: false, latestVersion: tplManifest.version };

    entries.push({
      id: tpl.id,
      name: installedManifest?.name ?? tpl.name,
      description: installedManifest?.description ?? tpl.description,
      version: installedManifest?.version ?? tplManifest.version,
      installedVersion: installedManifest?.version ?? null,
      latestVersion: status.latestVersion,
      engine: installedManifest?.engine ?? tpl.engine,
      source: "studio-template",
      installed: Boolean(installedManifest),
      modified: status.modified,
      updateAvailable: status.updateAvailable,
      aliases: [],
      supportsMobile: Boolean(installedManifest?.supportsMobile ?? tpl.supportsMobile ?? true),
      snapshotCount: snapshots.length,
      sizeBytes: computeFilesBytes(pkg ? packageFilesMap(pkg) : tpl.files),
    });
  }

  for (const manifest of customManifests) {
    if (seenSandboxIds.has(manifest.id) || editorAppId(manifest.id) !== manifest.id) continue;
    const tpl = templateById.get(manifest.id);
    const [snapshots, pkg] = await Promise.all([
      listLocalAppSnapshots(manifest.id),
      loadCustomApp(manifest.id).catch(() => null),
    ]);
    entries.push({
      id: manifest.id,
      name: manifest.name,
      description: manifest.description ?? "",
      version: manifest.version,
      installedVersion: manifest.version,
      latestVersion: tpl ? buildTemplateManifest(tpl).version : manifest.version,
      engine: manifest.engine,
      source: "custom",
      installed: true,
      modified: false,
      updateAvailable: false,
      aliases: [],
      supportsMobile: Boolean(manifest.supportsMobile),
      snapshotCount: snapshots.length,
      sizeBytes: pkg ? computeFilesBytes(packageFilesMap(pkg)) : null,
    });
  }

  return entries;
}

export async function updateAppFromTemplate(
  appId: string,
  options?: { overwriteModified?: boolean; closeWindows?: (id: string) => void },
): Promise<{
  ok: boolean;
  status: "updated" | "up-to-date" | "modified-confirm-needed" | "no-template";
  manifest?: ToolManifest;
  snapshot?: AppVersionSnapshot;
}> {
  const tpl = PROJECT_TEMPLATES.find((t) => t.id === appId);
  if (!tpl) {
    return { ok: false, status: "no-template" };
  }

  const [existing, installs] = await Promise.all([
    loadCustomApp(appId),
    listInstalls().catch(() => []),
  ]);
  const installRecord = installs.find((r) => r.appId === appId);

  let snapshot: AppVersionSnapshot | undefined;
  if (existing) {
    const status = detectTemplateStatus(existing, tpl, installRecord);
    if (!status.updateAvailable && !status.modified) {
      return { ok: true, status: "up-to-date", manifest: existing.manifest };
    }
    if (status.modified && !options?.overwriteModified) {
      return { ok: false, status: "modified-confirm-needed", manifest: existing.manifest };
    }
    snapshot = await saveLocalAppSnapshot(appId, existing, "pre-update");
  }

  options?.closeWindows?.(appId);

  const manifestObj = buildTemplateManifest(tpl);
  const entryRel = manifestObj.entry;
  const entrySource = tpl.files[entryRel] ?? "";
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(tpl.files)) {
    if (k !== "manifest.json" && k !== entryRel) extra[k] = v;
  }

  const templateHash = computeFilesHash(tpl.files);
  const manifest = await saveCustomApp(manifestObj, entrySource, extra, {
    replace: true,
    templateHash,
    source: "studio-template",
  });

  return { ok: true, status: "updated", manifest, snapshot };
}

export interface StoreReleaseEntry {
  id: string;
  name: string;
  latestVersion: string;
  sha256: string;
  publishedAt: string;
  fileName: string;
  rawBytes: number;
  compactBytes: number;
  savedBytes: number;
  excludedPaths: string[];
  testsPassed: number;
  versions: string[];
  supportsMobile?: boolean;
}

export interface PublicBundleDiff {
  appId: string;
  name: string;
  localVersion: string;
  remoteVersion: string;
  localBytes: number;
  remoteBytes: number;
  byteDiff: number;
  changedFiles: string[];
  bundleUrl: string;
  /** `computeFilesHash` of the installed files. */
  localHash: string;
  /** True when the remote manifest declares different permissions than the installed copy. */
  permissionsChanged?: boolean;
  source?: "public-bundle" | "store-release";
}

function canonicalPermissions(permissions: unknown): string {
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize).sort();
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([, entry]) => entry !== undefined && entry !== false)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, entry]) => [k, normalize(entry)]),
      );
    }
    return value;
  };
  return JSON.stringify(normalize(permissions));
}

function hasPermissionsChange(localPermissions: unknown, remotePermissions: unknown): boolean {
  // A raw manifest leaves defaults out while an installed one has them filled in, so fill in both.
  const local = permissionsSchema.safeParse(localPermissions ?? {});
  const remote = permissionsSchema.safeParse(remotePermissions ?? {});
  if (!local.success || !remote.success) return false;
  return canonicalPermissions(local.data) !== canonicalPermissions(remote.data);
}

const UTF8_ENCODER = new TextEncoder();

function normalizeText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** Measures normalized UTF-8 byte length across source files (excluding manifest.json). */
export function computeFilesBytes(files: Record<string, string>): number {
  let total = 0;
  for (const [rel, body] of Object.entries(files)) {
    if (rel === "manifest.json") continue;
    total += UTF8_ENCODER.encode(normalizeText(body)).byteLength;
  }
  return total;
}

/** Compares two file maps by UTF-8 byte count and normalized content hash. */
export function compareFilesMaps(
  localFiles: Record<string, string>,
  remoteFiles: Record<string, string>,
): { localBytes: number; remoteBytes: number; byteDiff: number; changedFiles: string[]; changed: boolean } {
  const localBytes = computeFilesBytes(localFiles);
  const remoteBytes = computeFilesBytes(remoteFiles);
  const allKeys = new Set([...Object.keys(localFiles), ...Object.keys(remoteFiles)]);
  const changedFiles: string[] = [];

  for (const key of allKeys) {
    if (key === "manifest.json") continue;
    const hasLocal = key in localFiles;
    const hasRemote = key in remoteFiles;
    if (!hasLocal || !hasRemote) {
      changedFiles.push(key);
      continue;
    }
    if (normalizeText(localFiles[key]) !== normalizeText(remoteFiles[key])) {
      changedFiles.push(key);
    }
  }

  changedFiles.sort((a, b) => a.localeCompare(b));
  return {
    localBytes,
    remoteBytes,
    byteDiff: remoteBytes - localBytes,
    changedFiles,
    changed: changedFiles.length > 0 || localBytes !== remoteBytes || computeFilesHash(localFiles) !== computeFilesHash(remoteFiles),
  };
}

/** Apps that ship a public `<id>.webos-project.json`, so callers never probe for missing ones. */
export async function listPublicBundleIds(): Promise<Set<string>> {
  const response = await fetch("/api/apps/public-bundles", { cache: "no-store" });
  if (!response.ok) throw new Error(`Không đọc được danh sách gói (${response.status}).`);
  const list: unknown = await response.json();
  return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : []);
}

/** Lists published App Store releases from the server; returns `[]` when unavailable. */
export async function listStoreReleases(): Promise<StoreReleaseEntry[]> {
  if (typeof fetch !== "function") return [];
  try {
    const response = await fetch("/api/apps/store-releases", { cache: "no-store" });
    if (!response.ok) return [];
    const body = (await response.json()) as { apps?: unknown };
    if (!body || !Array.isArray(body.apps)) return [];
    return body.apps.filter(
      (item): item is StoreReleaseEntry =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as StoreReleaseEntry).id === "string" &&
        typeof (item as StoreReleaseEntry).latestVersion === "string",
    );
  } catch {
    return [];
  }
}

/** Downloads and validates a published App Store bundle using `parseProjectBundle`. */
export async function fetchStoreReleaseBundle(
  appId: string,
  version?: string,
): Promise<BundleParseResult> {
  if (typeof fetch !== "function") {
    return { ok: false, error: "Môi trường hiện tại không hỗ trợ tải gói phát hành." };
  }
  const params = new URLSearchParams({ id: appId });
  if (version) params.set("version", version);
  try {
    const response = await fetch(`/api/apps/store-releases?${params.toString()}`, { cache: "no-store" });
    if (!response.ok) {
      return { ok: false, error: `Không tìm thấy gói phát hành (${response.status}).` };
    }
    return parseProjectBundle(await response.text());
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : "Không thể tải gói phát hành.",
    };
  }
}

/** Installs or updates an app directly from a published App Store release. */
export async function updateAppFromStoreRelease(
  appId: string,
  options?: { version?: string; closeWindows?: (id: string) => void },
): Promise<{ ok: boolean; manifest?: ToolManifest; snapshot?: AppVersionSnapshot; error?: string }> {
  const parsed = await fetchStoreReleaseBundle(appId, options?.version);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }

  const existing = await loadCustomApp(appId);
  const snapshot = existing ? await saveLocalAppSnapshot(appId, existing, "pre-update") : undefined;

  options?.closeWindows?.(appId);

  const payload = bundleToSavePayload(parsed.bundle);
  const templateHash = computeFilesHash(parsed.bundle.files);
  const manifest = await saveCustomApp(payload.manifest, payload.source, payload.extraFiles, {
    replace: true,
    templateHash,
    source: "store-release",
    ...(parsed.bundle.assets ? { assets: parsed.bundle.assets } : {}),
  });
  if (parsed.bundle.assets) {
    setAppAssets(parsed.bundle.manifest.id, parsed.bundle.assets);
  }
  return { ok: true, manifest, snapshot };
}

/**
 * Checks installed apps in `~/Apps/<id>` against published store releases and public
 * `<id>.webos-project.json` bundles by measuring UTF-8 byte counts and file hashes
 * without overwriting local changes.
 */
export async function detectPublicBundleUpdates(appIds?: string[]): Promise<PublicBundleDiff[]> {
  if (typeof fetch !== "function") return [];
  const customManifests = await listCustomApps().catch(() => []);
  if (customManifests.length === 0) return [];
  const [published, storeReleases, installs] = await Promise.all([
    listPublicBundleIds().catch(() => new Set<string>()),
    listStoreReleases(),
    listInstalls().catch(() => []),
  ]);
  const releasesById = new Map(storeReleases.map((entry) => [entry.id, entry]));
  const installById = new Map(installs.map((rec) => [rec.appId, rec]));
  const targets = customManifests.filter(
    (m) => (published.has(m.id) || releasesById.has(m.id)) && (!appIds?.length || appIds.includes(m.id)),
  );
  const updates: PublicBundleDiff[] = [];

  for (const manifest of targets) {
    if (editorAppId(manifest.id) !== manifest.id) continue;

    const release = releasesById.get(manifest.id);
    let sameVersionStoreRelease = false;
    if (release) {
      const releaseCmp = compareVersions(release.latestVersion, manifest.version);
      if (releaseCmp <= 0 && installById.get(manifest.id)?.source === "store-release") {
        // Still fall through to public-bundle below to detect permission-only updates at the same version.
        sameVersionStoreRelease = true;
      } else if (releaseCmp > 0) {
        try {
          const parsed = await fetchStoreReleaseBundle(manifest.id, release.latestVersion);
          if (parsed.ok) {
            const localPkg = await loadCustomApp(manifest.id);
            if (!localPkg) continue;
            const localFiles = packageFilesMap(localPkg);
            const diff = compareFilesMaps(localFiles, parsed.bundle.files);
            const permissionsChanged = hasPermissionsChange(localPkg.manifest.permissions, parsed.bundle.manifest.permissions);
            const params = new URLSearchParams({ id: manifest.id, version: release.latestVersion });
            updates.push({
              appId: manifest.id,
              name: manifest.name,
              localVersion: manifest.version,
              remoteVersion: release.latestVersion,
              localBytes: diff.localBytes,
              remoteBytes: diff.remoteBytes,
              byteDiff: diff.byteDiff,
              changedFiles: diff.changedFiles,
              bundleUrl: `/api/apps/store-releases?${params.toString()}`,
              localHash: computeFilesHash(localFiles),
              ...(permissionsChanged ? { permissionsChanged: true } : {}),
              source: "store-release",
            });
            continue;
          }
        } catch {
          /* fall back to static public bundle if available */
        }
      }
    }

    if (!published.has(manifest.id)) continue;
    const bundleUrl = `/apps/${encodeURIComponent(manifest.id)}/${encodeURIComponent(manifest.id)}.webos-project.json`;
    try {
      const response = await fetch(bundleUrl, { cache: "no-store" });
      if (!response.ok) continue;
      const bundle = (await response.json()) as {
        manifest?: { version?: string; name?: string; permissions?: unknown };
        files?: Record<string, string>;
      };
      if (!bundle?.files || typeof bundle.files !== "object") continue;

      const localPkg = await loadCustomApp(manifest.id);
      if (!localPkg) continue;

      const localFiles = packageFilesMap(localPkg);
      const diff = compareFilesMaps(localFiles, bundle.files);
      const remoteVersion = String(bundle.manifest?.version ?? manifest.version);
      const versionCmp = compareVersions(remoteVersion, manifest.version);
      const permissionsChanged =
        versionCmp >= 0 && Boolean(bundle.manifest) && hasPermissionsChange(localPkg.manifest.permissions, bundle.manifest?.permissions);
      if (sameVersionStoreRelease && !permissionsChanged) continue;
      // A release may change only the manifest (for example permissions or version).
      if (diff.changed || versionCmp > 0 || permissionsChanged) {
        updates.push({
          appId: manifest.id,
          name: manifest.name,
          localVersion: manifest.version,
          remoteVersion,
          localBytes: diff.localBytes,
          remoteBytes: diff.remoteBytes,
          byteDiff: diff.byteDiff,
          changedFiles: diff.changedFiles,
          bundleUrl,
          localHash: computeFilesHash(localFiles),
          ...(permissionsChanged ? { permissionsChanged: true } : {}),
          source: "public-bundle",
        });
      }
    } catch {
      /* app has no public bundle or network unavailable */
    }
  }

  return updates;
}

export async function updateAppFromPublicBundle(
  appId: string,
  options?: { closeWindows?: (id: string) => void },
): Promise<{ ok: boolean; manifest?: ToolManifest; snapshot?: AppVersionSnapshot; error?: string }> {
  const bundleUrl = `/apps/${encodeURIComponent(appId)}/${encodeURIComponent(appId)}.webos-project.json`;
  const response = await fetch(bundleUrl, { cache: "no-store" });
  if (!response.ok) {
    return { ok: false, error: `Không tìm thấy gói cập nhật (${response.status}).` };
  }
  const bundle = (await response.json()) as {
    manifest?: unknown;
    files?: Record<string, string>;
  };
  if (!bundle?.manifest || !bundle?.files || typeof bundle.files !== "object") {
    return { ok: false, error: "Gói cập nhật không hợp lệ." };
  }

  const parsedManifest = parseManifest(bundle.manifest);
  const existing = await loadCustomApp(appId);
  const snapshot = existing ? await saveLocalAppSnapshot(appId, existing, "pre-update") : undefined;

  options?.closeWindows?.(appId);

  const entryRel = parsedManifest.entry;
  const entrySource = bundle.files[entryRel] ?? "";
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(bundle.files)) {
    if (k !== "manifest.json" && k !== entryRel) extra[k] = v;
  }

  const templateHash = computeFilesHash(bundle.files);
  const manifest = await saveCustomApp(parsedManifest, entrySource, extra, {
    replace: true,
    templateHash,
    source: "public-bundle",
  });
  return { ok: true, manifest, snapshot };
}

/**
 * Downloads a starter or store app again when its manifest or entry file is gone, for example
 * after an update that was cut off. Returns false when there is nothing to repair or no
 * released copy at least as new as the one installed.
 */
export async function repairIncompleteApp(appId: string): Promise<boolean> {
  if (!(await isAppIncomplete(appId))) return false;
  const localVersion = (await listCustomApps()).find(({ id }) => id === appId)?.version;
  const isOlder = (version: string) => localVersion !== undefined && compareVersions(version, localVersion) < 0;

  const tpl = PROJECT_TEMPLATES.find(({ id }) => id === appId);
  const record = (await listInstalls().catch(() => [])).find((item) => item.appId === appId);
  if (tpl && record?.source !== "public-bundle") {
    if (isOlder(buildTemplateManifest(tpl).version)) return false;
    return (await updateAppFromTemplate(appId, { overwriteModified: true })).ok;
  }

  if (!(await listPublicBundleIds()).has(appId)) return false;
  const name = encodeURIComponent(appId);
  const response = await fetch(`/apps/${name}/manifest.json`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Không tải lại được ứng dụng (${response.status}).`);
  if (isOlder(parseManifest(await response.json(), appId).version)) return false;
  const { ok, error } = await updateAppFromPublicBundle(appId);
  if (!ok) throw new Error(error);
  return true;
}

/** Hashes of every bundle version released so far, written by `npm run sync:bundles`. */
async function loadBundleHistory(): Promise<Record<string, string[]>> {
  const response = await fetch("/apps/bundle-history.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`Không đọc được lịch sử gói (${response.status}).`);
  return (await response.json()) as Record<string, string[]>;
}

const newerHere = (local: string, page: string) =>
  `Bản trên máy (${local}) mới hơn trang đang mở (${page})`;

/** Explicit allow-list of retired app IDs that are automatically uninstalled on startup. */
export const RETIRED_APP_IDS: ReadonlyArray<{ id: string; name: string; reason: string }> = [
  { id: "qa-studio-lab", name: "QA Studio Lab", reason: "Ứng dụng ngừng hỗ trợ" },
  { id: "note", name: "Lịch & Tự động hóa (bản cũ)", reason: "Đã gộp vào Lịch & Tự động hóa hệ thống" },
];

export interface AutoUpdateResult {
  /** Names of the apps that now run the latest code. */
  updated: string[];
  /** The part of `updated` whose code was edited or rolled back; the old code is in the version history. */
  overwritten: string[];
  failed: Array<{ name: string; error: string }>;
  /** Left alone because the copy here is newer than the page that is open. */
  skipped: Array<{ name: string; reason: string }>;
  /** Present when retired apps declared in RETIRED_APP_IDS were automatically removed. */
  removed?: Array<{ id: string; name: string; reason: string }>;
}

/**
 * Brings every installed starter and public bundle app to the latest released code without
 * asking, including copies that were edited or rolled back. The one exception is a copy
 * released after this page or server, which an old tab must not downgrade.
 * Also uninstalls apps explicitly listed in RETIRED_APP_IDS.
 */
export async function autoUpdateApps(): Promise<AutoUpdateResult> {
  const result: AutoUpdateResult = { updated: [], overwritten: [], failed: [], skipped: [] };
  const removed: Array<{ id: string; name: string; reason: string }> = [];
  const attempt = async (name: string, edited: boolean, update: () => Promise<{ ok: boolean; error?: string }>) => {
    try {
      const { ok, error } = await update();
      if (ok) {
        result.updated.push(name);
        if (edited) result.overwritten.push(name);
      } else result.failed.push({ name, error: error ?? "không rõ lý do" });
    } catch (cause) {
      result.failed.push({ name, error: cause instanceof Error ? cause.message : String(cause) });
    }
  };
  const installById = new Map((await listInstalls()).map((record) => [record.appId, record]));
  const customApps = await listCustomApps();
  const presentIds = new Set([...installById.keys(), ...customApps.map((app) => app.id)]);

  // Automatically remove explicitly retired apps first.
  for (const retired of RETIRED_APP_IDS) {
    if (!presentIds.has(retired.id)) continue;
    try {
      await removeCustomApp(retired.id);
      presentIds.delete(retired.id);
      installById.delete(retired.id);
      removed.push(retired);
    } catch (cause) {
      result.failed.push({
        name: retired.name,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }

  if (removed.length > 0) result.removed = removed;

  // Damaged apps first: the checks below cannot load them and would pass them over.
  for (const id of presentIds) {
    try {
      if (!(await repairIncompleteApp(id))) continue;
      result.updated.push((await loadCustomApp(id))?.manifest.name ?? id);
    } catch (cause) {
      result.failed.push({ name: id, error: cause instanceof Error ? cause.message : String(cause) });
    }
  }

  // Published store releases take precedence whenever their version is newer.
  const storeReleases = await listStoreReleases();
  const handledByStoreRelease = new Set<string>();
  const sameVersionStoreReleases = new Set<string>();
  for (const release of storeReleases) {
    if (editorAppId(release.id) !== release.id) continue;
    const pkg = await loadCustomApp(release.id).catch(() => null);
    if (!pkg) continue;
    const record = installById.get(release.id);
    const newer = compareVersions(release.latestVersion, pkg.manifest.version);
    if (newer === 0 && record?.source === "store-release") {
      sameVersionStoreReleases.add(release.id);
      continue;
    }
    if (newer <= 0) continue;
    handledByStoreRelease.add(release.id);
    const localHash = computeFilesHash(packageFilesMap(pkg));
    const edited = Boolean(record?.templateHash && record.templateHash !== localHash);
    await attempt(pkg.manifest.name || release.name, edited, () =>
      updateAppFromStoreRelease(release.id, { version: release.latestVersion }),
    );
  }

  for (const tpl of PROJECT_TEMPLATES) {
    if (handledByStoreRelease.has(tpl.id)) continue;
    const record = installById.get(tpl.id);
    if (record?.source === "public-bundle") continue;
    const pkg = await loadCustomApp(tpl.id).catch(() => null);
    if (!pkg) continue;
    const latestVersion = buildTemplateManifest(tpl).version;
    const localHash = computeFilesHash(packageFilesMap(pkg));
    const newer = compareVersions(latestVersion, pkg.manifest.version);
    if (newer === 0 && localHash === computeFilesHash(tpl.files)) continue;
    const skip = () => result.skipped.push({ name: tpl.name, reason: newerHere(pkg.manifest.version, latestVersion) });
    if (newer < 0) {
      skip();
      continue;
    }
    const released = Boolean(RELEASED_STARTER_HASHES[tpl.id]?.includes(localHash));
    const untouched = released || record?.templateHash === localHash;
    // Installed as is, yet unknown here: a release newer than this page.
    if (newer === 0 && untouched && !released) {
      skip();
      continue;
    }
    const edited = !untouched && localHash !== computeFilesHash(tpl.files);
    await attempt(tpl.name, edited, () => updateAppFromTemplate(tpl.id, { overwriteModified: true }));
  }

  const templateIds = new Set(PROJECT_TEMPLATES.map((tpl) => tpl.id));
  const diffs = (await detectPublicBundleUpdates()).filter(
    (diff) =>
      !handledByStoreRelease.has(diff.appId) &&
      diff.source !== "store-release" &&
      (!sameVersionStoreReleases.has(diff.appId) || diff.permissionsChanged === true) &&
      (!templateIds.has(diff.appId) || installById.get(diff.appId)?.source === "public-bundle"),
  );
  if (diffs.length === 0) return result;
  const history = await loadBundleHistory();
  for (const diff of diffs) {
    const newer = compareVersions(diff.remoteVersion, diff.localVersion);
    const released = Boolean(history[diff.appId]?.includes(diff.localHash));
    const untouched = released || installById.get(diff.appId)?.templateHash === diff.localHash;
    if (newer < 0 || (newer === 0 && untouched && !released && !diff.permissionsChanged)) {
      result.skipped.push({
        name: diff.name,
        reason: newerHere(diff.localVersion, diff.remoteVersion),
      });
      continue;
    }
    await attempt(diff.name, !untouched, () => updateAppFromPublicBundle(diff.appId));
  }
  return result;
}

export async function rollbackLocalApp(
  appId: string,
  savedAt: number,
  options?: { closeWindows?: (id: string) => void },
): Promise<{ ok: boolean; manifest?: ToolManifest; error?: string }> {
  const snapshots = await listLocalAppSnapshots(appId);
  const target = snapshots.find((s) => s.savedAt === savedAt);
  if (!target) {
    return { ok: false, error: "Không tìm thấy bản sao lưu phiên bản đã chọn." };
  }

  const current = await loadCustomApp(appId);
  if (current) {
    await saveLocalAppSnapshot(appId, current, "pre-rollback");
  }

  options?.closeWindows?.(appId);

  const manifest = await saveCustomApp(target.manifest, target.source, target.modules ?? {}, {
    replace: true,
    source: "rollback",
  });
  await recordInstall({
    appId: manifest.id,
    version: manifest.version,
    installedAt: Date.now(),
    source: "rollback",
  });

  return { ok: true, manifest };
}
