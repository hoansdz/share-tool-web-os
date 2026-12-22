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
  void listInstalls()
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

export async function listInstalls(): Promise<InstallRecord[]> {
  const db = await getDb();
  if (!db) return [...memoryInstalls.values()];
  return db.getAll("installs");
}

export async function recordInstall(record: InstallRecord): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryInstalls.set(record.appId, record);
  } else {
    await db.put("installs", record);
  }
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

export async function removeInstall(appId: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryInstalls.delete(appId);
  } else {
    await db.delete("installs", appId);
  }
  emitChange();
  notifySync();
}

/**
 * Merges remote install records into the local store, keeping the newest entry per appId.
 * Returns the number of records added or updated locally.
 */
export async function mergeRemoteInstalls(remoteRecords: InstallRecord[]): Promise<number> {
  if (remoteRecords.length === 0) return 0;
  const local = await listInstalls();
  const byId = new Map(local.map((item) => [item.appId, item]));
  const db = await getDb();
  let updated = 0;

  for (const remote of remoteRecords) {
    if (!remote?.appId || typeof remote.appId !== "string") continue;
    const existing = byId.get(remote.appId);
    if (existing && (existing.installedAt ?? 0) >= (remote.installedAt ?? 0)) continue;
    if (!db) {
      memoryInstalls.set(remote.appId, remote);
    } else {
      await db.put("installs", remote);
    }
    byId.set(remote.appId, remote);
    updated += 1;
  }

  if (updated > 0) emitChange();
  return updated;
}
