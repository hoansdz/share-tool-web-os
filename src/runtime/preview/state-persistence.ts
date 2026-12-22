import type { RuntimeStateSnapshot } from "@/runtime/contracts/runtime-mode";

const STORAGE_PREFIX = "webos:studio-preview:";
const SNAPSHOT_VERSION = 1;
const MAX_SNAPSHOT_BYTES = 256 * 1024;
const MAX_STORED_SNAPSHOTS = 20;
const SENSITIVE_KEY_RE = /(token|password|passwd|secret|credential|apikey|api_key|bearer|authorization|cookie)/i;

const memoryCache = new Map<string, RuntimeStateSnapshot>();

function makeStorageKey(userId: string, projectId: string, sessionId = "default"): string {
  const safeUser = encodeURIComponent(userId || "local");
  const safeProj = encodeURIComponent(projectId || "unknown");
  const safeSession = encodeURIComponent(sessionId || "default");
  return `${STORAGE_PREFIX}${safeUser}:${safeProj}:${safeSession}`;
}

export function filterSafeSnapshotEntries(raw: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || typeof v !== "string") continue;
    if (SENSITIVE_KEY_RE.test(k)) continue;
    out[k] = v;
  }
  return out;
}

function isValidSnapshot(value: unknown): value is RuntimeStateSnapshot {
  if (!value || typeof value !== "object") return false;
  const snap = value as Partial<RuntimeStateSnapshot>;
  if (snap.version !== SNAPSHOT_VERSION) return false;
  if (typeof snap.userId !== "string" || typeof snap.projectId !== "string") return false;
  if (typeof snap.updatedAt !== "number" || !Number.isFinite(snap.updatedAt)) return false;
  if (!snap.state || typeof snap.state !== "object") return false;
  return true;
}

function pruneStorage(): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entries: Array<{ key: string; updatedAt: number }> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
      try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? (JSON.parse(raw) as { updatedAt?: number }) : null;
        entries.push({ key, updatedAt: typeof parsed?.updatedAt === "number" ? parsed.updatedAt : 0 });
      } catch {
        entries.push({ key, updatedAt: 0 });
      }
    }
    if (entries.length <= MAX_STORED_SNAPSHOTS) return;
    entries.sort((a, b) => a.updatedAt - b.updatedAt);
    const excess = entries.length - MAX_STORED_SNAPSHOTS;
    for (let i = 0; i < excess; i++) {
      localStorage.removeItem(entries[i].key);
    }
  } catch {
    /* ignore storage quota or access errors */
  }
}

export function savePreviewSnapshot(
  userId: string,
  projectId: string,
  sessionId: string,
  payload: {
    state: Record<string, string>;
    data?: Record<string, string>;
    uiState?: RuntimeStateSnapshot["uiState"];
  },
): RuntimeStateSnapshot {
  const key = makeStorageKey(userId, projectId, sessionId);
  const snapshot: RuntimeStateSnapshot = {
    version: SNAPSHOT_VERSION,
    userId: userId || "local",
    projectId: projectId || "unknown",
    sessionId: sessionId || "default",
    updatedAt: Date.now(),
    state: filterSafeSnapshotEntries(payload.state),
    ...(payload.data ? { data: filterSafeSnapshotEntries(payload.data) } : {}),
    ...(payload.uiState ? { uiState: payload.uiState } : {}),
  };

  memoryCache.set(key, snapshot);

  if (typeof localStorage !== "undefined") {
    try {
      const serialized = JSON.stringify(snapshot);
      if (serialized.length <= MAX_SNAPSHOT_BYTES) {
        pruneStorage();
        localStorage.setItem(key, serialized);
      } else {
        // Fallback: store only OsState without OsData overlay if too large.
        const compact: RuntimeStateSnapshot = {
          version: snapshot.version,
          userId: snapshot.userId,
          projectId: snapshot.projectId,
          sessionId: snapshot.sessionId,
          updatedAt: snapshot.updatedAt,
          state: snapshot.state,
          ...(snapshot.uiState ? { uiState: snapshot.uiState } : {}),
        };
        const compactJson = JSON.stringify(compact);
        if (compactJson.length <= MAX_SNAPSHOT_BYTES) {
          pruneStorage();
          localStorage.setItem(key, compactJson);
        }
      }
    } catch {
      /* ignore quota / privacy mode errors */
    }
  }

  return snapshot;
}

export function loadPreviewSnapshot(
  userId: string,
  projectId: string,
  sessionId = "default",
): RuntimeStateSnapshot | null {
  const key = makeStorageKey(userId, projectId, sessionId);
  const mem = memoryCache.get(key);
  if (mem) return mem;

  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidSnapshot(parsed)) {
      localStorage.removeItem(key);
      return null;
    }
    if (parsed.userId !== (userId || "local") || parsed.projectId !== (projectId || "unknown")) {
      return null;
    }
    memoryCache.set(key, parsed);
    return parsed;
  } catch {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    return null;
  }
}

export function clearPreviewSnapshot(userId: string, projectId: string, sessionId = "default"): void {
  const key = makeStorageKey(userId, projectId, sessionId);
  memoryCache.delete(key);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

export function captureDomUiState(container: HTMLElement | null): NonNullable<RuntimeStateSnapshot["uiState"]> {
  const state: NonNullable<RuntimeStateSnapshot["uiState"]> = {
    inputs: {},
    checkboxes: {},
    scrollTop: 0,
  };
  if (!container) return state;

  const scroller = container.querySelector<HTMLElement>(".os-scroll") ?? container;
  state.scrollTop = scroller.scrollTop || 0;

  const fields = container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    "input[data-node-id], textarea[data-node-id], select[data-node-id], input[id], textarea[id], select[id]",
  );
  fields.forEach((el) => {
    const key = el.dataset.nodeId || el.id;
    if (!key || SENSITIVE_KEY_RE.test(key)) return;
    if (el instanceof HTMLInputElement && (el.type === "password" || el.type === "file")) return;
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      state.checkboxes[key] = el.checked;
    } else {
      state.inputs[key] = el.value;
    }
  });

  const activeTab = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  if (activeTab?.dataset.nodeId) {
    state.selectedTab = activeTab.dataset.nodeId;
  } else if (activeTab?.id) {
    state.selectedTab = activeTab.id;
  }

  return state;
}

export function restoreDomUiState(
  container: HTMLElement | null,
  uiState: RuntimeStateSnapshot["uiState"] | undefined,
): void {
  if (!container || !uiState) return;
  try {
    const scroller = container.querySelector<HTMLElement>(".os-scroll") ?? container;
    if (typeof uiState.scrollTop === "number" && uiState.scrollTop > 0) {
      scroller.scrollTop = uiState.scrollTop;
    }
  } catch {
    /* ignore */
  }
}
