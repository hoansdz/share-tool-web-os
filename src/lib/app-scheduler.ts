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
  writeRaw(storageKey(userId), JSON.stringify(entries.slice(-200)));
  for (const listener of listeners) listener();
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
  void upsertAppRecord({
    userId: input.userId,
    appId: CLOUD_APP_ID,
    tableName: CLOUD_TABLE_NAME,
    recordKey: `${nextItem.appId}::${nextItem.id}`,
    category: "schedule",
    content: nextItem,
  }).catch(() => undefined);
}

export function cancelAppSchedule(userId: string, appId: string, id: string): void {
  const cleanId = id.trim();
  const current = loadUserSchedules(userId);
  const next = current.filter((item) => !(item.appId === appId && item.id === cleanId));
  if (next.length !== current.length) {
    saveUserSchedules(userId, next);
    void deleteAppRecord({
      userId,
      appId: CLOUD_APP_ID,
      tableName: CLOUD_TABLE_NAME,
      recordKey: `${appId}::${cleanId}`,
    }).catch(() => undefined);
  }
}

export function clearAppSchedulesForApp(userId: string, appId: string): void {
  const current = loadUserSchedules(userId);
  const removed = current.filter((item) => item.appId === appId);
  const next = current.filter((item) => item.appId !== appId);
  if (next.length !== current.length) {
    saveUserSchedules(userId, next);
    for (const item of removed) {
      void deleteAppRecord({
        userId,
        appId: CLOUD_APP_ID,
        tableName: CLOUD_TABLE_NAME,
        recordKey: `${item.appId}::${item.id}`,
      }).catch(() => undefined);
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
      merged.set(`${local.appId}::${local.id}`, local);
    }
    for (const remote of remoteEntries) {
      merged.set(`${remote.appId}::${remote.id}`, remote);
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
  let changed = false;
  let firedCount = 0;

  for (const item of current) {
    if (item.fired || item.triggerAtMs > now) continue;
    onDue(item);
    firedCount += 1;
    changed = true;
    if (item.repeatMinutes > 0) {
      const stepMs = item.repeatMinutes * 60_000;
      let nextTrigger = item.triggerAtMs + stepMs;
      while (nextTrigger <= now) nextTrigger += stepMs;
      item.triggerAtMs = nextTrigger;
      item.fired = false;
    } else {
      item.fired = true;
    }
  }

  if (changed) saveUserSchedules(userId, current);
  return firedCount;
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
