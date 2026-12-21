import { HOME, joinPath, normalizeFsPath } from "@/lib/path";
import { sanitizeUserScopeId } from "@/lib/permissions";
import { indexClassifiedFileMeta } from "@/lib/supabase-tables";
import {
  computeContentHash,
  enqueueSyncOperation,
  getKnownRemoteHash,
  getSyncQueueSnapshot,
  hydrateSyncQueue,
  markSyncOperationConflict,
  markSyncOperationFailed,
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
  return relative ? `${scope}/home/${relative}` : `${scope}/home`;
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

export async function listSupabaseUserObjects(userId: string): Promise<RemoteUserObject[]> {
  const supabase = createClient();
  const scope = sanitizeUserScopeId(userId);
  if (!supabase) {
    setStatus(scope, { state: "local-only", message: "Chưa cấu hình kết nối Supabase." });
    return [];
  }

  setStatus(scope, { state: "syncing", message: "Đang kiểm tra kho lưu trữ users..." });
  const results: RemoteUserObject[] = [];

  const walk = async (prefix: string, virtualDir: string): Promise<void> => {
    const { data, error } = await supabase.storage.from(SUPABASE_USERS_BUCKET).list(prefix, {
      limit: 200,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw new Error(classifyStorageError(error.message));
    if (!data) return;

    await Promise.all(
      data.map(async (entry) => {
        if (!entry.name || entry.name === ".emptyFolderPlaceholder") return;
        const childPrefix = `${prefix}/${entry.name}`;
        const childVirtual = joinPath(virtualDir, entry.name);
        if (entry.id === null) {
          await walk(childPrefix, childVirtual);
          return;
        }
        const meta = (entry.metadata ?? {}) as { size?: number };
        results.push({
          name: entry.name,
          path: childVirtual,
          size: typeof meta.size === "number" ? meta.size : 0,
          updatedAt: entry.updated_at ? Date.parse(entry.updated_at) || Date.now() : Date.now(),
        });
      }),
    );
  };

  try {
    await walk(`${scope}/home`, HOME);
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
  }
}

export async function uploadFileToSupabaseUsers(userId: string, virtualPath: string, text: string): Promise<boolean> {
  const supabase = createClient();
  const scope = sanitizeUserScopeId(userId);
  if (!supabase) return false;

  const key = toUsersBucketKey(scope, virtualPath);
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const { error } = await supabase.storage.from(SUPABASE_USERS_BUCKET).upload(key, blob, {
    upsert: true,
    contentType: "text/plain;charset=utf-8",
  });

  if (error) {
    setStatus(scope, {
      state: "local-only",
      message: classifyStorageError(error.message),
    });
    return false;
  }

  void indexClassifiedFileMeta(scope, virtualPath, blob.size).catch(() => undefined);
  setStatus(scope, {
    state: "synced",
    lastSyncAt: Date.now(),
    message: `Đã đồng bộ ${virtualPath} lên bucket users.`,
  });
  return true;
}

export async function downloadFileFromSupabaseUsers(userId: string, virtualPath: string): Promise<string | null> {
  const supabase = createClient();
  if (!supabase) return null;
  const key = toUsersBucketKey(userId, virtualPath);
  const { data, error } = await supabase.storage.from(SUPABASE_USERS_BUCKET).download(key);
  if (error || !data) return null;
  return data.text();
}

export async function removeFileFromSupabaseUsers(userId: string, virtualPath: string): Promise<boolean> {
  const supabase = createClient();
  const scope = sanitizeUserScopeId(userId);
  if (!supabase) return false;

  const key = toUsersBucketKey(scope, virtualPath);
  const { error } = await supabase.storage.from(SUPABASE_USERS_BUCKET).remove([key]);
  if (error) {
    setStatus(scope, {
      state: "local-only",
      message: classifyStorageError(error.message),
    });
    return false;
  }
  setStatus(scope, {
    state: "synced",
    lastSyncAt: Date.now(),
    message: `Đã cập nhật xóa tệp trên bucket users.`,
  });
  return true;
}

const flushingUsers = new Set<string>();
let onlineListenerBound = false;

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
  if (onlineListenerBound || typeof window === "undefined") return;
  onlineListenerBound = true;
  window.addEventListener("online", () => {
    resetFailedOperationsForRetry(userId);
    void flushUserSyncQueue(userId);
  });
  window.addEventListener("offline", () => {
    refreshQueueStatus(userId);
  });
}

export async function flushUserSyncQueue(userId: string): Promise<{ synced: number; failed: number; conflicts: number }> {
  const scope = sanitizeUserScopeId(userId);
  if (flushingUsers.has(scope)) return { synced: 0, failed: 0, conflicts: 0 };
  flushingUsers.add(scope);
  let synced = 0;
  let failed = 0;
  let conflicts = 0;

  try {
    await hydrateSyncQueue(scope);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      refreshQueueStatus(scope);
      return { synced: 0, failed: 0, conflicts: 0 };
    }

    const now = Date.now();
    const ops = getSyncQueueSnapshot(scope).operations.filter(
      (op: SyncOperation) =>
        op.status === "pending" || (op.status === "failed" && (!op.nextRetryAt || op.nextRetryAt <= now)),
    );

    for (const op of ops) {
      updateSyncOperation(scope, op.id, { status: "syncing" });
      refreshQueueStatus(scope);

      if (op.operation === "upload" && typeof op.content === "string") {
        // Conflict detection: compare known remote hash against live remote content if present
        const knownRemote = op.remoteHash ?? getKnownRemoteHash(scope, op.path);
        if (knownRemote) {
          const remoteNow = await downloadFileFromSupabaseUsers(scope, op.path);
          if (remoteNow !== null) {
            const remoteNowHash = computeContentHash(remoteNow);
            if (remoteNowHash !== knownRemote && remoteNowHash !== op.localHash) {
              markSyncOperationConflict(scope, op.id, remoteNowHash);
              conflicts += 1;
              continue;
            }
          }
        }
        const ok = await uploadFileToSupabaseUsers(scope, op.path, op.content);
        if (ok) {
          setKnownRemoteHash(scope, op.path, op.localHash ?? computeContentHash(op.content));
          removeSyncOperation(scope, op.id);
          synced += 1;
        } else {
          markSyncOperationFailed(scope, op.id, getCloudStorageStatus(scope).message);
          failed += 1;
        }
      } else if (op.operation === "delete") {
        const ok = await removeFileFromSupabaseUsers(scope, op.path);
        if (ok) {
          setKnownRemoteHash(scope, op.path, undefined);
          removeSyncOperation(scope, op.id);
          synced += 1;
        } else {
          markSyncOperationFailed(scope, op.id, getCloudStorageStatus(scope).message);
          failed += 1;
        }
      } else if (op.operation === "move" && op.targetPath) {
        const content = op.content ?? (await downloadFileFromSupabaseUsers(scope, op.path));
        if (content === null) {
          markSyncOperationFailed(scope, op.id, "Không đọc được tệp nguồn khi di chuyển.");
          failed += 1;
          continue;
        }
        const uploaded = await uploadFileToSupabaseUsers(scope, op.targetPath, content);
        if (!uploaded) {
          markSyncOperationFailed(scope, op.id, getCloudStorageStatus(scope).message);
          failed += 1;
          continue;
        }
        await removeFileFromSupabaseUsers(scope, op.path);
        setKnownRemoteHash(scope, op.path, undefined);
        setKnownRemoteHash(scope, op.targetPath, computeContentHash(content));
        removeSyncOperation(scope, op.id);
        synced += 1;
      }
    }
  } finally {
    flushingUsers.delete(scope);
    refreshQueueStatus(scope);
  }
  return { synced, failed, conflicts };
}

export async function retryUserSyncQueue(userId: string): Promise<void> {
  const scope = sanitizeUserScopeId(userId);
  resetFailedOperationsForRetry(scope);
  await flushUserSyncQueue(scope);
}

export function queueUserFileUpload(userId: string, virtualPath: string, text: string): void {
  const scope = sanitizeUserScopeId(userId);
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
    }, 2_000),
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
