import { HOME, joinPath, normalizeFsPath } from "@/lib/path";
import { sanitizeUserScopeId } from "@/lib/permissions";
import { indexClassifiedFileMeta } from "@/lib/supabase-tables";
import { createClient } from "@/utils/supabase/client";

export const SUPABASE_USERS_BUCKET = "users";

export type CloudSyncState = "idle" | "syncing" | "synced" | "local-only" | "error";

export interface CloudStorageStatus {
  state: CloudSyncState;
  bucket: string;
  prefix: string;
  objectCount: number;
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

export function queueUserFileUpload(userId: string, virtualPath: string, text: string): void {
  const scope = sanitizeUserScopeId(userId);
  const timerKey = `${scope}:${virtualPath}`;
  const prev = pendingUploads.get(timerKey);
  if (prev) clearTimeout(prev);

  pendingUploads.set(
    timerKey,
    setTimeout(() => {
      pendingUploads.delete(timerKey);
      void uploadFileToSupabaseUsers(scope, virtualPath, text);
    }, 2_000),
  );
}
