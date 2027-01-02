import type { ScheduleRunStatus, ScheduleTaskSummary } from "@/runtime/autolang/scheduler/contracts/types";
import type { DeploymentScriptDetail, ScheduleExportInfo } from "@/runtime/autolang/scheduler/transport/http-transport";

export const DEFAULT_SCHEDULE_TIMEZONE = "Asia/Ho_Chi_Minh";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SEVEN_DAYS_MS = 7 * DAY_MS;

const SHORT_SCRIPT_TITLES: Record<string, string> = {
  "journal:remindJournal": "Nhắc viết nhật ký",
  "journal:weeklyLesson": "Soạn bài học tuần",
  "journal:practiceDaily": "Soạn đề luyện tập",
  "journal:weeklyRemind": "Nhắc nộp bài tuần",
  "assistant:assistantRemind": "Nhắc việc",
  "assistant:assistantTopic": "Tìm chủ đề đọc",
  "assistant:habitRemind": "Nhắc tick việc hằng ngày",
  "uptime-monitor:checkMonitor": "Kiểm tra trang web",
  "uptime-monitor:cleanupHistory": "Dọn lịch sử",
  "uptime-monitor:weeklyReport": "Báo cáo tuần",
};

const WEEKDAY_NAMES: readonly string[] = [
  "Chủ nhật",
  "thứ Hai",
  "thứ Ba",
  "thứ Tư",
  "thứ Năm",
  "thứ Sáu",
  "thứ Bảy",
];

const WEEKDAY_NAMES_CAP: readonly string[] = [
  "Chủ nhật",
  "Thứ Hai",
  "Thứ Ba",
  "Thứ Tư",
  "Thứ Năm",
  "Thứ Sáu",
  "Thứ Bảy",
];

const ACTIVE_STATUSES = new Set<string>([
  "QUEUED",
  "RUNNING",
  "WAITING_CHILDREN",
  "RETRY_WAIT",
  "CANCELLING",
]);

const STATUS_LABELS: Record<string, string> = {
  COMPLETED: "Xong",
  FAILED: "Lỗi",
  TIMEOUT: "Quá thời gian",
  RUNNING: "Đang chạy",
  QUEUED: "Đang chờ",
  CANCELLING: "Đang hủy",
  CANCELLED: "Đã hủy",
  RETRY_WAIT: "Chờ thử lại",
  WAITING_CHILDREN: "Chờ việc con",
};

export type TaskGroupKey = "attention" | "upcoming" | "paused" | "finished";

export interface GroupedTasks {
  attention: ScheduleTaskSummary[];
  upcoming: ScheduleTaskSummary[];
  paused: ScheduleTaskSummary[];
  finished: ScheduleTaskSummary[];
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function safeTimezone(timezone?: string): string {
  const tz = timezone?.trim() || DEFAULT_SCHEDULE_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_SCHEDULE_TIMEZONE;
  }
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

function getZonedParts(ms: number, timezone?: string): ZonedParts {
  const tz = safeTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(new Date(ms));

  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? "";

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  const hourRaw = Number(read("hour"));
  return {
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number(read("minute")),
    weekday: weekdayMap[read("weekday")] ?? 0,
  };
}

function dayNumber(parts: ZonedParts): number {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS);
}

function parseWeekdayList(field: string): number[] | null {
  const tokens = field.split(",").map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return null;

  const days: number[] = [];
  const seen = new Set<number>();

  for (const token of tokens) {
    if (/^[0-7]$/.test(token)) {
      const normalized = Number(token) === 7 ? 0 : Number(token);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        days.push(normalized);
      }
      continue;
    }

    const rangeMatch = /^([0-7])-([0-7])$/.exec(token);
    if (!rangeMatch) return null;
    const start = Number(rangeMatch[1]);
    const end = Number(rangeMatch[2]);
    if (start > end) return null;
    for (let d = start; d <= end; d++) {
      const normalized = d === 7 ? 0 : d;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        days.push(normalized);
      }
    }
  }

  return days.length > 0 ? days : null;
}

function formatClock(hour: number, minute: number): string {
  return `${hour}:${pad2(minute)}`;
}

function formatInterval(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "Theo chu kỳ";
  if (seconds % 86400 === 0) return `Mỗi ${seconds / 86400} ngày`;
  if (seconds % 3600 === 0) return `Mỗi ${seconds / 3600} giờ`;
  if (seconds % 60 === 0) return `Mỗi ${seconds / 60} phút`;
  return `Mỗi ${seconds} giây`;
}

export function getTaskTimezone(task: Pick<ScheduleTaskSummary, "triggerConfig">): string {
  return safeTimezone(task.triggerConfig?.timezone);
}

export function describeTrigger(task: Pick<ScheduleTaskSummary, "triggerConfig" | "triggerType" | "nextRunAt">): string {
  const config = task.triggerConfig;
  const type = config?.type ?? task.triggerType;

  if (type === "cron") {
    const cron = config?.cron?.trim() ?? "";
    const tz = config?.timezone?.trim();
    const tzSuffix = tz && tz !== DEFAULT_SCHEDULE_TIMEZONE ? ` (giờ ${tz})` : "";
    if (!cron) return `Theo lịch${tzSuffix}`;

    const fields = cron.split(/\s+/);
    if (fields.length === 5) {
      const [minField, hourField, domField, monthField, dowField] = fields;

      const everyMinutes = /^\*\/(\d+)$/.exec(minField);
      if (everyMinutes && hourField === "*" && domField === "*" && monthField === "*" && dowField === "*") {
        return `Mỗi ${Number(everyMinutes[1])} phút${tzSuffix}`;
      }

      if (/^\d{1,2}$/.test(minField) && /^\d{1,2}$/.test(hourField) && domField === "*" && monthField === "*") {
        const minute = Number(minField);
        const hour = Number(hourField);
        if (minute >= 0 && minute <= 59 && hour >= 0 && hour <= 23) {
          const clock = formatClock(hour, minute);
          if (dowField === "*") {
            return `${clock} mỗi ngày${tzSuffix}`;
          }
          const days = parseWeekdayList(dowField);
          if (days) {
            if (days.length === 1) {
              return `${clock} ${WEEKDAY_NAMES[days[0]]} hằng tuần${tzSuffix}`;
            }
            return `${clock} ${days.map((d) => WEEKDAY_NAMES[d]).join(", ")}${tzSuffix}`;
          }
        }
      }
    }

    return `Theo lịch: ${cron}${tzSuffix}`;
  }

  if (type === "interval") {
    if (typeof config?.intervalSeconds === "number") {
      return formatInterval(config.intervalSeconds);
    }
    return "Theo chu kỳ";
  }

  if (type === "at" || type === "delay") {
    const iso = config?.runAt ?? task.nextRunAt ?? undefined;
    if (iso) {
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) {
        const p = getZonedParts(ms, config?.timezone);
        return `Một lần lúc ${formatClock(p.hour, p.minute)}, ${p.day}/${p.month}`;
      }
    }
    return "Chạy một lần";
  }

  if (type === "immediate") {
    return "Chạy một lần";
  }

  return "Chạy một lần";
}

export function formatWhen(iso: string, now: number, timezone?: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";

  const tz = safeTimezone(timezone);
  const target = getZonedParts(ms, tz);
  const current = getZonedParts(now, tz);
  const diffDays = dayNumber(target) - dayNumber(current);
  const clock = formatClock(target.hour, target.minute);

  if (diffDays === 0) return `Hôm nay ${clock}`;
  if (diffDays === -1) return `Hôm qua ${clock}`;
  if (diffDays === 1) return `Ngày mai ${clock}`;
  return `${WEEKDAY_NAMES_CAP[target.weekday]} ${target.day}/${target.month}, ${clock}`;
}

export function relativeTime(iso: string, now: number): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";

  const diff = ms - now;
  if (diff >= 0 && diff < MINUTE_MS) return "sắp chạy";
  if (diff < 0 && -diff < 2 * MINUTE_MS) return "sắp chạy";

  if (diff > 0) {
    if (diff >= DAY_MS) return `còn ${Math.floor(diff / DAY_MS)} ngày`;
    if (diff >= HOUR_MS) return `còn ${Math.floor(diff / HOUR_MS)} giờ`;
    return `còn ${Math.floor(diff / MINUTE_MS)} phút`;
  }

  const past = -diff;
  if (past >= DAY_MS) return `quá giờ ${Math.floor(past / DAY_MS)} ngày`;
  if (past >= HOUR_MS) return `quá giờ ${Math.floor(past / HOUR_MS)} giờ`;
  return `quá giờ ${Math.floor(past / MINUTE_MS)} phút`;
}

export function scheduleTitle(
  task: Pick<ScheduleTaskSummary, "projectId" | "scriptName" | "input">,
  _details?: DeploymentScriptDetail,
): string {
  const inputTitle = typeof task.input?.title === "string" ? task.input.title.trim() : "";
  if (inputTitle) return inputTitle;

  const monitorName = typeof task.input?.monitorName === "string" ? task.input.monitorName.trim() : "";
  if (monitorName) return monitorName;

  if (task.projectId) {
    const mapped = SHORT_SCRIPT_TITLES[`${task.projectId}:${task.scriptName}`];
    if (mapped) return mapped;
  }

  return task.scriptName;
}

export function hasRunId(task: Pick<ScheduleTaskSummary, "runId">): boolean {
  return typeof task.runId === "string" && task.runId.trim().length > 0;
}

export function isActive(status: ScheduleRunStatus | string, runId?: string): boolean {
  return ACTIVE_STATUSES.has(status) && typeof runId === "string" && runId.trim().length > 0;
}

export function isTaskActive(task: Pick<ScheduleTaskSummary, "status" | "runId">): boolean {
  return isActive(task.status, task.runId);
}

export function canCancel(task: Pick<ScheduleTaskSummary, "status" | "runId">): boolean {
  return (task.status === "QUEUED" || task.status === "RUNNING") && hasRunId(task);
}

export function isFailing(status: ScheduleRunStatus | string): boolean {
  return status === "FAILED" || status === "TIMEOUT";
}

export function isRecurring(task: Pick<ScheduleTaskSummary, "triggerConfig" | "triggerType">): boolean {
  const type = task.triggerConfig?.type ?? task.triggerType;
  return type === "cron" || type === "interval";
}

export function isTaskEnabled(task: Pick<ScheduleTaskSummary, "enabled">): boolean {
  return task.enabled !== false;
}

export function statusLabel(status: ScheduleRunStatus | string, runId?: string): string {
  if (status === "QUEUED" && (!runId || !runId.trim())) {
    return "Chưa chạy";
  }
  return STATUS_LABELS[status] ?? status;
}

export function canToggleEnabled(
  task: Pick<ScheduleTaskSummary, "triggerConfig" | "triggerType" | "nextRunAt" | "runId" | "enabled">,
  now: number,
): boolean {
  if (isRecurring(task)) return true;
  if (task.enabled === false && !hasRunId(task)) return true;
  if (!task.nextRunAt) return false;
  const nextMs = Date.parse(task.nextRunAt);
  return Number.isFinite(nextMs) && nextMs > now;
}

function parseMs(iso?: string | null): number {
  if (!iso) return NaN;
  return Date.parse(iso);
}

export function groupTasks(tasks: readonly ScheduleTaskSummary[], now: number): GroupedTasks {
  const attention: ScheduleTaskSummary[] = [];
  const upcoming: ScheduleTaskSummary[] = [];
  const paused: ScheduleTaskSummary[] = [];
  const finished: ScheduleTaskSummary[] = [];

  for (const task of tasks) {
    const recurring = isRecurring(task);
    const enabled = isTaskEnabled(task);
    const active = isTaskActive(task);
    const updatedMs = parseMs(task.updatedAt);
    const failedRecently = Number.isFinite(updatedMs) && now - updatedMs <= SEVEN_DAYS_MS;

    // Turning a failing recurring schedule off is how the user acknowledges it.
    if (isFailing(task.status) && (recurring ? enabled : failedRecently)) {
      attention.push(task);
      continue;
    }

    if ((enabled && Boolean(task.nextRunAt)) || active) {
      upcoming.push(task);
      continue;
    }

    if ((recurring && !enabled) || (!recurring && !hasRunId(task) && !enabled)) {
      paused.push(task);
      continue;
    }

    finished.push(task);
  }

  upcoming.sort((a, b) => {
    const aActive = isTaskActive(a) ? 0 : 1;
    const bActive = isTaskActive(b) ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;

    const aNext = parseMs(a.nextRunAt);
    const bNext = parseMs(b.nextRunAt);
    const aValid = Number.isFinite(aNext);
    const bValid = Number.isFinite(bNext);
    if (aValid && bValid) return aNext - bNext;
    if (aValid) return -1;
    if (bValid) return 1;
    return 0;
  });

  finished.sort((a, b) => {
    const aTime = parseMs(a.updatedAt) || parseMs(a.createdAt) || 0;
    const bTime = parseMs(b.updatedAt) || parseMs(b.createdAt) || 0;
    return bTime - aTime;
  });

  return { attention, upcoming, paused, finished };
}

export function runWarning(permissions: readonly string[] | undefined): string | null {
  if (permissions === undefined) {
    return "Chưa đọc được quyền của lịch này. Lịch có thể gửi thông báo hoặc dùng AI.";
  }

  const parts: string[] = [];
  if (permissions.includes("ai")) {
    parts.push("Lần chạy này dùng AI và tính vào số lượt hôm nay.");
  }
  if (permissions.includes("notify")) {
    parts.push("Có thể gửi thông báo thật tới thiết bị của bạn.");
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

export function formatDuration(startedAt?: string, finishedAt?: string): string | null {
  if (!startedAt || !finishedAt) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;

  const durationMs = end - start;
  const totalSeconds = durationMs / 1000;
  if (totalSeconds < 10) {
    const formatted = totalSeconds.toFixed(1).replace(".", ",");
    return `${formatted} giây`;
  }

  const wholeSeconds = Math.floor(totalSeconds);
  if (wholeSeconds < 60) {
    return `${wholeSeconds} giây`;
  }

  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = wholeSeconds % 60;
  return `${minutes} phút ${seconds} giây`;
}

export function collectProjectIds(tasks: readonly ScheduleTaskSummary[]): string[] {
  const ids = new Set<string>();
  for (const task of tasks) {
    if (task.projectId) ids.add(task.projectId);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}

export const API_LINK_STATE_LABEL: Record<ScheduleExportInfo["state"], string> = {
  declared: "Có thể mở API",
  open: "API đang mở",
  off: "API đã tắt",
  removed: "Đã ngừng",
};

/** By app and schedule name with stopped links last, so turning a link on or off keeps its place. */
export function sortApiLinks(
  links: readonly ScheduleExportInfo[],
  appName: (projectId: string) => string,
): ScheduleExportInfo[] {
  return [...links].sort(
    (a, b) =>
      Number(a.state === "removed") - Number(b.state === "removed") ||
      appName(a.projectId).localeCompare(appName(b.projectId), "vi") ||
      a.schedule.localeCompare(b.schedule, "vi"),
  );
}
