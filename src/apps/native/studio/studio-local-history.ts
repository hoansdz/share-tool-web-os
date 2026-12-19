export interface HistorySnapshot {
  id: string;
  path: string;
  timestamp: number;
  label: string;
  content: string;
  sizeBytes: number;
}

const STORAGE_KEY_PREFIX = "webos.studio.history.v1:";
const MAX_SNAPSHOTS_PER_FILE = 15;
const MAX_SNAPSHOT_BYTES = 128 * 1024;
const MAX_TOTAL_FILES = 24;

const memoryStore = new Map<string, HistorySnapshot[]>();

function storageKey(userId: string): string {
  return `${STORAGE_KEY_PREFIX}${userId}`;
}

function byteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

function loadStoreMap(userId: string): Record<string, HistorySnapshot[]> {
  if (typeof window === "undefined") {
    const map: Record<string, HistorySnapshot[]> = {};
    for (const [key, list] of memoryStore.entries()) {
      if (key.startsWith(`${userId}:`)) {
        map[key.slice(userId.length + 1)] = list;
      }
    }
    return map;
  }
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, HistorySnapshot[]>) : {};
  } catch {
    return {};
  }
}

function saveStoreMap(userId: string, map: Record<string, HistorySnapshot[]>): void {
  const keys = Object.keys(map);
  if (keys.length > MAX_TOTAL_FILES) {
    keys.sort((a, b) => {
      const ta = map[a]?.[0]?.timestamp ?? 0;
      const tb = map[b]?.[0]?.timestamp ?? 0;
      return tb - ta;
    });
    for (const stale of keys.slice(MAX_TOTAL_FILES)) {
      delete map[stale];
    }
  }
  if (typeof window === "undefined") {
    for (const [key] of memoryStore.entries()) {
      if (key.startsWith(`${userId}:`)) memoryStore.delete(key);
    }
    for (const [path, list] of Object.entries(map)) {
      memoryStore.set(`${userId}:${path}`, list);
    }
    return;
  }
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(map));
  } catch {
    // Quota exceeded: drop oldest entries and retry once.
    const trimmedKeys = Object.keys(map).sort((a, b) => (map[a]?.[0]?.timestamp ?? 0) - (map[b]?.[0]?.timestamp ?? 0));
    for (const stale of trimmedKeys.slice(0, Math.ceil(trimmedKeys.length / 2))) {
      delete map[stale];
    }
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(map));
    } catch {
      /* ignore if storage remains unavailable */
    }
  }
}

export function listFileHistory(userId: string, path: string): HistorySnapshot[] {
  const map = loadStoreMap(userId);
  return [...(map[path] ?? [])];
}

export function recordFileSnapshot(
  userId: string,
  path: string,
  content: string,
  label = "Lưu tệp",
  timestamp = Date.now(),
): HistorySnapshot | null {
  const sizeBytes = byteLength(content);
  if (sizeBytes > MAX_SNAPSHOT_BYTES) return null;

  const map = loadStoreMap(userId);
  const current = map[path] ?? [];
  if (current[0]?.content === content) return null;

  const snapshot: HistorySnapshot = {
    id: `${timestamp}-${Math.random().toString(36).slice(2, 8)}`,
    path,
    timestamp,
    label,
    content,
    sizeBytes,
  };
  map[path] = [snapshot, ...current].slice(0, MAX_SNAPSHOTS_PER_FILE);
  saveStoreMap(userId, map);
  return snapshot;
}

export function clearFileHistory(userId: string, path: string): void {
  const map = loadStoreMap(userId);
  delete map[path];
  saveStoreMap(userId, map);
}

export function formatSnapshotTime(timestamp: number): string {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}
