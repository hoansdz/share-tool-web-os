import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, resolve } from "node:path";
import { sanitizeUserScopeId } from "./permissions";
import type { TaskActionType } from "@/runtime/contracts/host-api";

export type ScheduledTaskStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface ScheduledTaskRecord {
  id: string;
  userId: string;
  appId: string;
  appName: string;
  title: string;
  message: string;
  runAt: string;
  repeatMinutes: number;
  actionType: TaskActionType;
  targetUrl: string;
  payloadJson: string;
  status: ScheduledTaskStatus;
  attempts: number;
  lastRunAt: string;
  lastResult: string;
  lastError: string;
  updatedAt: string;
}

export interface ScheduledTaskRunLog {
  id: string;
  taskId: string;
  appId: string;
  userId: string;
  ranAt: string;
  actionType: TaskActionType;
  status: "succeeded" | "failed";
  httpStatus: number | null;
  summary: string;
  error: string;
}

export interface ScheduledTaskStoreData {
  tasks: ScheduledTaskRecord[];
  runs: ScheduledTaskRunLog[];
}

export interface ScheduledTaskOptions {
  storePath?: string;
  fetchImpl?: typeof fetch;
  allowLocalhost?: boolean;
  telegramBotToken?: string;
  edgeDispatcherUrl?: string;
  edgeDispatcherSecret?: string;
}

export interface EnqueueTaskInput {
  id: string;
  userId?: string;
  appId: string;
  appName?: string;
  title: string;
  message?: string;
  runAt?: string;
  triggerAtMs?: number;
  repeatMinutes?: number;
  actionType?: TaskActionType;
  targetUrl?: string;
  payloadJson?: string;
}

const DEFAULT_STORE_REL = ".webos-data/scheduled-tasks.json";
const MAX_RUN_LOGS = 200;
const MAX_TASKS = 500;
const WEBHOOK_TIMEOUT_MS = 10_000;

function resolveStorePath(options?: ScheduledTaskOptions): string {
  if (options?.storePath) return resolve(options.storePath);
  const envPath = process.env.WEBOS_TASKS_STORE_PATH?.trim();
  if (envPath) return resolve(envPath);
  return resolve(process.cwd(), DEFAULT_STORE_REL);
}

function readStore(options?: ScheduledTaskOptions): ScheduledTaskStoreData {
  const path = resolveStorePath(options);
  if (!existsSync(path)) {
    return { tasks: [], runs: [] };
  }
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<ScheduledTaskStoreData>;
    return {
      tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
      runs: Array.isArray(raw.runs) ? raw.runs : [],
    };
  } catch {
    return { tasks: [], runs: [] };
  }
}

function writeStore(data: ScheduledTaskStoreData, options?: ScheduledTaskOptions): void {
  const path = resolveStorePath(options);
  mkdirSync(dirname(path), { recursive: true });
  const trimmed: ScheduledTaskStoreData = {
    tasks: data.tasks.slice(-MAX_TASKS),
    runs: data.runs.slice(-MAX_RUN_LOGS),
  };
  writeFileSync(path, JSON.stringify(trimmed, null, 2), "utf8");
}

function normalizeActionType(raw?: unknown): TaskActionType {
  if (raw === "webhook" || raw === "telegram" || raw === "notify") return raw;
  return "notify";
}

function normalizeIsoTime(runAt?: string, triggerAtMs?: number): string {
  if (typeof triggerAtMs === "number" && Number.isFinite(triggerAtMs) && triggerAtMs > 0) {
    return new Date(Math.round(triggerAtMs)).toISOString();
  }
  if (typeof runAt === "string" && runAt.trim()) {
    const parsed = Date.parse(runAt.trim());
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

function isBlockedIpv4(host: string, allowLocalhost: boolean): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const [a, b, c, d] = match.slice(1).map((n) => Number(n));
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;

  // Always block link-local / cloud metadata addresses (e.g. 169.254.169.254).
  if (a === 169 && b === 254) return true;
  if (a === 127) return !allowLocalhost;
  if (a === 0 || a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isBlockedIpv6(host: string, allowLocalhost: boolean): boolean {
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") {
    return !allowLocalhost;
  }
  // "::ffff:" is an IPv4 address in IPv6 form, e.g. [::ffff:7f00:1] for 127.0.0.1.
  if (host === "::" || /^(fe[89ab]|f[cd]|::ffff:|0:0:0:0:0:ffff:|64:ff9b:)/.test(host)) {
    return true;
  }
  return false;
}

function isBlockedResolvedIp(address: string, allowLocalhost: boolean): boolean {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized.includes(":")) {
    return isBlockedIpv6(normalized, allowLocalhost);
  }
  return isBlockedIpv4(normalized, allowLocalhost);
}

/**
 * Validates outbound webhook URLs and rejects SSRF targets (metadata hosts,
 * private IPv4 ranges, and loopback addresses unless `allowLocalhost` is true).
 */
export function validateWebhookUrl(
  rawUrl: string,
  options: { allowLocalhost?: boolean } = {},
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    return { ok: false, error: "Thiếu đường dẫn đích (targetUrl)." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Đường dẫn đích không phải URL hợp lệ." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Chỉ hỗ trợ giao thức http:// hoặc https://." };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const allowLocalhost = options.allowLocalhost === true;

  if (host === "metadata.google.internal" || host.endsWith(".internal") || host === "169.254.169.254") {
    return { ok: false, error: "Không được phép gọi tới địa chỉ metadata nội bộ." };
  }

  if (host === "::1" || host === "0:0:0:0:0:0:0:1" || host === "localhost" || host.endsWith(".localhost")) {
    if (!allowLocalhost) {
      return { ok: false, error: "Không được phép gọi tới địa chỉ cục bộ." };
    }
  }

  // "::ffff:" is an IPv4 address in IPv6 form, e.g. [::ffff:7f00:1] for 127.0.0.1.
  if (host.includes(":") && (host === "::" || /^(fe[89ab]|f[cd]|::ffff:|64:ff9b:)/.test(host))) {
    return { ok: false, error: "Không được phép gọi tới dải IPv6 nội bộ." };
  }

  if (isBlockedIpv4(host, allowLocalhost)) {
    return { ok: false, error: "Không được phép gọi tới địa chỉ mạng nội bộ." };
  }

  return { ok: true, url: parsed };
}

/**
 * Validates outbound URLs including DNS resolution to guard against DNS rebinding
 * onto private, loopback, link-local, metadata, CGNAT, or IPv4-mapped IPv6 addresses.
 */
export async function validateOutboundHost(
  rawUrl: string,
  options: { allowLocalhost?: boolean } = {},
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const check = validateWebhookUrl(rawUrl, options);
  if (!check.ok) return check;

  const allowLocalhost = options.allowLocalhost === true;
  const host = check.url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

  if (allowLocalhost && (host === "localhost" || host.endsWith(".localhost"))) {
    return check;
  }

  if (isIP(host) !== 0) {
    return check;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await lookup(host, { all: true, verbatim: true });
  } catch {
    return { ok: false, error: "Không thể phân giải tên miền đích." };
  }

  if (resolved.length === 0) {
    return { ok: false, error: "Không thể phân giải tên miền đích." };
  }

  for (const entry of resolved) {
    if (isBlockedResolvedIp(entry.address, allowLocalhost)) {
      return { ok: false, error: "Không được phép gọi tới địa chỉ mạng nội bộ." };
    }
  }

  return check;
}

export function resolveEdgeDispatcherConfig(options?: ScheduledTaskOptions): {
  enabled: boolean;
  url: string;
  secret: string;
} {
  const directUrl = options?.edgeDispatcherUrl ?? process.env.SUPABASE_EDGE_DISPATCHER_URL ?? "";
  if (directUrl.trim()) {
    return {
      enabled: true,
      url: directUrl.trim(),
      secret: options?.edgeDispatcherSecret ?? process.env.TASK_DISPATCHER_SECRET ?? "",
    };
  }
  const useEdge = process.env.WEBOS_USE_SUPABASE_EDGE === "true";
  const supaUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  if (useEdge && supaUrl) {
    return {
      enabled: true,
      url: `${supaUrl}/functions/v1/task-dispatcher`,
      secret: options?.edgeDispatcherSecret ?? process.env.TASK_DISPATCHER_SECRET ?? "",
    };
  }
  return { enabled: false, url: "", secret: "" };
}

/**
 * Forwards an action payload to the remote Supabase Edge Function when configured.
 */
export async function forwardToEdgeDispatcher<T = Record<string, unknown>>(
  body: Record<string, unknown>,
  options?: ScheduledTaskOptions & { authorization?: string },
): Promise<T | null> {
  const cfg = resolveEdgeDispatcherConfig(options);
  if (!cfg.enabled) return null;

  const fetchFn = options?.fetchImpl ?? fetch;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.secret) headers["x-dispatcher-secret"] = cfg.secret;
  if (options?.authorization) headers["Authorization"] = options.authorization;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    const res = await fetchFn(cfg.url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as T) : ({} as T);
    if (!res.ok) {
      throw new Error(`Edge dispatcher trả mã lỗi ${res.status}: ${text.slice(0, 200)}`);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

export function enqueueTask(
  input: EnqueueTaskInput,
  options?: ScheduledTaskOptions,
): ScheduledTaskRecord {
  const cleanId = String(input.id ?? "").trim().slice(0, 80);
  if (!cleanId) throw new Error("Thiếu mã tác vụ (id).");
  const cleanAppId = String(input.appId ?? "").trim().slice(0, 80);
  if (!cleanAppId) throw new Error("Thiếu mã ứng dụng (appId).");

  const actionType = normalizeActionType(input.actionType);
  const targetUrl = String(input.targetUrl ?? "").trim().slice(0, 500);
  if (actionType === "webhook") {
    const check = validateWebhookUrl(targetUrl, { allowLocalhost: options?.allowLocalhost });
    if (!check.ok) throw new Error(check.error);
  } else if (actionType === "telegram" && !targetUrl) {
    throw new Error("Tác vụ Telegram cần nhập Chat ID đích.");
  }

  let payloadJson = String(input.payloadJson ?? "").trim().slice(0, 16_000);
  if (payloadJson) {
    try {
      JSON.parse(payloadJson);
    } catch {
      throw new Error("Nội dung payloadJson phải là JSON hợp lệ.");
    }
  } else {
    payloadJson = "{}";
  }

  const nowIso = new Date().toISOString();
  const userId = sanitizeUserScopeId(input.userId || "local");
  const repeatMinutes = Math.max(0, Math.round(Number(input.repeatMinutes) || 0));

  const store = readStore(options);
  const existingIdx = store.tasks.findIndex(
    (item) => item.userId === userId && item.appId === cleanAppId && item.id === cleanId,
  );
  const prev = existingIdx >= 0 ? store.tasks[existingIdx] : undefined;

  const record: ScheduledTaskRecord = {
    id: cleanId,
    userId,
    appId: cleanAppId,
    appName: String(input.appName ?? cleanAppId).trim().slice(0, 80) || cleanAppId,
    title: String(input.title ?? "").trim().slice(0, 160) || "Tác vụ hẹn giờ",
    message: String(input.message ?? "").trim().slice(0, 1000),
    runAt: normalizeIsoTime(input.runAt, input.triggerAtMs),
    repeatMinutes,
    actionType,
    targetUrl,
    payloadJson,
    status: "queued",
    attempts: prev?.attempts ?? 0,
    lastRunAt: prev?.lastRunAt ?? "",
    lastResult: prev?.lastResult ?? "",
    lastError: "",
    updatedAt: nowIso,
  };

  if (existingIdx >= 0) {
    store.tasks[existingIdx] = record;
  } else {
    store.tasks.push(record);
  }
  writeStore(store, options);
  return record;
}

export function cancelTask(
  userId: string,
  appId: string,
  id: string,
  options?: ScheduledTaskOptions,
): ScheduledTaskRecord | null {
  const scope = sanitizeUserScopeId(userId || "local");
  const cleanId = String(id ?? "").trim();
  const store = readStore(options);
  const target = store.tasks.find(
    (item) => item.userId === scope && item.appId === appId && item.id === cleanId,
  );
  if (!target) return null;

  target.status = "cancelled";
  target.updatedAt = new Date().toISOString();
  writeStore(store, options);
  return target;
}

export function listTasks(
  userId: string,
  appId?: string,
  options?: ScheduledTaskOptions,
): ScheduledTaskStoreData {
  const scope = sanitizeUserScopeId(userId || "local");
  const store = readStore(options);
  const tasks = store.tasks.filter(
    (item) => item.userId === scope && (!appId || item.appId === appId),
  );
  const runs = store.runs
    .filter((item) => item.userId === scope && (!appId || item.appId === appId))
    .slice(-50)
    .reverse();
  return { tasks, runs };
}

function nextRunAtIso(currentRunAt: string, repeatMinutes: number, nowMs: number): string {
  const stepMs = repeatMinutes * 60_000;
  let nextMs = Date.parse(currentRunAt);
  if (!Number.isFinite(nextMs)) nextMs = nowMs;
  nextMs += stepMs;
  while (nextMs <= nowMs) {
    nextMs += stepMs;
  }
  return new Date(nextMs).toISOString();
}

function parseJsonSafe(raw: string): unknown {
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

export async function executeTaskRecord(
  record: ScheduledTaskRecord,
  options?: ScheduledTaskOptions & { nowMs?: number },
): Promise<{ ok: boolean; task: ScheduledTaskRecord; run: ScheduledTaskRunLog }> {
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const fetchFn = options?.fetchImpl ?? fetch;

  let httpStatus: number | null = null;
  let summary = "";
  let errorMsg = "";

  try {
    if (record.actionType === "notify") {
      summary = record.message
        ? `Đã phát thông báo: ${record.title} — ${record.message}`
        : `Đã phát thông báo: ${record.title}`;
    } else if (record.actionType === "webhook") {
      const check = options?.fetchImpl
        ? validateWebhookUrl(record.targetUrl, { allowLocalhost: options?.allowLocalhost })
        : await validateOutboundHost(record.targetUrl, { allowLocalhost: options?.allowLocalhost });
      if (!check.ok) {
        throw new Error(check.error);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
      try {
        const res = await fetchFn(check.url.toString(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            event: "webos.scheduled_task",
            taskId: record.id,
            appId: record.appId,
            title: record.title,
            message: record.message,
            payload: parseJsonSafe(record.payloadJson),
            triggeredAt: nowIso,
          }),
          // A redirect could lead to an internal address that was never checked.
          redirect: "manual",
          signal: controller.signal,
        });
        httpStatus = res.status;
        const snippet = (await res.text()).trim().replace(/\s+/g, " ").slice(0, 240);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`);
        }
        summary = `Webhook HTTP ${res.status}${snippet ? ` — ${snippet}` : ""}`;
      } finally {
        clearTimeout(timer);
      }
    } else if (record.actionType === "telegram") {
      const token = (options?.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
      if (!token) {
        throw new Error("Chưa cấu hình TELEGRAM_BOT_TOKEN trên máy chủ");
      }
      if (!record.targetUrl.trim()) {
        throw new Error("Thiếu Chat ID Telegram.");
      }

      const lines = [
        `[${record.appName}] ${record.title}`,
        record.message ? record.message : "",
      ].filter(Boolean);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
      try {
        const res = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: record.targetUrl.trim(),
            text: lines.join("\n"),
          }),
          signal: controller.signal,
        });
        httpStatus = res.status;
        const snippet = (await res.text()).trim().replace(/\s+/g, " ").slice(0, 240);
        if (!res.ok) {
          throw new Error(`Telegram HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`);
        }
        summary = `Đã gửi Telegram tới ${record.targetUrl.trim()} (HTTP ${res.status})`;
      } finally {
        clearTimeout(timer);
      }
    }
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  }

  const ok = errorMsg === "";
  const hasRepeat = record.repeatMinutes > 0;
  const updatedTask: ScheduledTaskRecord = {
    ...record,
    attempts: record.attempts + 1,
    lastRunAt: nowIso,
    lastResult: ok ? summary : "",
    lastError: ok ? "" : errorMsg,
    runAt: hasRepeat ? nextRunAtIso(record.runAt, record.repeatMinutes, nowMs) : record.runAt,
    status: hasRepeat ? "queued" : ok ? "succeeded" : "failed",
    updatedAt: nowIso,
  };

  const runLog: ScheduledTaskRunLog = {
    id: `run-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
    taskId: record.id,
    appId: record.appId,
    userId: record.userId,
    ranAt: nowIso,
    actionType: record.actionType,
    status: ok ? "succeeded" : "failed",
    httpStatus,
    summary: ok ? summary : errorMsg,
    error: errorMsg,
  };

  return { ok, task: updatedTask, run: runLog };
}

export async function runTaskNow(
  userId: string,
  appId: string,
  id: string,
  options?: ScheduledTaskOptions & { nowMs?: number },
): Promise<{ ok: boolean; task: ScheduledTaskRecord | null; run: ScheduledTaskRunLog | null; error?: string }> {
  const scope = sanitizeUserScopeId(userId || "local");
  const cleanId = String(id ?? "").trim();
  const store = readStore(options);
  const idx = store.tasks.findIndex(
    (item) => item.userId === scope && item.appId === appId && item.id === cleanId,
  );
  if (idx < 0) {
    return { ok: false, task: null, run: null, error: `Không tìm thấy tác vụ "${cleanId}".` };
  }

  const current = store.tasks[idx];
  const result = await executeTaskRecord(current, options);
  store.tasks[idx] = result.task;
  store.runs.push(result.run);
  writeStore(store, options);
  return result;
}

export async function dispatchDueTasks(
  nowMs = Date.now(),
  userId?: string,
  options?: ScheduledTaskOptions,
): Promise<{
  dispatched: number;
  results: Array<{ task: ScheduledTaskRecord; run: ScheduledTaskRunLog }>;
}> {
  const scope = userId ? sanitizeUserScopeId(userId) : null;
  const store = readStore(options);
  const results: Array<{ task: ScheduledTaskRecord; run: ScheduledTaskRunLog }> = [];
  let changed = false;

  for (let i = 0; i < store.tasks.length; i += 1) {
    const task = store.tasks[i];
    if (scope && task.userId !== scope) continue;
    if (task.status !== "queued") continue;
    const dueMs = Date.parse(task.runAt);
    if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;

    const executed = await executeTaskRecord(task, { ...options, nowMs });
    store.tasks[i] = executed.task;
    store.runs.push(executed.run);
    results.push({ task: executed.task, run: executed.run });
    changed = true;
  }

  if (changed) {
    writeStore(store, options);
  }

  return { dispatched: results.length, results };
}
