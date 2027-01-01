import {
  INSTALLED_APPS_SYNC_PATH,
  mergeInstallLists,
  mergeRemoteInstalls,
  parseInstallList,
} from "@/lib/install-repository";
import { HOME, basename, joinPath, normalizeFsPath } from "@/lib/path";
import { sanitizeUserScopeId } from "@/lib/permissions";
import { decodeStorageName, encodeStoragePath } from "@/lib/storage-key";
import { indexClassifiedFileMeta } from "@/lib/supabase-tables";
import {
  computeContentHash,
  enqueueSyncOperation,
  getKnownRemoteHash,
  getRunnableOperations,
  getSyncQueueSnapshot,
  hydrateSyncQueue,
  listLaterUploads,
  listSyncOperations,
  markSyncOperationConflict,
  markSyncOperationFailed,
  readPersistedRemoteBaseline,
  removeSyncOperation,
  resetFailedOperationsForRetry,
  setKnownRemoteHash,
  updateSyncOperation,
  type SyncOperation,
} from "@/lib/sync-queue";
import { createClient } from "@/utils/supabase/client";

export const SUPABASE_USERS_BUCKET = "users";

export type CloudSyncState = "idle" | "syncing" | "synced" | "local-only" | "error" | "offline" | "conflict";

export interface CloudStorageStatus {
  state: CloudSyncState;
  bucket: string;
  prefix: string;
  objectCount: number;
  pendingCount: number;
  failedCount: number;
  conflictCount: number;
  lastSyncAt: number | null;
  message: string;
}

export interface RemoteUserObject {
  name: string;
  path: string;
  size: number;
  updatedAt: number;
}

const statusByUser = new Map<string, CloudStorageStatus>();
const statusListeners = new Set<() => void>();
const pendingUploads = new Map<string, ReturnType<typeof setTimeout>>();

function defaultStatus(userId: string): CloudStorageStatus {
  const scope = sanitizeUserScopeId(userId);
  return {
    state: "local-only",
    bucket: SUPABASE_USERS_BUCKET,
    prefix: `${scope}/home`,
    objectCount: 0,
    pendingCount: 0,
    failedCount: 0,
    conflictCount: 0,
    lastSyncAt: null,
    message: "Đang dùng bộ nhớ cục bộ, sẵn sàng đồng bộ với Supabase users.",
  };
}

function setStatus(userId: string, patch: Partial<CloudStorageStatus>): void {
  const scope = sanitizeUserScopeId(userId);
  const next = { ...(statusByUser.get(scope) ?? defaultStatus(scope)), ...patch };
  statusByUser.set(scope, next);
  for (const listener of statusListeners) listener();
}

export function getCloudStorageStatus(userId: string): CloudStorageStatus {
  const scope = sanitizeUserScopeId(userId);
  return statusByUser.get(scope) ?? defaultStatus(scope);
}

export function subscribeCloudStorageStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export function toUsersBucketKey(userId: string, virtualPath: string): string {
  const scope = sanitizeUserScopeId(userId);
  const normalized = normalizeFsPath(virtualPath);
  const relative = normalized === HOME ? "" : normalized.slice(HOME.length + 1);
  return relative ? `${scope}/home/${encodeStoragePath(relative)}` : `${scope}/home`;
}

function classifyStorageError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("bucket") && lower.includes("not found")) {
    return "Chưa tạo bucket 'users' trên Supabase Storage; đang lưu cục bộ trên máy.";
  }
  if (lower.includes("row-level security") || lower.includes("unauthorized") || lower.includes("403")) {
    return "Chính sách truy cập bucket 'users' chưa mở cho phiên hiện tại; đang lưu cục bộ.";
  }
  return message;
}

type StorageBucket = ReturnType<NonNullable<ReturnType<typeof createClient>>["storage"]["from"]>;

const LIST_PAGE_SIZE = 200;
const LIST_CACHE_TTL_MS = 10_000;
const LIST_WALK_CONCURRENCY = 8;

interface ListCacheEntry {
  objects: RemoteUserObject[];
  expiresAt: number;
}

const listCache = new Map<string, ListCacheEntry>();
const inFlightLists = new Map<string, Promise<RemoteUserObject[]>>();
const listCacheGeneration = new Map<string, number>();

export function invalidateUserObjectListCache(userId?: string): void {
  if (!userId) {
    listCache.clear();
    inFlightLists.clear();
    for (const [scope, gen] of listCacheGeneration) {
      listCacheGeneration.set(scope, gen + 1);
    }
    return;
  }
  const scope = sanitizeUserScopeId(userId);
  listCache.delete(scope);
  inFlightLists.delete(scope);
  listCacheGeneration.set(scope, (listCacheGeneration.get(scope) ?? 0) + 1);
}

/** Reads a whole folder; one `list` call returns at most a page of entries. */
async function listWholeFolder(bucket: StorageBucket, prefix: string) {
  const entries: NonNullable<Awaited<ReturnType<StorageBucket["list"]>>["data"]> = [];
  for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
    const { data, error } = await bucket.list(prefix, {
      limit: LIST_PAGE_SIZE,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) return { data: null, error };
    entries.push(...(data ?? []));
    if ((data?.length ?? 0) < LIST_PAGE_SIZE) return { data: entries, error: null };
  }
}

export async function listSupabaseUserObjects(
  userId: string,
  options?: { force?: boolean },
): Promise<RemoteUserObject[]> {
  const supabase = createClient();
  const scope = sanitizeUserScopeId(userId);
  if (!supabase) {
    setStatus(scope, { state: "local-only", message: "Chưa cấu hình kết nối Supabase." });
    return [];
  }

  const force = options?.force === true;
  if (force) {
    invalidateUserObjectListCache(scope);
  } else {
    const cached = listCache.get(scope);
    if (cached && cached.expiresAt > Date.now()) {
      return [...cached.objects];
    }
    const inFlight = inFlightLists.get(scope);
    if (inFlight) {
      return inFlight.then((items) => [...items]);
    }
  }

  const generation = listCacheGeneration.get(scope) ?? 0;
  const bucket = supabase.storage.from(SUPABASE_USERS_BUCKET);

  let current: Promise<RemoteUserObject[]> | null = null;
  const task = (async (): Promise<RemoteUserObject[]> => {
    setStatus(scope, { state: "syncing", message: "Đang kiểm tra kho lưu trữ users..." });
    const results: RemoteUserObject[] = [];
    const queue: Array<{ prefix: string; virtualDir: string }> = [{ prefix: `${scope}/home`, virtualDir: HOME }];

    try {
      await new Promise<void>((resolve, reject) => {
        let active = 0;
        let settled = false;
        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          if (err) reject(err);
          else resolve();
        };

        const pump = () => {
          if (settled) return;
          while (active < LIST_WALK_CONCURRENCY && queue.length > 0) {
            const current = queue.shift()!;
            active += 1;
            void listWholeFolder(bucket, current.prefix)
              .then(({ data, error }) => {
                if (settled) return;
                if (error) {
                  finish(new Error(classifyStorageError(error.message)));
                  return;
                }
                if (data) {
                  for (const entry of data) {
                    if (!entry.name || entry.name === ".emptyFolderPlaceholder") continue;
                    const childPrefix = `${current.prefix}/${entry.name}`;
                    const name = decodeStorageName(entry.name);
                    const childVirtual = joinPath(current.virtualDir, name);
                    if (entry.id === null) {
                      queue.push({ prefix: childPrefix, virtualDir: childVirtual });
                    } else {
                      const meta = (entry.metadata ?? {}) as { size?: number };
                      results.push({
                        name,
                        path: childVirtual,
                        size: typeof meta.size === "number" ? meta.size : 0,
                        updatedAt: entry.updated_at ? Date.parse(entry.updated_at) || Date.now() : Date.now(),
                      });
                    }
                  }
                }
              })
              .catch((cause: unknown) => {
                if (settled) return;
                finish(cause instanceof Error ? cause : new Error(String(cause)));
              })
              .finally(() => {
                active -= 1;
                if (settled) return;
                if (queue.length === 0 && active === 0) finish();
                else pump();
              });
          }
        };

        pump();
      });

      if ((listCacheGeneration.get(scope) ?? 0) === generation) {
        listCache.set(scope, { objects: results, expiresAt: Date.now() + LIST_CACHE_TTL_MS });
      }
      setStatus(scope, {
        state: "synced",
        objectCount: results.length,
        lastSyncAt: Date.now(),
        message: `Đã kết nối bucket users (${results.length} tệp từ xa).`,
      });
      return results;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setStatus(scope, {
        state: "local-only",
        message,
      });
      return [];
    } finally {
      if (current && inFlightLists.get(scope) === current) {
        inFlightLists.delete(scope);
      }
    }
  })();

  current = task;
  inFlightLists.set(scope, task);
  return task.then((items) => [...items]);
}

/** Uploads one file and returns the error to show, or null on success. Does not touch the shared status. */
async function putUserFile(scope: string, virtualPath: string, text: string): Promise<string | null> {
  const supabase = createClient();
  if (!supabase) return "Chưa cấu hình Supabase.";

  const key = toUsersBucketKey(scope, virtualPath);
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const { error } = await supabase.storage.from(SUPABASE_USERS_BUCKET).upload(key, blob, {
    upsert: true,
    contentType: "text/plain;charset=utf-8",
  });

  if (error) return classifyStorageError(error.message);

  invalidateUserObjectListCache(scope);
  void indexClassifiedFileMeta(scope, virtualPath, blob.size).catch(() => undefined);
  return null;
}

export async function uploadFileToSupabaseUsers(userId: string, virtualPath: string, text: string): Promise<boolean> {
  const scope = sanitizeUserScopeId(userId);
  if (!createClient()) return false;
  const error = await putUserFile(scope, virtualPath, text);
  if (error !== null) {
    setStatus(scope, { state: "local-only", message: error });
    return false;
  }
  setStatus(scope, {
    state: "synced",
    lastSyncAt: Date.now(),
    message: `Đã đồng bộ ${virtualPath} lên bucket users.`,
  });
  return true;
}

async function downloadUserFile(userId: string, virtualPath: string) {
  const supabase = createClient();
  if (!supabase) return { text: null, error: new Error("Chưa cấu hình Supabase.") };
  const key = toUsersBucketKey(userId, virtualPath);
  const { data, error } = await supabase.storage.from(SUPABASE_USERS_BUCKET).download(
    key,
    // A cached copy looks like another device's edit and raises a false conflict.
    { cacheNonce: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
    { cache: "no-store" },
  );
  return { text: error || !data ? null : await data.text(), error };
}

export async function downloadFileFromSupabaseUsers(userId: string, virtualPath: string): Promise<string | null> {
  return (await downloadUserFile(userId, virtualPath)).text;
}

/**
 * Cloud text used to detect a conflict; `null` only when the file does not exist.
 * Any other failure throws: treating it as "no file" would overwrite another device's edit.
 */
async function readRemoteForConflictCheck(userId: string, virtualPath: string): Promise<string | null> {
  const { text, error } = await downloadUserFile(userId, virtualPath);
  if (!error) return text;
  const { code, statusCode } = error as { code?: string; statusCode?: string };
  if (code === "NoSuchKey" || String(statusCode) === "404") return null;
  throw error;
}

async function collectRemoteKeysUnderPrefix(
  supabase: NonNullable<ReturnType<typeof createClient>>,
  prefix: string,
): Promise<string[]> {
  const bucket = supabase.storage.from(SUPABASE_USERS_BUCKET);
  if (typeof bucket.list !== "function") return [];
  const keys: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    try {
      const { data, error } = await listWholeFolder(bucket, dir);
      if (error || !data) return;
      for (const entry of data) {
        if (!entry.name) continue;
        const child = `${dir}/${entry.name}`;
        if (entry.id === null) {
          await walk(child);
        } else {
          keys.push(child);
        }
      }
    } catch {
      /* fall back to direct key deletion */
    }
  };
  await walk(prefix);
  return keys;
}

export async function removeFileFromSupabaseUsers(userId: string, virtualPath: string): Promise<boolean> {
  const supabase = createClient();
  const scope = sanitizeUserScopeId(userId);
  if (!supabase) return false;

  const key = toUsersBucketKey(scope, virtualPath);
  const nestedKeys = await collectRemoteKeysUnderPrefix(supabase, key);
  const targets = nestedKeys.length > 0 ? [...nestedKeys, key] : [key];

  // Delete in batches to avoid exceeding storage API request limits.
  for (let i = 0; i < targets.length; i += 100) {
    const chunk = targets.slice(i, i + 100);
    const { error } = await supabase.storage.from(SUPABASE_USERS_BUCKET).remove(chunk);
    if (error) {
      setStatus(scope, {
        state: "local-only",
        message: classifyStorageError(error.message),
      });
      return false;
    }
  }
  invalidateUserObjectListCache(scope);
  setStatus(scope, {
    state: "synced",
    lastSyncAt: Date.now(),
    message: `Đã cập nhật xóa tệp trên bucket users.`,
  });
  return true;
}

const flushingUsers = new Set<string>();
const resolvingOps = new Set<string>();
const suppressedUploads = new Map<string, number>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
const registeredOnlineUsers = new Set<string>();
let onlineListenerBound = false;

function scheduleRetryTimer(userId: string): void {
  const scope = sanitizeUserScopeId(userId);
  const existing = retryTimers.get(scope);
  if (existing) {
    clearTimeout(existing);
    retryTimers.delete(scope);
  }
  if (typeof window === "undefined" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return;
  }
  const snap = getSyncQueueSnapshot(scope);
  const nextAt = snap.operations
    .filter((op) => op.status === "failed" && typeof op.nextRetryAt === "number")
    .reduce<number | null>((min, op) => {
      const t = op.nextRetryAt!;
      return min === null || t < min ? t : min;
    }, null);
  if (nextAt === null) return;
  const delay = Math.max(500, nextAt - Date.now());
  retryTimers.set(
    scope,
    setTimeout(() => {
      retryTimers.delete(scope);
      void flushUserSyncQueue(scope);
    }, delay),
  );
}

function refreshQueueStatus(userId: string): void {
  const scope = sanitizeUserScopeId(userId);
  const snap = getSyncQueueSnapshot(scope);
  if (snap.offline) {
    setStatus(scope, {
      state: "offline",
      pendingCount: snap.pendingCount,
      failedCount: snap.failedCount,
      conflictCount: snap.conflictCount,
      message: "Ngoại tuyến — Đã lưu trên thiết bị",
    });
    return;
  }
  if (snap.conflictCount > 0) {
    setStatus(scope, {
      state: "conflict",
      pendingCount: snap.pendingCount,
      failedCount: snap.failedCount,
      conflictCount: snap.conflictCount,
      message: `${snap.conflictCount} tệp xung đột`,
    });
    return;
  }
  if (snap.syncingCount > 0) {
    setStatus(scope, {
      state: "syncing",
      pendingCount: snap.pendingCount + snap.syncingCount,
      failedCount: snap.failedCount,
      conflictCount: snap.conflictCount,
      message: `Đang đồng bộ ${snap.pendingCount + snap.syncingCount} tệp`,
    });
    return;
  }
  if (snap.failedCount > 0) {
    setStatus(scope, {
      state: "error",
      pendingCount: snap.pendingCount,
      failedCount: snap.failedCount,
      conflictCount: snap.conflictCount,
      message: `${snap.failedCount} tệp chưa đồng bộ`,
    });
    return;
  }
  if (snap.pendingCount > 0) {
    setStatus(scope, {
      state: "syncing",
      pendingCount: snap.pendingCount,
      failedCount: 0,
      conflictCount: 0,
      message: `Đang đồng bộ ${snap.pendingCount} tệp`,
    });
    return;
  }
  setStatus(scope, {
    state: "synced",
    pendingCount: 0,
    failedCount: 0,
    conflictCount: 0,
    lastSyncAt: Date.now(),
    message: "Đã đồng bộ",
  });
}

function bindOnlineListener(userId: string): void {
  const scope = sanitizeUserScopeId(userId);
  registeredOnlineUsers.add(scope);
  if (onlineListenerBound || typeof window === "undefined") return;
  onlineListenerBound = true;
  window.addEventListener("online", () => {
    for (const uid of registeredOnlineUsers) {
      resetFailedOperationsForRetry(uid);
      void flushUserSyncQueue(uid);
    }
  });
  window.addEventListener("offline", () => {
    for (const uid of registeredOnlineUsers) {
      const existing = retryTimers.get(uid);
      if (existing) {
        clearTimeout(existing);
        retryTimers.delete(uid);
      }
      refreshQueueStatus(uid);
    }
  });
}

/** Writes a file on this device without queueing it for upload again. */
async function writeWithoutUpload(scope: string, path: string, text: string): Promise<void> {
  const { osFs } = await import("@/lib/os-fs");
  const key = `${scope}:${normalizeFsPath(path)}`;
  suppressedUploads.set(key, (suppressedUploads.get(key) ?? 0) + 1);
  try {
    await osFs.writeText(path, text);
  } finally {
    const remaining = (suppressedUploads.get(key) ?? 1) - 1;
    if (remaining <= 0) suppressedUploads.delete(key);
    else suppressedUploads.set(key, remaining);
  }
}

const checkedConflicts = new Set<string>();

/**
 * The install list is written by WebOS on every device, so the user cannot judge
 * which copy is right. Joins both copies into `op` and drops the uploads it replaces.
 * Returns null for any other file, or when this device's list is damaged.
 */
async function mergeInstallListConflict(scope: string, op: SyncOperation, remote: string): Promise<SyncOperation | null> {
  if (op.operation !== "upload" || op.path !== INSTALLED_APPS_SYNC_PATH) return null;
  const { osFs } = await import("@/lib/os-fs");
  if (sanitizeUserScopeId(osFs.getUserScope()) !== scope) return null;
  const theirs = parseInstallList(remote) ?? [];
  // Later saves are written from the local records, so those must know the cloud's entries first.
  await mergeRemoteInstalls(theirs, scope, (appId) => osFs.exists(`/home/Apps/${appId}/manifest.json`));

  const later = listLaterUploads(scope, op);
  const own = parseInstallList((later.at(-1) ?? op).content ?? "");
  if (!own) return null;
  const content = JSON.stringify(mergeInstallLists(own, theirs));
  const merged = updateSyncOperation(scope, op.id, {
    // An upload in flight must stay marked as such, or a new save would be folded into it.
    status: op.status === "syncing" ? "syncing" : "pending",
    content,
    localHash: computeContentHash(content),
    remoteHash: computeContentHash(remote),
    lastError: undefined,
  });
  for (const superseded of later) removeSyncOperation(scope, superseded.id);
  await writeWithoutUpload(scope, op.path, content).catch((cause: unknown) => {
    console.warn("Chưa ghi được danh sách ứng dụng đã gộp", cause);
  });
  return merged;
}

/**
 * A conflict is false when the cloud still holds the version this device last synced.
 * Requeue the newest local save instead of asking the user to choose. Checked once per page load.
 */
async function releaseFalseConflicts(scope: string): Promise<void> {
  for (const op of listSyncOperations(scope)) {
    if (op.status !== "conflict" || op.operation !== "upload" || checkedConflicts.has(op.id)) continue;
    const baseline = getKnownRemoteHash(scope, op.path);
    if (!baseline && op.path !== INSTALLED_APPS_SYNC_PATH) continue;
    const remote = await downloadFileFromSupabaseUsers(scope, op.path);
    if (remote === null) continue;
    checkedConflicts.add(op.id);
    if (!baseline || computeContentHash(remote) !== baseline) {
      await mergeInstallListConflict(scope, op, remote).catch((cause: unknown) => {
        console.warn("Chưa gộp được danh sách ứng dụng đã cài", cause);
      });
      continue;
    }
    const uploads = [op, ...listLaterUploads(scope, op)];
    const newest = uploads.pop()!;
    updateSyncOperation(scope, newest.id, { status: "pending", remoteHash: baseline, lastError: undefined });
    for (const superseded of uploads) removeSyncOperation(scope, superseded.id);
  }
}

/** Files uploaded at the same time. A path is only once in a batch, and moves and deletes run alone. */
const UPLOAD_CONCURRENCY = 6;

type OperationOutcome = "synced" | "failed" | "conflict" | "skipped";

const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

async function runSyncOperation(scope: string, candidate: SyncOperation): Promise<OperationOutcome> {
  // An earlier network request may have yielded to a newer save or delete.
  let op = updateSyncOperation(scope, candidate.id, { status: "syncing" });
  if (!op) return "skipped";
  refreshQueueStatus(scope);

  try {
    if (op.operation === "upload" && typeof op.content === "string") {
      // Conflict detection: compare known remote hash against live remote content if present
      const knownRemote = op.remoteHash ?? getKnownRemoteHash(scope, op.path);
      const localHash = op.localHash ?? computeContentHash(op.content);
      if (knownRemote) {
        const remoteNow = await readRemoteForConflictCheck(scope, op.path);
        if (remoteNow !== null) {
          const remoteNowHash = computeContentHash(remoteNow);
          if (remoteNowHash === localHash) {
            setKnownRemoteHash(scope, op.path, localHash);
            for (const later of listLaterUploads(scope, op)) {
              updateSyncOperation(scope, later.id, { remoteHash: localHash });
            }
            removeSyncOperation(scope, op.id);
            return "synced";
          }
          if (remoteNowHash !== knownRemote && remoteNowHash !== op.localHash) {
            // Re-read persisted baseline in case another tab of this browser uploaded this version.
            const persisted = await readPersistedRemoteBaseline(scope, op.path);
            if (persisted && persisted.hash === remoteNowHash && candidate.updatedAt > persisted.updatedAt) {
              setKnownRemoteHash(scope, op.path, persisted.hash);
            } else {
              const merged = await mergeInstallListConflict(scope, op, remoteNow);
              if (!merged) {
                markSyncOperationConflict(scope, op.id, remoteNowHash);
                return "conflict";
              }
              op = merged;
            }
          }
        }
      }
      const content = op.content ?? "";
      const uploadError = await putUserFile(scope, op.path, content);
      if (uploadError === null) {
        setStatus(scope, { lastSyncAt: Date.now() });
        const uploadedHash = op.localHash ?? computeContentHash(content);
        setKnownRemoteHash(scope, op.path, uploadedHash);
        // Saves queued during this upload build on it, not on the version before it.
        for (const later of listLaterUploads(scope, op)) {
          updateSyncOperation(scope, later.id, { remoteHash: uploadedHash });
        }
        removeSyncOperation(scope, op.id);
        return "synced";
      } else {
        markSyncOperationFailed(scope, op.id, uploadError);
        return "failed";
      }
    } else if (op.operation === "delete") {
      const ok = await removeFileFromSupabaseUsers(scope, op.path);
      if (ok) {
        setKnownRemoteHash(scope, op.path, undefined);
        removeSyncOperation(scope, op.id);
        return "synced";
      } else {
        markSyncOperationFailed(scope, op.id, getCloudStorageStatus(scope).message);
        return "failed";
      }
    } else if (op.operation === "move" && op.targetPath) {
      let uploaded = Boolean(op.uploadedTarget);
      let movedHash = op.localHash;
      if (!uploaded) {
        const content = op.content ?? (await downloadFileFromSupabaseUsers(scope, op.path));
        if (content === null) {
          markSyncOperationFailed(scope, op.id, "Không đọc được tệp nguồn khi di chuyển.");
          return "failed";
        }
        // Check target conflict before overwriting if we have a known baseline
        const targetBaseline = getKnownRemoteHash(scope, op.targetPath);
        if (targetBaseline) {
          const targetNow = await readRemoteForConflictCheck(scope, op.targetPath);
          if (targetNow !== null) {
            const targetNowHash = computeContentHash(targetNow);
            if (targetNowHash !== targetBaseline) {
              markSyncOperationConflict(
                scope,
                op.id,
                targetNowHash,
                "Tệp đích đã bị chỉnh sửa trên thiết bị khác.",
              );
              return "conflict";
            }
          }
        }
        movedHash = computeContentHash(content);
        const okUpload = await uploadFileToSupabaseUsers(scope, op.targetPath, content);
        if (!okUpload) {
          markSyncOperationFailed(scope, op.id, getCloudStorageStatus(scope).message);
          return "failed";
        }
        uploaded = true;
        updateSyncOperation(scope, op.id, { uploadedTarget: true, localHash: movedHash });
        setKnownRemoteHash(scope, op.targetPath, movedHash);
      }

      const removedSource = await removeFileFromSupabaseUsers(scope, op.path);
      if (!removedSource) {
        // Keep op in queue with uploadedTarget=true so retry only deletes source without re-uploading!
        markSyncOperationFailed(
          scope,
          op.id,
          `Đã tải tệp đích nhưng chưa xóa được tệp nguồn: ${getCloudStorageStatus(scope).message}`,
        );
        return "failed";
      }
      setKnownRemoteHash(scope, op.path, undefined);
      removeSyncOperation(scope, op.id);
      return "synced";
    }
  } catch {
    // A rejected storage request must not leave the path stuck in syncing.
    markSyncOperationFailed(scope, op.id, "Không thể đồng bộ tệp. Sẽ thử lại.");
    return "failed";
  }
  return "skipped";
}

export async function flushUserSyncQueue(userId: string): Promise<{ synced: number; failed: number; conflicts: number }> {
  const scope = sanitizeUserScopeId(userId);
  bindOnlineListener(scope);
  if (flushingUsers.has(scope)) return { synced: 0, failed: 0, conflicts: 0 };
  flushingUsers.add(scope);
  let synced = 0;
  let failed = 0;
  let conflicts = 0;
  const maxDrainPasses = 64;

  try {
    await hydrateSyncQueue(scope);
    if (isOffline()) {
      refreshQueueStatus(scope);
      return { synced: 0, failed: 0, conflicts: 0 };
    }
    await releaseFalseConflicts(scope);

    for (let pass = 0; pass < maxDrainPasses; pass += 1) {
      if (isOffline()) {
        break;
      }
      const ops = getRunnableOperations(scope, Date.now());
      if (ops.length === 0) break;

      let passSynced = 0;
      const tally = (outcome: OperationOutcome) => {
        if (outcome === "synced") {
          synced += 1;
          passSynced += 1;
        } else if (outcome === "failed") failed += 1;
        else if (outcome === "conflict") conflicts += 1;
        // The other files may still be uploading: never leave "synced" on screen meanwhile.
        refreshQueueStatus(scope);
      };
      for (let next = 0; next < ops.length; ) {
        if (ops[next].operation !== "upload") {
          tally(await runSyncOperation(scope, ops[next]));
          next += 1;
          continue;
        }
        let end = next;
        while (end < ops.length && ops[end].operation === "upload") end += 1;
        const uploads = ops.slice(next, end);
        const worker = async (): Promise<void> => {
          while (uploads.length > 0 && !isOffline()) tally(await runSyncOperation(scope, uploads.shift()!));
        };
        await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));
        next = end;
      }

      // Stop if no operation succeeded in this pass to prevent spinning.
      if (passSynced === 0) break;
    }
  } finally {
    flushingUsers.delete(scope);
    refreshQueueStatus(scope);
    scheduleRetryTimer(scope);
  }
  return { synced, failed, conflicts };
}

export async function resolveSyncConflict(
  userId: string,
  opId: string,
  resolution: "keep-local" | "use-cloud",
): Promise<{ ok: boolean; error?: string }> {
  const scope = sanitizeUserScopeId(userId);
  const opKey = `${scope}\0${opId}`;
  if (resolvingOps.has(opKey)) {
    return { ok: false, error: "Đang xử lý xung đột, vui lòng chờ." };
  }
  if (flushingUsers.has(scope)) {
    return { ok: false, error: "Đang đồng bộ, vui lòng thử lại sau." };
  }

  resolvingOps.add(opKey);
  flushingUsers.add(scope);
  let shouldContinueQueue = false;

  try {
    await hydrateSyncQueue(scope);
    const ops = listSyncOperations(scope);
    const idx = ops.findIndex((item) => item.id === opId);
    if (idx < 0) {
      return { ok: false, error: "Không tìm thấy thao tác xung đột." };
    }
    const op = ops[idx];
    if (op.status !== "conflict") {
      return { ok: false, error: "Thao tác này không còn ở trạng thái xung đột." };
    }
    if (op.operation !== "upload") {
      return {
        ok: false,
        error: "Chưa hỗ trợ tự động xử lý xung đột di chuyển hoặc xóa. Vui lòng kiểm tra tệp thủ công.",
      };
    }

    const pathUploads: SyncOperation[] = [op];
    for (let i = idx + 1; i < ops.length; i += 1) {
      const later = ops[i];
      if (later.path !== op.path && later.targetPath !== op.path) continue;
      if (later.operation === "move" || later.operation === "delete") {
        return {
          ok: false,
          error: "Có thao tác di chuyển hoặc xóa đang chờ trên tệp này. Chưa thể tự động xử lý để tránh mất dữ liệu.",
        };
      }
      if (later.path === op.path && later.operation === "upload") {
        pathUploads.push(later);
      }
    }

    const newestUpload = pathUploads[pathUploads.length - 1];
    if (typeof newestUpload.content !== "string") {
      return { ok: false, error: "Không có nội dung trên máy để xử lý xung đột." };
    }

    const remoteContent = await downloadFileFromSupabaseUsers(scope, op.path);
    if (remoteContent === null) {
      return { ok: false, error: "Không thể tải bản trên đám mây. Chưa có thay đổi nào được thực hiện." };
    }

    const liveHash = computeContentHash(remoteContent);
    if (op.remoteHash && liveHash !== op.remoteHash) {
      updateSyncOperation(scope, op.id, { remoteHash: liveHash });
      return {
        ok: false,
        error: "Bản trên đám mây đã thay đổi thêm một lần nữa. Vui lòng chọn lại cách xử lý.",
      };
    }

    const normalizedPath = normalizeFsPath(op.path);
    const clearDebounce = () => {
      const timerKey = `${scope}:${op.path}`;
      const prev = pendingUploads.get(timerKey);
      if (prev) {
        clearTimeout(prev);
        pendingUploads.delete(timerKey);
      }
      const normKey = `${scope}:${normalizedPath}`;
      const prevNorm = pendingUploads.get(normKey);
      if (prevNorm) {
        clearTimeout(prevNorm);
        pendingUploads.delete(normKey);
      }
    };

    if (resolution === "keep-local") {
      const localContent = newestUpload.content;
      const localHash = newestUpload.localHash ?? computeContentHash(localContent);
      const uploaded = await uploadFileToSupabaseUsers(scope, op.path, localContent);
      if (!uploaded) {
        return { ok: false, error: getCloudStorageStatus(scope).message || "Không thể tải bản trên máy lên." };
      }
      setKnownRemoteHash(scope, op.path, localHash);
      clearDebounce();
      for (const item of pathUploads) {
        removeSyncOperation(scope, item.id);
      }
      shouldContinueQueue = true;
      return { ok: true };
    }

    // use-cloud: back up local version to ~/Documents first; abort on failure with nothing lost.
    const backupId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const backupPath = `/home/Documents/${basename(op.path)}.${backupId}.draft.txt`;

    const { osFs } = await import("@/lib/os-fs");
    try {
      await osFs.writeText(backupPath, newestUpload.content);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return { ok: false, error: `Không thể sao lưu bản trên máy vào ~/Documents: ${message}` };
    }

    try {
      await writeWithoutUpload(scope, op.path, remoteContent);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return {
        ok: false,
        error: `Đã sao lưu bản trên máy tại ${backupPath}, nhưng chưa ghi được bản trên đám mây: ${message}`,
      };
    }

    clearDebounce();
    for (const item of pathUploads) {
      removeSyncOperation(scope, item.id);
    }
    setKnownRemoteHash(scope, op.path, liveHash);
    shouldContinueQueue = true;
    return { ok: true };
  } finally {
    resolvingOps.delete(opKey);
    flushingUsers.delete(scope);
    refreshQueueStatus(scope);
    scheduleRetryTimer(scope);
    if (shouldContinueQueue) {
      void flushUserSyncQueue(scope);
    }
  }
}

export async function retryUserSyncQueue(userId: string): Promise<void> {
  const scope = sanitizeUserScopeId(userId);
  resetFailedOperationsForRetry(scope);
  await flushUserSyncQueue(scope);
}

export function queueUserFileUpload(userId: string, virtualPath: string, text: string): void {
  const scope = sanitizeUserScopeId(userId);
  const normalized = normalizeFsPath(virtualPath);
  if ((suppressedUploads.get(`${scope}:${normalized}`) ?? 0) > 0) {
    return;
  }
  bindOnlineListener(scope);
  // Persist immediately in IndexedDB queue so reloads/closes never drop edits.
  enqueueSyncOperation({
    userId: scope,
    path: virtualPath,
    operation: "upload",
    content: text,
  });
  refreshQueueStatus(scope);

  const timerKey = `${scope}:${virtualPath}`;
  const prev = pendingUploads.get(timerKey);
  if (prev) clearTimeout(prev);

  pendingUploads.set(
    timerKey,
    setTimeout(() => {
      pendingUploads.delete(timerKey);
      void flushUserSyncQueue(scope);
    }, 800),
  );
}

export function queueUserFileDelete(userId: string, virtualPath: string): void {
  const scope = sanitizeUserScopeId(userId);
  bindOnlineListener(scope);
  const timerKey = `${scope}:${virtualPath}`;
  const prev = pendingUploads.get(timerKey);
  if (prev) {
    clearTimeout(prev);
    pendingUploads.delete(timerKey);
  }
  enqueueSyncOperation({
    userId: scope,
    path: virtualPath,
    operation: "delete",
  });
  refreshQueueStatus(scope);
  void flushUserSyncQueue(scope);
}

export function queueUserFileMove(userId: string, fromPath: string, toPath: string, content?: string): void {
  const scope = sanitizeUserScopeId(userId);
  bindOnlineListener(scope);
  enqueueSyncOperation({
    userId: scope,
    path: fromPath,
    targetPath: toPath,
    operation: "move",
    content,
  });
  refreshQueueStatus(scope);
  void flushUserSyncQueue(scope);
}
