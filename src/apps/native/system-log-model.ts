import type { LogEntry, LogLevel, LogSource } from "@/lib/system-log";

export type LogLevelFilter = "all" | LogLevel;
export type LogTimeRange = "1h" | "24h" | "7d";

export interface LogFilter {
  level: LogLevelFilter;
  /** `"all"` keeps everything, `WEBOS_APP_FILTER` matches entries without `appId`. */
  appId: string;
  range: LogTimeRange;
  query: string;
}

export const WEBOS_APP_FILTER = "__webos__";
export const LOG_PAGE_SIZE = 200;
export const PRECEDING_WINDOW_MS = 5 * 60 * 1000;
export const PRECEDING_LIMIT = 10;

export const LEVEL_LABELS: Record<LogLevel, string> = {
  error: "Lỗi",
  warn: "Cảnh báo",
  info: "Tin",
};

export const SOURCE_LABELS: Record<LogSource, string> = {
  app: "Ứng dụng",
  system: "Hệ thống",
  update: "Cập nhật",
  sync: "Đồng bộ tệp",
  network: "Mạng",
};

export const TIME_RANGE_OPTIONS: ReadonlyArray<{ value: LogTimeRange; label: string; ms: number }> = [
  { value: "1h", label: "1 giờ", ms: 60 * 60 * 1000 },
  { value: "24h", label: "24 giờ", ms: 24 * 60 * 60 * 1000 },
  { value: "7d", label: "7 ngày", ms: 7 * 24 * 60 * 60 * 1000 },
];

export const DEFAULT_LOG_FILTER: LogFilter = {
  level: "all",
  appId: "all",
  range: "7d",
  query: "",
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Format timestamp as `HH:mm:ss` when on the same local day as `now`, otherwise `dd/MM HH:mm:ss`. */
export function formatLogTime(timestamp: number, now: number): string {
  const date = new Date(timestamp);
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  if (isSameLocalDay(date, new Date(now))) return clock;
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)} ${clock}`;
}

/** Always include date for detail timestamps so ranges across midnight stay clear. */
export function formatLogDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** Filter log entries newest first according to level, app, time range, and search query. */
export function filterLogEntries(
  entries: readonly LogEntry[],
  filter: LogFilter,
  now: number,
  resolveAppName?: (appId?: string) => string,
): LogEntry[] {
  const rangeMs = TIME_RANGE_OPTIONS.find((item) => item.value === filter.range)?.ms ?? 7 * 24 * 60 * 60 * 1000;
  const minTime = now - rangeMs;
  const needle = filter.query.trim().toLowerCase();

  return entries
    .filter((entry) => {
      if (filter.level !== "all" && entry.level !== filter.level) return false;
      if (filter.appId === WEBOS_APP_FILTER) {
        if (entry.appId) return false;
      } else if (filter.appId !== "all" && entry.appId !== filter.appId) {
        return false;
      }
      if (entry.lastAt < minTime) return false;
      if (!needle) return true;
      const appLabel = resolveAppName ? resolveAppName(entry.appId) : "";
      const haystack = [entry.message, entry.event, entry.where, entry.detail, entry.appId, appLabel]
        .filter(Boolean)
        .join("\n")
        .toLowerCase();
      return haystack.includes(needle);
    })
    .sort((a, b) => b.lastAt - a.lastAt);
}

/** Up to 10 entries of any app/level whose lastAt falls within 5 minutes before target.lastAt, newest first. */
export function precedingEntries(
  entries: readonly LogEntry[],
  target: LogEntry,
  windowMs = PRECEDING_WINDOW_MS,
  limit = PRECEDING_LIMIT,
): LogEntry[] {
  const start = target.lastAt - windowMs;
  return entries
    .filter((entry) => entry.id !== target.id && entry.lastAt >= start && entry.lastAt <= target.lastAt)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, limit);
}

/** Distinct appIds present in the log, sorted alphabetically. */
export function collectAppIds(entries: readonly LogEntry[]): { appIds: string[]; hasSystemEntries: boolean } {
  const ids = new Set<string>();
  let hasSystemEntries = false;
  for (const entry of entries) {
    if (entry.appId) ids.add(entry.appId);
    else hasSystemEntries = true;
  }
  return {
    appIds: [...ids].sort((a, b) => a.localeCompare(b)),
    hasSystemEntries,
  };
}
