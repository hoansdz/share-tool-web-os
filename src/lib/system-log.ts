import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { RunResult } from "@/runtime/contracts/engine";

/**
 * Device-local event log read by the "Nhật ký hệ thống" app. Nothing here is sent anywhere.
 *
 * Privacy rule: what a person wrote never enters the log. Callers pass fixed Vietnamese sentences,
 * codes, statuses and file positions; free text from errors goes through `redact()`, text an app
 * composed itself is dropped by `appErrorMessage()`, and file names are cut by `safePath()`.
 */
export type LogLevel = "info" | "warn" | "error";
export type LogSource = "app" | "system" | "update" | "sync" | "network";

export interface LogEntry {
  id: string;
  user: string;
  /** First and last time the same event happened, and how often in between. */
  at: number;
  lastAt: number;
  count: number;
  level: LogLevel;
  source: LogSource;
  /** Stable name such as `app.error`; the message is the sentence shown to people. */
  event: string;
  message: string;
  appId?: string;
  /** `file:line:column` in the app's source. */
  where?: string;
  detail?: string;
}

export type LogInput = Pick<LogEntry, "level" | "source" | "event" | "message" | "appId" | "where" | "detail">;

export const LOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const LOG_MAX_BYTES = 5 * 1024 * 1024;
export const LOG_MAX_ENTRIES = 1000;
export const LOG_TEMP_STORAGE_KEY = "webos-system-log-temp";
export const LOG_TEMP_MAX_ENTRIES = 200;
export const LOG_TEMP_MAX_BYTES = 256 * 1024;
/** The same event within this time adds to the count instead of making a new line. */
const REPEAT_WINDOW_MS = 10 * 60 * 1000;
const FLUSH_DELAY_MS = 200;
const TEMP_SAVE_DELAY_MS = 150;
const TRIM_EVERY = 200;
const MAX_MESSAGE = 300;
const MAX_DETAIL = 1000;

interface LogDB extends DBSchema {
  entries: { key: string; value: LogEntry };
}

let currentUser = "";
let dbPromise: Promise<IDBPDatabase<LogDB> | null> | null = null;
/** Holds everything where IndexedDB is missing or blocked (private mode, tests). */
const memory = new Map<string, LogEntry>();
const pending = new Map<string, LogEntry>();
/** Routine `info` events buffered in localStorage until a `warn` or `error` promotes them. */
const tempBuffer = new Map<string, LogEntry>();
let tempLoaded = false;
let tempSaveTimer: ReturnType<typeof setTimeout> | null = null;
const recent = new Map<string, LogEntry>();
const listeners = new Set<() => void>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let written = 0;
let sequence = 0;

function isLogEntry(value: unknown): value is LogEntry {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<LogEntry>;
  return (
    typeof item.id === "string" &&
    typeof item.user === "string" &&
    typeof item.at === "number" &&
    typeof item.lastAt === "number" &&
    typeof item.count === "number" &&
    (item.level === "info" || item.level === "warn" || item.level === "error") &&
    typeof item.source === "string" &&
    typeof item.event === "string" &&
    typeof item.message === "string"
  );
}

function hydrateTemp(): void {
  if (tempLoaded) return;
  tempLoaded = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(LOG_TEMP_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (isLogEntry(item) && !tempBuffer.has(item.id)) {
        tempBuffer.set(item.id, item);
      }
    }
    trimTempBuffer();
  } catch {
    /* Corrupted or blocked localStorage must never break logging. */
  }
}

function trimTempBuffer(): void {
  const sorted = [...tempBuffer.values()].sort((a, b) => b.lastAt - a.lastAt);
  let bytes = 0;
  let kept = 0;
  const drop: string[] = [];
  const now = Date.now();
  for (const entry of sorted) {
    bytes += JSON.stringify(entry).length * 2;
    kept += 1;
    if (kept > LOG_TEMP_MAX_ENTRIES || bytes > LOG_TEMP_MAX_BYTES || now - entry.lastAt > LOG_MAX_AGE_MS) {
      drop.push(entry.id);
    }
  }
  for (const id of drop) tempBuffer.delete(id);
}

function persistTempNow(): void {
  if (tempSaveTimer) {
    clearTimeout(tempSaveTimer);
    tempSaveTimer = null;
  }
  if (typeof localStorage === "undefined") return;
  try {
    if (tempBuffer.size === 0) {
      localStorage.removeItem(LOG_TEMP_STORAGE_KEY);
    } else {
      const items = [...tempBuffer.values()].sort((a, b) => a.lastAt - b.lastAt);
      localStorage.setItem(LOG_TEMP_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    /* Storage quota or private mode: keep in RAM only. */
  }
}

function scheduleTempPersist(): void {
  tempSaveTimer ??= setTimeout(persistTempNow, TEMP_SAVE_DELAY_MS);
}

function promoteTempForCurrentUser(): void {
  hydrateTemp();
  let moved = false;
  for (const [id, entry] of tempBuffer) {
    if (entry.user === currentUser || entry.user === "") {
      pending.set(id, entry.user === "" ? { ...entry, user: currentUser } : entry);
      tempBuffer.delete(id);
      moved = true;
    }
  }
  if (moved) persistTempNow();
}

function getDb(): Promise<IDBPDatabase<LogDB> | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  dbPromise ??= openDB<LogDB>("webos-log", 1, {
    upgrade(db) {
      db.createObjectStore("entries", { keyPath: "id" });
    },
  }).catch(() => null);
  return dbPromise;
}

/** Remove quoted text, addresses, query strings and anything that looks like a key or token. */
export function redact(text: string): string {
  return text
    .replace(/"[\s\S]*"|“[\s\S]*”|`[\s\S]*`/g, '"…"')
    .replace(/(^|[^\p{L}\p{N}])'([^'\n]*)'/gu, (all, before: string, inner: string) =>
      /^[\w$.-]{0,40}$/.test(inner) ? all : `${before}'…'`)
    .replace(/\b((?:https?|wss?|blob):\/\/[^\s/?#]+[^\s?#]*)[?#]\S*/gi, "$1?…")
    .replace(/~\/[^\n"':]*/g, safePath)
    .replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g, "<email>")
    .replace(/\b(bearer\s+|(?:token|secret|password|api[_-]?key|authorization)\s*[:=]\s*(?:bearer\s+)?)\S+/gi, "$1…")
    .replace(/[A-Za-z0-9_+=.-]{20,}/g, (word) => (/\d/.test(word) && /[A-Za-z]/.test(word) ? "…" : word));
}

/** Where a file is and what kind it is, without its name: `~/Documents/….md`. */
export function safePath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  const name = parts.pop() ?? "";
  const extension = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? "";
  const root = parts.slice(0, 2).join("/");
  return `${root ? `${root}/` : ""}…${extension}`;
}

/**
 * What can be kept of an app's error. A script may put anything in `throw Exception(...)`, so only
 * messages in the standard library's `Class.method: ...` form and `CODE: ...` prefixes are known safe.
 */
export function appErrorMessage(error: NonNullable<RunResult["error"]>): string {
  if (error.kind !== "runtime") return redact(error.message);
  const library = /^[A-Z]\w*\.\w+(?=:)/.exec(error.message)?.[0];
  if (library) return library.startsWith("Json.") ? library : redact(error.message);
  const code = /^[A-Z][A-Z0-9_]{2,}(?=:|$)/.exec(error.message)?.[0];
  return code ?? "App tự báo lỗi (nội dung đã ẩn, xem dòng mã)";
}

/** Log a failed run with its position and call stack in the app's source. */
export function logAppError(appId: string, error: NonNullable<RunResult["error"]>): void {
  const exception = error.exception;
  const file = exception?.file ?? error.file;
  const position = [exception?.line ?? error.line, exception?.col ?? error.col].filter((part) => part !== undefined);
  const code = exception?.code ?? error.code;
  logEvent({
    level: "error",
    source: "app",
    event: `app.${error.kind}`,
    message: appErrorMessage(error),
    appId,
    ...(file ? { where: [file, ...position].join(":") } : {}),
    detail: [
      [exception?.type, code].filter(Boolean).join(" · "),
      ...(exception?.stackTrace ?? [])
        .slice(0, 10)
        .map((frame) => `at ${frame.functionName}${frame.file ? ` (${frame.file}:${frame.line ?? "?"})` : ""}`),
    ].filter(Boolean).join("\n"),
  });
}

/** Stack frames of a JavaScript error, without its first line: that one repeats the message. */
function stackFrames(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  const frames = error.stack.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("at "));
  return frames.slice(0, 6).join("\n") || undefined;
}

export function logEvent(input: LogInput): void {
  try {
    const now = Date.now();
    const message = redact(input.message).slice(0, MAX_MESSAGE);
    const detail = input.detail ? redact(input.detail).slice(0, MAX_DETAIL) : undefined;
    const key = [currentUser, input.level, input.source, input.event, input.appId, input.where, message].join("\n");
    const known = recent.get(key);
    const entry: LogEntry =
      known && now - known.lastAt < REPEAT_WINDOW_MS
        ? { ...known, lastAt: now, count: known.count + 1, ...(detail ? { detail } : {}) }
        : {
            id: `${now.toString(36)}-${(++sequence).toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            user: currentUser,
            at: now,
            lastAt: now,
            count: 1,
            level: input.level,
            source: input.source,
            event: input.event,
            message,
            ...(input.appId ? { appId: input.appId } : {}),
            ...(input.where ? { where: input.where } : {}),
            ...(detail ? { detail } : {}),
          };
    recent.delete(key);
    recent.set(key, entry);
    if (recent.size > 200) recent.delete(recent.keys().next().value!);

    if (entry.level === "info") {
      hydrateTemp();
      tempBuffer.set(entry.id, entry);
      trimTempBuffer();
      scheduleTempPersist();
      return;
    }

    promoteTempForCurrentUser();
    pending.set(entry.id, entry);
    flushTimer ??= setTimeout(() => void flushLog(), FLUSH_DELAY_MS);
  } catch {
    /* Logging must never break what it observes. */
  }
}

async function flushLog(): Promise<void> {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (pending.size === 0) return;
  const batch = [...pending.values()];
  pending.clear();
  const db = await getDb();
  try {
    if (!db) throw new Error("no database");
    const tx = db.transaction("entries", "readwrite");
    for (const entry of batch) void tx.store.put(entry).catch(() => undefined);
    await tx.done;
  } catch {
    for (const entry of batch) memory.set(entry.id, entry);
  }
  // The first flush trims too, so old entries go away even when little is logged.
  if (written === 0 || written >= TRIM_EVERY) {
    written = 0;
    await trimLog();
  }
  written += batch.length;
  for (const listener of listeners) listener();
}

/** Ids to delete: too old, beyond the entry count limit, or beyond the size limit counted from the newest. */
export function expiredEntries(
  entries: LogEntry[],
  now: number,
  maxBytes = LOG_MAX_BYTES,
  maxEntries = LOG_MAX_ENTRIES,
): string[] {
  let bytes = 0;
  let kept = 0;
  const drop: string[] = [];
  for (const entry of [...entries].sort((a, b) => b.lastAt - a.lastAt)) {
    bytes += JSON.stringify(entry).length * 2;
    kept += 1;
    if (now - entry.lastAt > LOG_MAX_AGE_MS || kept > maxEntries || bytes > maxBytes) drop.push(entry.id);
  }
  return drop;
}

async function readAll(): Promise<LogEntry[]> {
  const db = await getDb();
  const stored = db ? await db.getAll("entries").catch(() => []) : [];
  return [...stored, ...memory.values()];
}

async function remove(ids: string[]): Promise<void> {
  for (const id of ids) memory.delete(id);
  const db = await getDb();
  if (!db || ids.length === 0) return;
  const tx = db.transaction("entries", "readwrite");
  for (const id of ids) void tx.store.delete(id).catch(() => undefined);
  await tx.done.catch(() => undefined);
}

async function trimLog(): Promise<void> {
  await remove(expiredEntries(await readAll(), Date.now()));
}

/** Events of the signed-in account, newest first. */
export async function readLog(): Promise<LogEntry[]> {
  await flushLog();
  return (await readAll()).filter((entry) => entry.user === currentUser).sort((a, b) => b.lastAt - a.lastAt);
}

/** Delete the signed-in account's persisted and buffered temp events. */
export async function clearLog(): Promise<void> {
  hydrateTemp();
  let tempChanged = false;
  for (const [id, entry] of tempBuffer) {
    if (entry.user === currentUser) {
      tempBuffer.delete(id);
      tempChanged = true;
    }
  }
  if (tempChanged) persistTempNow();
  const ids = (await readLog()).map((entry) => entry.id);
  recent.clear();
  await remove(ids);
  for (const listener of listeners) listener();
}

/** Buffered `info` events of the signed-in account not yet promoted to the system log. */
export function readTempLog(): LogEntry[] {
  hydrateTemp();
  return [...tempBuffer.values()]
    .filter((entry) => entry.user === currentUser)
    .sort((a, b) => b.lastAt - a.lastAt);
}

export function subscribeLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The log is shared by every account of the browser; entries belong to the account set here. */
export function setLogUser(userId: string): void {
  if (userId === currentUser) return;
  // Startup events happen before the account is known.
  if (currentUser === "") {
    for (const [id, entry] of pending) pending.set(id, { ...entry, user: userId });
    hydrateTemp();
    let tempChanged = false;
    for (const [id, entry] of tempBuffer) {
      if (entry.user === "") {
        tempBuffer.set(id, { ...entry, user: userId });
        tempChanged = true;
      }
    }
    if (tempChanged) persistTempNow();
  }
  recent.clear();
  currentUser = userId;
}

const LEVEL_TEXT: Record<LogLevel, string> = { info: "TIN", warn: "CẢNH BÁO", error: "LỖI" };

/** Plain text to paste into a bug report. `entries` are listed oldest first. */
export function formatLogReport(entries: LogEntry[], environment: string[] = []): string {
  const lines = [...entries].sort((a, b) => a.lastAt - b.lastAt).map((entry) => {
    const time = new Date(entry.lastAt).toISOString();
    const head = [time, LEVEL_TEXT[entry.level], entry.event, entry.appId].filter(Boolean).join(" | ");
    const repeat = entry.count > 1 ? ` (lặp ${entry.count} lần từ ${new Date(entry.at).toISOString()})` : "";
    const where = entry.where ? `\n    tại ${entry.where}` : "";
    const detail = entry.detail ? `\n${entry.detail.replace(/^/gm, "    ")}` : "";
    return `${head} | ${entry.message}${repeat}${where}${detail}`;
  });
  return ["Báo cáo nhật ký WebOS", ...environment, `${entries.length} sự kiện (giờ UTC)`, "", ...lines].join("\n");
}

/** Installed once by the shell: records whatever escapes React, and connection changes. */
export function installLogCapture(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const scope = new AbortController();
  const on = { signal: scope.signal };

  window.addEventListener("error", (event) => {
    // Chrome reports this harmless layout notice as an error.
    if (event.message?.startsWith("ResizeObserver loop")) return;
    logEvent({
      level: "error",
      source: "system",
      event: "system.error",
      message: event.message || "Lỗi không xác định",
      ...(event.filename ? { where: `${event.filename.split(/[?#]/)[0]}:${event.lineno}:${event.colno}` } : {}),
      detail: stackFrames(event.error),
    });
  }, on);
  window.addEventListener("unhandledrejection", (event) => {
    const reason: unknown = event.reason;
    logEvent({
      level: "error",
      source: "system",
      event: "system.promise",
      message: reason instanceof Error ? `${reason.name}: ${reason.message}` : `Promise bị từ chối (${typeof reason})`,
      detail: stackFrames(reason),
    });
  }, on);
  window.addEventListener("offline", () =>
    logEvent({ level: "warn", source: "network", event: "network.offline", message: "Mất kết nối mạng" }), on);
  window.addEventListener("online", () =>
    logEvent({ level: "info", source: "network", event: "network.online", message: "Đã có mạng trở lại" }), on);
  window.addEventListener("pagehide", () => {
    persistTempNow();
    void flushLog();
  }, on);
  return () => scope.abort();
}
