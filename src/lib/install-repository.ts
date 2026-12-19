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
}

export async function removeInstall(appId: string): Promise<void> {
  const db = await getDb();
  if (!db) {
    memoryInstalls.delete(appId);
  } else {
    await db.delete("installs", appId);
  }
  emitChange();
}
