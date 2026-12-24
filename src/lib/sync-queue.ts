import { sanitizeUserScopeId } from "@/lib/permissions";
import { logEvent, safePath } from "@/lib/system-log";

export type SyncOperationKind = "upload" | "delete" | "move";
export type SyncOperationStatus = "pending" | "syncing" | "failed" | "conflict";

export interface SyncOperation {
  id: string;
  userId: string;
  path: string;
  targetPath?: string;
  operation: SyncOperationKind;
  status: SyncOperationStatus;
  retryCount: number;
  createdAt: number;
  updatedAt: number;
  nextRetryAt?: number;
  lastError?: string;
  localHash?: string;
  remoteHash?: string;
  content?: string;
  /** Tracks phase 1 of a move so retries only delete the old path without re-uploading. */
  uploadedTarget?: boolean;
}

export interface SyncQueueSnapshot {
  userId: string;
  total: number;
  pendingCount: number;
  syncingCount: number;
  failedCount: number;
  conflictCount: number;
  offline: boolean;
  operations: SyncOperation[];
}

const DB_NAME = "webos-sync-queue";
const DB_VERSION = 2;
const STORE_NAME = "operations";
const BASELINE_STORE_NAME = "remote_baselines";
const MAX_RETRY_BACKOFF_MS = 5 * 60 * 1000;
const BASE_RETRY_BACKOFF_MS = 2_000;

/**
 * Computes a fast deterministic SHA-256-like hex digest (FNV-1a 64-bit pair fallback
 * when SubtleCrypto is unavailable) for conflict detection across devices.
 */
export function computeContentHash(text: string): string {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function computeBackoffMs(retryCount: number): number {
  const mult = Math.pow(2, Math.max(0, retryCount - 1));
  return Math.min(MAX_RETRY_BACKOFF_MS, Math.round(BASE_RETRY_BACKOFF_MS * mult));
}

function makeOpId(): string {
  return `sync-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// In-memory mirror per userId so synchronous reads and tests without IndexedDB stay fast.
const opsByUser = new Map<string, SyncOperation[]>();
const knownRemoteHashesByUser = new Map<string, Map<string, string>>();
const listeners = new Set<() => void>();
const hydrations = new Map<string, Promise<void>>();
let idbPromise: Promise<IDBDatabase | null> | null = null;

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

export function subscribeSyncQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!idbPromise) {
    idbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
            store.createIndex("by_user", "userId", { unique: false });
          }
          if (!db.objectStoreNames.contains(BASELINE_STORE_NAME)) {
            const bStore = db.createObjectStore(BASELINE_STORE_NAME, { keyPath: "key" });
            bStore.createIndex("by_user", "userId", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return idbPromise;
}

async function persistBaseline(userId: string, path: string, hash: string | undefined): Promise<void> {
  const db = await openDb();
  if (!db || !db.objectStoreNames.contains(BASELINE_STORE_NAME)) return;
  const key = `${userId}\0${path}`;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(BASELINE_STORE_NAME, "readwrite");
      const store = tx.objectStore(BASELINE_STORE_NAME);
      if (hash === undefined) store.delete(key);
      else store.put({ key, userId, path, hash, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function persistOp(op: SyncOperation): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function removePersistedOp(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function hydrateSyncQueue(userId: string): Promise<SyncOperation[]> {
  const scope = sanitizeUserScopeId(userId);
  // Every caller waits for the same load: an empty answer while it runs would let
  // a pull overwrite edits that are still waiting to be uploaded.
  let hydration = hydrations.get(scope);
  if (!hydration) {
    hydration = loadPersistedQueue(scope);
    hydrations.set(scope, hydration);
  }
  await hydration;
  return opsByUser.get(scope) ?? [];
}

async function loadPersistedQueue(scope: string): Promise<void> {
  const db = await openDb();
  if (!db) return;

  const loaded = await new Promise<SyncOperation[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const idx = tx.objectStore(STORE_NAME).index("by_user");
      const req = idx.getAll(scope);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as SyncOperation[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  const loadedBaselines = await new Promise<Array<{ path: string; hash: string }>>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(BASELINE_STORE_NAME)) {
        resolve([]);
        return;
      }
      const tx = db.transaction(BASELINE_STORE_NAME, "readonly");
      const idx = tx.objectStore(BASELINE_STORE_NAME).index("by_user");
      const req = idx.getAll(scope);
      req.onsuccess = () =>
        resolve(Array.isArray(req.result) ? (req.result as Array<{ path: string; hash: string }>) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  if (loadedBaselines.length > 0) {
    let map = knownRemoteHashesByUser.get(scope);
    if (!map) {
      map = new Map();
      knownRemoteHashesByUser.set(scope, map);
    }
    for (const row of loadedBaselines) {
      if (row.path && row.hash && !map.has(row.path)) {
        map.set(row.path, row.hash);
      }
    }
  }

  if (loaded.length > 0) {
    const existing = opsByUser.get(scope) ?? [];
    const byId = new Map<string, SyncOperation>();
    for (const op of loaded) {
      // Reset interrupted "syncing" ops back to "pending" after page reload
      if (op.status === "syncing") {
        const resetOp: SyncOperation = { ...op, status: "pending" };
        byId.set(op.id, resetOp);
        void persistOp(resetOp);
      } else {
        byId.set(op.id, op);
      }
    }
    for (const op of existing) byId.set(op.id, op);
    const merged = [...byId.values()].sort((a, b) => a.createdAt - b.createdAt);
    opsByUser.set(scope, merged);
    notifyListeners();
  }
}

export function getKnownRemoteHash(userId: string, path: string): string | undefined {
  return knownRemoteHashesByUser.get(sanitizeUserScopeId(userId))?.get(path);
}

export async function readPersistedRemoteBaseline(
  userId: string,
  path: string,
): Promise<{ hash: string; updatedAt: number } | null> {
  const scope = sanitizeUserScopeId(userId);
  const db = await openDb();
  if (!db || !db.objectStoreNames.contains(BASELINE_STORE_NAME)) return null;
  const key = `${scope}\0${path}`;
  return new Promise<{ hash: string; updatedAt: number } | null>((resolve) => {
    try {
      const tx = db.transaction(BASELINE_STORE_NAME, "readonly");
      const req = tx.objectStore(BASELINE_STORE_NAME).get(key);
      req.onsuccess = () => {
        const row = req.result as { hash?: unknown; updatedAt?: unknown } | undefined;
        if (row && typeof row.hash === "string" && typeof row.updatedAt === "number") {
          resolve({ hash: row.hash, updatedAt: row.updatedAt });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function setKnownRemoteHash(userId: string, path: string, hash: string | undefined): void {
  const scope = sanitizeUserScopeId(userId);
  let map = knownRemoteHashesByUser.get(scope);
  if (!map) {
    map = new Map();
    knownRemoteHashesByUser.set(scope, map);
  }
  if (hash === undefined) map.delete(path);
  else map.set(path, hash);
  void persistBaseline(scope, path, hash);
}

/**
 * Returns queued operations eligible for execution while pausing operations
 * that depend on a path whose earlier operation has failed or conflicted.
 */
export function getRunnableOperations(userId: string, now = Date.now()): SyncOperation[] {
  const scope = sanitizeUserScopeId(userId);
  const ops = opsByUser.get(scope) ?? [];
  const blockedPaths = new Set<string>();
  const runnable: SyncOperation[] = [];

  for (const op of ops) {
    const dependsOnBlocked =
      blockedPaths.has(op.path) || (op.targetPath ? blockedPaths.has(op.targetPath) : false);

    if (dependsOnBlocked) {
      blockedPaths.add(op.path);
      if (op.targetPath) blockedPaths.add(op.targetPath);
      continue;
    }

    if (op.status === "conflict" || op.status === "syncing") {
      blockedPaths.add(op.path);
      if (op.targetPath) blockedPaths.add(op.targetPath);
      continue;
    }

    if (op.status === "failed" && op.nextRetryAt && op.nextRetryAt > now) {
      blockedPaths.add(op.path);
      if (op.targetPath) blockedPaths.add(op.targetPath);
      continue;
    }

    if (op.status === "pending" || (op.status === "failed" && (!op.nextRetryAt || op.nextRetryAt <= now))) {
      runnable.push(op);
      // Block later operations on the same path(s) until this one runs in order
      blockedPaths.add(op.path);
      if (op.targetPath) blockedPaths.add(op.targetPath);
    }
  }
  return runnable;
}

export function listSyncOperations(userId: string): SyncOperation[] {
  const scope = sanitizeUserScopeId(userId);
  return [...(opsByUser.get(scope) ?? [])];
}

export function getSyncQueueSnapshot(userId: string): SyncQueueSnapshot {
  const scope = sanitizeUserScopeId(userId);
  const ops = opsByUser.get(scope) ?? [];
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  let pendingCount = 0;
  let syncingCount = 0;
  let failedCount = 0;
  let conflictCount = 0;
  for (const op of ops) {
    if (op.status === "pending") pendingCount += 1;
    else if (op.status === "syncing") syncingCount += 1;
    else if (op.status === "failed") failedCount += 1;
    else if (op.status === "conflict") conflictCount += 1;
  }
  return {
    userId: scope,
    total: ops.length,
    pendingCount,
    syncingCount,
    failedCount,
    conflictCount,
    offline,
    operations: [...ops],
  };
}

/**
 * Enqueues a sync operation while coalescing redundant pending operations on the
 * same path so upload/rename/delete order remains consistent and compact.
 */
export function enqueueSyncOperation(input: {
  userId: string;
  path: string;
  targetPath?: string;
  operation: SyncOperationKind;
  content?: string;
  localHash?: string;
  remoteHash?: string;
}): SyncOperation {
  const scope = sanitizeUserScopeId(input.userId);
  const now = Date.now();
  const list = [...(opsByUser.get(scope) ?? [])];
  const localHash =
    input.localHash ?? (typeof input.content === "string" ? computeContentHash(input.content) : undefined);

  // A move consumes the old version on either side. Never merge across it.
  let idx = list.length - 1;
  while (idx >= 0 && list[idx].path !== input.path && list[idx].targetPath !== input.path) idx--;
  const previous = list[idx];
  const replaceable = previous && (previous.status === "pending" || previous.status === "failed");
  if (input.operation === "upload") {
    if (replaceable && previous.operation === "upload") {
      const updated: SyncOperation = {
        ...list[idx],
        content: input.content,
        localHash,
        status: "pending",
        retryCount: 0,
        nextRetryAt: undefined,
        lastError: undefined,
        updatedAt: now,
      };
      list[idx] = updated;
      opsByUser.set(scope, list);
      void persistOp(updated);
      notifyListeners();
      return updated;
    }
  } else if (input.operation === "delete" && replaceable && previous.operation !== "move") {
    void removePersistedOp(previous.id);
    list.splice(idx, 1);
  }

  const created: SyncOperation = {
    id: makeOpId(),
    userId: scope,
    path: input.path,
    targetPath: input.targetPath,
    operation: input.operation,
    status: "pending",
    retryCount: 0,
    // IndexedDB returns rows in key order when timestamps tie.
    createdAt: Math.max(now, (list[list.length - 1]?.createdAt ?? 0) + 1),
    updatedAt: now,
    localHash,
    remoteHash: input.remoteHash ?? getKnownRemoteHash(scope, input.path),
    content: input.content,
  };
  list.push(created);
  opsByUser.set(scope, list);
  void persistOp(created);
  notifyListeners();
  return created;
}

export function updateSyncOperation(
  userId: string,
  opId: string,
  patch: Partial<SyncOperation>,
): SyncOperation | null {
  const scope = sanitizeUserScopeId(userId);
  const list = [...(opsByUser.get(scope) ?? [])];
  const idx = list.findIndex((op) => op.id === opId);
  if (idx < 0) return null;
  const updated: SyncOperation = {
    ...list[idx],
    ...patch,
    updatedAt: Date.now(),
  };
  list[idx] = updated;
  opsByUser.set(scope, list);
  void persistOp(updated);
  notifyListeners();
  return updated;
}

export function removeSyncOperation(userId: string, opId: string): void {
  const scope = sanitizeUserScopeId(userId);
  const list = opsByUser.get(scope) ?? [];
  const next = list.filter((op) => op.id !== opId);
  if (next.length !== list.length) {
    opsByUser.set(scope, next);
    void removePersistedOp(opId);
    notifyListeners();
  }
}

export function markSyncOperationFailed(userId: string, opId: string, errorMessage: string): void {
  const scope = sanitizeUserScopeId(userId);
  const current = (opsByUser.get(scope) ?? []).find((op) => op.id === opId);
  if (!current) return;
  const retryCount = current.retryCount + 1;
  logEvent({
    level: "warn",
    source: "sync",
    event: "sync.failed",
    message: `Không đồng bộ được tệp ${safePath(current.path)} (${current.operation})`,
    detail: errorMessage,
  });
  updateSyncOperation(scope, opId, {
    status: "failed",
    retryCount,
    nextRetryAt: Date.now() + computeBackoffMs(retryCount),
    lastError: errorMessage,
  });
}

/** Uploads of `op.path` queued after `op`, up to the next move or delete of that path. */
export function listLaterUploads(userId: string, op: SyncOperation): SyncOperation[] {
  const ops = opsByUser.get(sanitizeUserScopeId(userId)) ?? [];
  const later: SyncOperation[] = [];
  for (const item of ops.slice(ops.findIndex((candidate) => candidate.id === op.id) + 1)) {
    if (item.path !== op.path && item.targetPath !== op.path) continue;
    if (item.operation !== "upload") break;
    later.push(item);
  }
  return later;
}

export function markSyncOperationConflict(
  userId: string,
  opId: string,
  remoteHash: string,
  errorMessage = "Tệp đã bị chỉnh sửa trên thiết bị khác.",
): void {
  const path = (opsByUser.get(sanitizeUserScopeId(userId)) ?? []).find((op) => op.id === opId)?.path ?? "";
  logEvent({ level: "warn", source: "sync", event: "sync.conflict", message: `Tệp ${safePath(path)} bị sửa ở hai nơi` });
  updateSyncOperation(userId, opId, {
    status: "conflict",
    remoteHash,
    lastError: errorMessage,
  });
}

export function resetFailedOperationsForRetry(userId: string): number {
  const scope = sanitizeUserScopeId(userId);
  const list = opsByUser.get(scope) ?? [];
  let count = 0;
  for (const op of list) {
    if (op.status === "failed") {
      updateSyncOperation(scope, op.id, {
        status: "pending",
        nextRetryAt: undefined,
        lastError: undefined,
      });
      count += 1;
    }
  }
  return count;
}

export function clearSyncQueueForTests(userId?: string): void {
  if (userId) {
    const scope = sanitizeUserScopeId(userId);
    opsByUser.delete(scope);
    knownRemoteHashesByUser.delete(scope);
    hydrations.delete(scope);
  } else {
    opsByUser.clear();
    knownRemoteHashesByUser.clear();
    hydrations.clear();
  }
  notifyListeners();
}
