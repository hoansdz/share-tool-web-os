import { sanitizeUserScopeId } from "@/lib/permissions";
import { downloadFileFromSupabaseUsers, uploadFileToSupabaseUsers } from "@/lib/supabase-storage";
import { computeContentHash } from "@/lib/sync-queue";
import {
  applySettingsSnapshot,
  getSettingsSnapshot,
  useSettingsStore,
  type SettingsSnapshot,
} from "@/store/settings-store";

export const SETTINGS_CLOUD_PATH = "/home/.webos-settings.json";
export const SETTINGS_SYNC_DEBOUNCE_MS = 600;
const LOCAL_META_STORAGE_KEY = "webos:settings-sync-meta";

export interface SettingsCloudPayload {
  updatedAt: number;
  settings: SettingsSnapshot;
}

export interface SettingsSyncAdapter {
  download(userId: string, virtualPath: string): Promise<string | null>;
  upload(userId: string, virtualPath: string, text: string): Promise<boolean>;
}

interface SyncMeta {
  localUpdatedAt: number;
  lastSyncedHash: string | null;
}

const defaultAdapter: SettingsSyncAdapter = {
  download: (userId, virtualPath) => downloadFileFromSupabaseUsers(userId, virtualPath),
  upload: (userId, virtualPath, text) => uploadFileToSupabaseUsers(userId, virtualPath, text),
};

const metaByUser = new Map<string, SyncMeta>();
let metaHydrated = false;
let applyingRemoteCount = 0;

function readPersistedMeta(): Record<string, SyncMeta> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(LOCAL_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, SyncMeta>;
  } catch {
    return {};
  }
}

function hydrateMeta(): void {
  if (metaHydrated) return;
  metaHydrated = true;
  const persisted = readPersistedMeta();
  for (const [scope, entry] of Object.entries(persisted)) {
    if (!entry || typeof entry !== "object") continue;
    const localUpdatedAt =
      typeof entry.localUpdatedAt === "number" && Number.isFinite(entry.localUpdatedAt) && entry.localUpdatedAt >= 0
        ? entry.localUpdatedAt
        : 0;
    const lastSyncedHash = typeof entry.lastSyncedHash === "string" ? entry.lastSyncedHash : null;
    metaByUser.set(scope, { localUpdatedAt, lastSyncedHash });
  }
}

function persistMeta(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const serialized: Record<string, SyncMeta> = {};
    for (const [scope, entry] of metaByUser.entries()) {
      serialized[scope] = entry;
    }
    localStorage.setItem(LOCAL_META_STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    /* private mode */
  }
}

function getSyncMeta(userId: string): SyncMeta {
  hydrateMeta();
  const scope = sanitizeUserScopeId(userId);
  const existing = metaByUser.get(scope);
  if (existing) return existing;
  const created: SyncMeta = { localUpdatedAt: 0, lastSyncedHash: null };
  metaByUser.set(scope, created);
  return created;
}

function updateSyncMeta(userId: string, patch: Partial<SyncMeta>): SyncMeta {
  const scope = sanitizeUserScopeId(userId);
  const next = { ...getSyncMeta(scope), ...patch };
  metaByUser.set(scope, next);
  persistMeta();
  return next;
}

function hashSnapshot(snapshot: SettingsSnapshot): string {
  return computeContentHash(JSON.stringify(snapshot));
}

function parseCloudPayload(raw: string): SettingsCloudPayload | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const candidate = parsed as Partial<SettingsCloudPayload>;
    if (typeof candidate.updatedAt !== "number" || !Number.isFinite(candidate.updatedAt) || candidate.updatedAt < 0) {
      return null;
    }
    if (!candidate.settings || typeof candidate.settings !== "object" || Array.isArray(candidate.settings)) {
      return null;
    }
    return {
      updatedAt: candidate.updatedAt,
      settings: candidate.settings,
    };
  } catch {
    return null;
  }
}

export function resetSettingsSyncState(userId?: string): void {
  if (userId === undefined) {
    metaByUser.clear();
    metaHydrated = true;
    persistMeta();
    return;
  }
  hydrateMeta();
  metaByUser.delete(sanitizeUserScopeId(userId));
  persistMeta();
}

export async function pullSettingsFromCloud(
  userId: string,
  adapter: SettingsSyncAdapter = defaultAdapter,
): Promise<{ ok: boolean; applied: boolean }> {
  if (!userId || !userId.trim()) return { ok: false, applied: false };
  try {
    const raw = await adapter.download(userId, SETTINGS_CLOUD_PATH);
    if (raw === null) return { ok: true, applied: false };
    const payload = parseCloudPayload(raw);
    if (!payload) return { ok: false, applied: false };

    const meta = getSyncMeta(userId);
    if (payload.updatedAt <= meta.localUpdatedAt) {
      return { ok: true, applied: false };
    }

    applyingRemoteCount += 1;
    try {
      applySettingsSnapshot(payload.settings);
    } finally {
      applyingRemoteCount -= 1;
    }

    const appliedHash = hashSnapshot(getSettingsSnapshot());
    updateSyncMeta(userId, {
      localUpdatedAt: payload.updatedAt,
      lastSyncedHash: appliedHash,
    });
    return { ok: true, applied: true };
  } catch {
    return { ok: false, applied: false };
  }
}

export async function pushSettingsToCloud(
  userId: string,
  adapter: SettingsSyncAdapter = defaultAdapter,
): Promise<{ ok: boolean; skipped?: boolean }> {
  if (!userId || !userId.trim()) return { ok: false };
  try {
    const snapshot = getSettingsSnapshot();
    const snapshotHash = hashSnapshot(snapshot);
    const meta = getSyncMeta(userId);
    if (meta.lastSyncedHash === snapshotHash) {
      return { ok: true, skipped: true };
    }

    const updatedAt = Math.max(Date.now(), meta.localUpdatedAt + 1);
    const payload: SettingsCloudPayload = {
      updatedAt,
      settings: snapshot,
    };
    const ok = await adapter.upload(userId, SETTINGS_CLOUD_PATH, JSON.stringify(payload));
    if (!ok) return { ok: false };

    updateSyncMeta(userId, {
      localUpdatedAt: updatedAt,
      lastSyncedHash: snapshotHash,
    });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export function initSettingsCloudSync(
  userId: string,
  adapter: SettingsSyncAdapter = defaultAdapter,
  options: { skipInitialPull?: boolean } = {},
): () => void {
  if (!userId || !userId.trim()) return () => undefined;

  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSeenHash = hashSnapshot(getSettingsSnapshot());

  if (!options.skipInitialPull) {
    void pullSettingsFromCloud(userId, adapter).finally(() => {
      if (!disposed) {
        lastSeenHash = hashSnapshot(getSettingsSnapshot());
      }
    });
  }

  const unsubscribeStore = useSettingsStore.subscribe(() => {
    if (disposed || applyingRemoteCount > 0) return;

    const currentHash = hashSnapshot(getSettingsSnapshot());
    if (currentHash === lastSeenHash) return;
    lastSeenHash = currentHash;

    const meta = getSyncMeta(userId);
    if (currentHash === meta.lastSyncedHash) return;

    updateSyncMeta(userId, {
      localUpdatedAt: Math.max(Date.now(), meta.localUpdatedAt),
    });

    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      if (disposed) return;
      void pushSettingsToCloud(userId, adapter);
    }, SETTINGS_SYNC_DEBOUNCE_MS);
  });

  return () => {
    disposed = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    unsubscribeStore();
  };
}
