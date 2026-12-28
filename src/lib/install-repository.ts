import { openDB, type DBSchema, type IDBPDatabase } from "idb";

/**
 * Local-first install records. Phase 2 replaces the write path with Supabase
 * while keeping this interface (see src/store/README.md).
 */
export interface InstallRecord {
  appId: string;
  version: string;
  installedAt: number;
  templateHash?: string;
  source?: string;
  /** Set when the app was uninstalled: `installedAt` is then the removal time. */
  removed?: boolean;
  /** Account that uninstalled it. This store is shared by every account on the browser. */
  removedBy?: string;
}

/** Cloud copy of the install records. Every device of the account writes it. */
export const INSTALLED_APPS_SYNC_PATH = "/home/.webos/installed-apps.json";

/** Records in a synced list, or null when the text is not a list. */
export function parseInstallList(text: string): InstallRecord[] | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return null;
    return (parsed as InstallRecord[]).filter((item) => typeof item?.appId === "string" && item.appId !== "");
  } catch {
    return null;
  }
}

/** Joins two synced lists, keeping the newest entry per app. `own` wins a tie. */
export function mergeInstallLists(own: InstallRecord[], other: InstallRecord[]): InstallRecord[] {
  const byId = new Map(own.map((item) => [item.appId, item]));
  for (const item of other) {
    const existing = byId.get(item.appId);
    if (!existing || (item.installedAt ?? 0) > (existing.installedAt ?? 0)) byId.set(item.appId, item);
  }
  return [...byId.values()];
}

interface WebOSDB extends DBSchema {
  installs: {
    key: string;
    value: InstallRecord;
  };
}

let dbPromise: Promise<IDBPDatabase<WebOSDB>> | null = null;
const memoryInstalls = new Map<string, InstallRecord>();
const listeners = new Set<() => void>();
let syncHandler: ((records: InstallRecord[]) => void) | null = null;

/** Register a cloud sync hook called after local install records change. */
export function setInstallSyncHandler(handler: ((records: InstallRecord[]) => void) | null): void {
  syncHandler = handler;
}

function notifySync(): void {
  if (!syncHandler) return;
  void listAllRecords()
    .then((records) => {
      syncHandler?.(records);
    })
    .catch(() => undefined);
}

/** Notify mounted Store/Settings views after any install record change. */
export function subscribeInstalls(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitChange(): void {
  for (const listener of listeners) listener();
}

function getDb() {
  if (typeof indexedDB === "undefined") return null;
  if (!dbPromise) {
    dbPromise = openDB<WebOSDB>("webos", 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("installs")) {
          db.createObjectStore("installs", { keyPath: "appId" });
        }
      },
    });
  }
  return dbPromise;
}

async function listAllRecords(): Promise<InstallRecord[]> {
  const db = await getDb();
  if (!db) return [...memoryInstalls.values()];
  return db.getAll("installs");
}

async function putRecord(record: InstallRecord): Promise<void> {
  const db = await getDb();
  if (!db) memoryInstalls.set(record.appId, record);
  else await db.put("installs", record);
}

export async function listInstalls(): Promise<InstallRecord[]> {
  return (await listAllRecords()).filter((record) => !record.removed);
}

/** Records one account may send to the cloud: installs plus its own removals. */
export function syncableInstalls(records: InstallRecord[], scope: string): InstallRecord[] {
  return records.filter((record) => !record.removed || record.removedBy === scope);
}

export async function listSyncableInstalls(scope: string): Promise<InstallRecord[]> {
  return syncableInstalls(await listAllRecords(), scope);
}

export async function recordInstall(record: InstallRecord): Promise<void> {
  await putRecord(record);
  emitChange();
  notifySync();
}

/**
 * Makes sure an opened app has an install record. An existing record is kept,
 * because its `templateHash` and `source` decide whether the app can be updated.
 */
export async function recordLaunch(appId: string, version: string): Promise<void> {
  const existing = (await listInstalls()).find((record) => record.appId === appId);
  if (existing?.version === version) return;
  await recordInstall({ ...existing, appId, version, installedAt: Date.now() });
}

/**
 * Uninstalls an app. A removal marker replaces the record, otherwise the copy
 * still listed in the cloud would bring the app back on the next sync.
 */
export async function removeInstall(appId: string, scope: string): Promise<void> {
  const existing = (await listAllRecords()).find((record) => record.appId === appId);
  await putRecord({
    appId,
    version: existing?.version ?? "0.0.0",
    installedAt: Math.max(Date.now(), (existing?.installedAt ?? 0) + 1),
    removed: true,
    removedBy: scope,
  });
  emitChange();
  notifySync();
}

/**
 * Merges remote install records into the local store, keeping the newest entry per appId.
 * A removal made by another account on this browser does not count, and a remote
 * removal is ignored while `hasLocalFiles` says the app is still on this device.
 * Returns the number of records added or updated locally.
 */
export async function mergeRemoteInstalls(
  remoteRecords: InstallRecord[],
  scope: string,
  hasLocalFiles: (appId: string) => Promise<boolean> = async () => false,
): Promise<number> {
  if (remoteRecords.length === 0) return 0;
  const local = await listSyncableInstalls(scope);
  const byId = new Map(local.map((item) => [item.appId, item]));
  let updated = 0;

  for (const remote of remoteRecords) {
    if (!remote?.appId || typeof remote.appId !== "string") continue;
    const existing = byId.get(remote.appId);
    if (existing && (existing.installedAt ?? 0) >= (remote.installedAt ?? 0)) continue;
    if (remote.removed && (await hasLocalFiles(remote.appId))) continue;
    const next = remote.removed ? { ...remote, removedBy: scope } : remote;
    await putRecord(next);
    byId.set(next.appId, next);
    updated += 1;
  }

  if (updated > 0) emitChange();
  return updated;
}
