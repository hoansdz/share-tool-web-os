import { sanitizeUserScopeId } from "@/lib/permissions";
import { appRecordsClient, deleteAppRecord, upsertAppRecord } from "@/lib/supabase-tables";
import type { TaskActionType } from "@/runtime/contracts/host-api";

const CLOUD_APP_ID = "webos-scheduler";
const CLOUD_TABLE_NAME = "app_schedules";

export interface AppScheduleEntry {
  id: string;
  userId: string;
  appId: string;
  appName: string;
  title: string;
  message: string;
  triggerAtMs: number;
  repeatMinutes: number;
  actionType?: TaskActionType;
  targetUrl?: string;
  payloadJson?: string;
  createdAt: number;
  fired: boolean;
}

const STORAGE_PREFIX = "webos:schedules:";
const DELETED_PREFIX = "webos:schedule-deletes:";
const MAX_ENTRIES = 200;
const memoryStore = new Map<string, string>();
const listeners = new Set<() => void>();
let tickTimer: ReturnType<typeof setInterval> | null = null;

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${sanitizeUserScopeId(userId)}`;
}

function readRaw(key: string): string {
  try {
    if (typeof localStorage !== "undefined") return localStorage.getItem(key) ?? "";
  } catch {
    /* ignore private storage */
  }
  return memoryStore.get(key) ?? "";
}

function writeRaw(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
      return;
    }
  } catch {
    /* ignore quota errors */
  }
  memoryStore.set(key, value);
}

function loadUserSchedules(userId: string): AppScheduleEntry[] {
  const raw = readRaw(storageKey(userId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as AppScheduleEntry[]) : [];
  } catch {
    return [];
  }
}

function saveUserSchedules(userId: string, entries: AppScheduleEntry[]): void {
  let kept = entries;
  if (entries.length > MAX_ENTRIES) {
    // Drop finished reminders first, so an upcoming one is never pushed out by history.
    let excess = entries.length - MAX_ENTRIES;
    kept = entries.filter((item) => !(item.fired && excess-- > 0)).slice(-MAX_ENTRIES);
  }
  writeRaw(storageKey(userId), JSON.stringify(kept));
  for (const listener of listeners) listener();
}

function entryKey(item: { appId: string; id: string }): string {
  return `${item.appId}::${item.id}`;
}

/** Cancelled reminders whose cloud copy is not confirmed gone yet: record key → time cancelled. */
function loadPendingDeletes(userId: string): Record<string, number> {
  try {
    const parsed = JSON.parse(readRaw(DELETED_PREFIX + sanitizeUserScopeId(userId)) || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function setPendingDelete(userId: string, key: string, deletedAt: number | null): void {
  const pending = loadPendingDeletes(userId);
  if (deletedAt === null) delete pending[key];
  else pending[key] = deletedAt;
  // Guests never reach the cloud, so cap the list instead of letting it grow forever.
  const kept = Object.entries(pending).slice(-MAX_ENTRIES);
  writeRaw(DELETED_PREFIX + sanitizeUserScopeId(userId), JSON.stringify(Object.fromEntries(kept)));
}

function pushEntry(userId: string, item: AppScheduleEntry): void {
  void upsertAppRecord({
    userId,
    appId: CLOUD_APP_ID,
    tableName: CLOUD_TABLE_NAME,
    recordKey: entryKey(item),
    category: "schedule",
    content: item,
  }).catch(() => undefined);
}

async function deleteCloudEntry(userId: string, key: string, deletedAt: number): Promise<void> {
  const removed = await deleteAppRecord({
    userId,
    appId: CLOUD_APP_ID,
    tableName: CLOUD_TABLE_NAME,
    recordKey: key,
  }).catch(() => false);
  if (removed && loadPendingDeletes(userId)[key] === deletedAt) setPendingDelete(userId, key, null);
}

/** True when `a` is a later edit than `b`, or the same reminder further along. */
function isNewer(a: AppScheduleEntry, b: AppScheduleEntry): boolean {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt;
  if (a.fired !== b.fired) return a.fired;
  return a.triggerAtMs > b.triggerAtMs;
}

export function subscribeAppSchedules(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function listAppSchedules(userId: string, appId?: string): AppScheduleEntry[] {
  const all = loadUserSchedules(userId);
  return appId ? all.filter((item) => item.appId === appId) : all;
}

export function upsertAppSchedule(input: {
  userId: string;
  appId: string;
  appName: string;
  id: string;
  title: string;
  message: string;
  triggerAtMs: number;
  repeatMinutes: number;
  actionType?: TaskActionType;
  targetUrl?: string;
  payloadJson?: string;
}): void {
  const cleanId = input.id.trim().slice(0, 80);
  if (!cleanId || !Number.isFinite(input.triggerAtMs)) return;

  const current = loadUserSchedules(input.userId);
  const nextItem: AppScheduleEntry = {
    id: cleanId,
    userId: sanitizeUserScopeId(input.userId),
    appId: input.appId,
    appName: input.appName || input.appId,
    title: input.title.trim().slice(0, 120) || "Nhắc lịch",
    message: input.message.trim().slice(0, 300),
    triggerAtMs: Math.round(input.triggerAtMs),
    repeatMinutes: Math.max(0, Math.round(input.repeatMinutes)),
    ...(input.actionType ? { actionType: input.actionType } : {}),
    ...(input.targetUrl ? { targetUrl: input.targetUrl.trim().slice(0, 500) } : {}),
    ...(input.payloadJson ? { payloadJson: input.payloadJson.trim().slice(0, 16_000) } : {}),
    createdAt: Date.now(),
    fired: false,
  };

  const idx = current.findIndex((item) => item.appId === input.appId && item.id === cleanId);
  if (idx >= 0) current[idx] = nextItem;
  else current.push(nextItem);
  saveUserSchedules(input.userId, current);
  setPendingDelete(input.userId, entryKey(nextItem), null);
  pushEntry(input.userId, nextItem);
}

export function cancelAppSchedule(userId: string, appId: string, id: string): void {
  const cleanId = id.trim();
  const current = loadUserSchedules(userId);
  const next = current.filter((item) => !(item.appId === appId && item.id === cleanId));
  if (next.length !== current.length) {
    saveUserSchedules(userId, next);
    const key = entryKey({ appId, id: cleanId });
    const deletedAt = Date.now();
    setPendingDelete(userId, key, deletedAt);
    void deleteCloudEntry(userId, key, deletedAt);
  }
}

export function clearAppSchedulesForApp(userId: string, appId: string): void {
  const current = loadUserSchedules(userId);
  const removed = current.filter((item) => item.appId === appId);
  const next = current.filter((item) => item.appId !== appId);
  if (next.length !== current.length) {
    saveUserSchedules(userId, next);
    const deletedAt = Date.now();
    for (const item of removed) {
      setPendingDelete(userId, entryKey(item), deletedAt);
      void deleteCloudEntry(userId, entryKey(item), deletedAt);
    }
  }
}

/**
 * Pulls schedule entries saved on Supabase for this user so data persists across
 * devices (desktop/mobile). Local storage stays as a fast cache.
 */
export async function syncAppSchedulesFromCloud(userId: string): Promise<void> {
  const scope = sanitizeUserScopeId(userId);
  const supabase = await appRecordsClient(scope);
  if (!supabase) return;
  try {
    const { data, error } = await supabase
      .from("app_records")
      .select("content")
      .eq("user_id", scope)
      .eq("app_id", CLOUD_APP_ID)
      .eq("table_name", CLOUD_TABLE_NAME);
    if (error) {
      console.warn("Không tải được lịch từ app_records. Giữ lịch trên thiết bị.", error.code, error.message);
      return;
    }
    if (!Array.isArray(data)) return;

    const remoteEntries = data
      .map((row) => row.content as AppScheduleEntry | null)
      .filter((entry): entry is AppScheduleEntry => Boolean(entry && entry.id && entry.appId));

    const merged = new Map<string, AppScheduleEntry>();
    for (const local of loadUserSchedules(userId)) {
      merged.set(entryKey(local), local);
    }
    const pendingDeletes = loadPendingDeletes(userId);
    for (const remote of remoteEntries) {
      const key = entryKey(remote);
      const deletedAt = pendingDeletes[key];
      if (deletedAt !== undefined && remote.createdAt <= deletedAt) {
        void deleteCloudEntry(userId, key, deletedAt);
        continue;
      }
      if (deletedAt !== undefined) setPendingDelete(userId, key, null);
      const local = merged.get(key);
      // The cloud copy can be older than this device: a reminder that already fired must stay fired.
      if (local && isNewer(local, remote)) pushEntry(userId, local);
      else merged.set(key, remote);
    }
    saveUserSchedules(userId, [...merged.values()]);
  } catch {
    /* keep fast local cache if offline */
  }
}

export function processDueAppSchedules(
  userId: string,
  now: number,
  onDue: (entry: AppScheduleEntry) => void,
): number {
  const current = loadUserSchedules(userId);
  const due: AppScheduleEntry[] = [];

  for (const item of current) {
    if (item.fired || item.triggerAtMs > now) continue;
    due.push({ ...item });
    if (item.repeatMinutes > 0) {
      const stepMs = item.repeatMinutes * 60_000;
      let nextTrigger = item.triggerAtMs + stepMs;
      while (nextTrigger <= now) nextTrigger += stepMs;
      item.triggerAtMs = nextTrigger;
      item.fired = false;
    } else {
      item.fired = true;
    }
    pushEntry(userId, item);
  }

  // Save first: a failing callback must not make the same reminder fire again.
  if (due.length > 0) saveUserSchedules(userId, current);
  for (const item of due) onDue(item);
  return due.length;
}

export function startAppScheduler(
  getUserId: () => string,
  onDue: (entry: AppScheduleEntry) => void,
): void {
  if (typeof window === "undefined" || tickTimer !== null) return;
  const check = () => {
    processDueAppSchedules(getUserId(), Date.now(), onDue);
  };
  void syncAppSchedulesFromCloud(getUserId());
  check();
  tickTimer = setInterval(check, 10_000);
}

export function stopAppScheduler(): void {
  if (tickTimer !== null) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}
