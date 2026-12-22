// Supabase Edge Function: Bộ xử lý hàng đợi tác vụ hẹn giờ cho WebOS
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type TaskActionType = "notify" | "webhook" | "telegram";

interface DbTaskRow {
  user_id: string;
  app_id: string;
  task_id: string;
  app_name: string;
  title: string;
  message: string;
  run_at: string;
  repeat_minutes: number;
  action_type: TaskActionType;
  target_url: string;
  payload_json: string;
  status: string;
  attempts: number;
  last_run_at: string | null;
  last_result: string;
  last_error: string;
  updated_at: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dispatcher-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function validateWebhookUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return { ok: false, error: "Thiếu đường dẫn đích (targetUrl)." };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Đường dẫn đích không hợp lệ." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Chỉ hỗ trợ http:// hoặc https://." };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host === "169.254.169.254" ||
    host === "::1" ||
    host === "::" ||
    (host.includes(":") && /^(fe[89ab]|f[cd]|::ffff:|64:ff9b:)/.test(host))
  ) {
    return { ok: false, error: "Không được phép gọi địa chỉ nội bộ." };
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = ipv4.slice(1).map(Number);
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) {
      return { ok: false, error: "Không được phép gọi dải mạng nội bộ." };
    }
  }
  return { ok: true, url: parsed };
}

function nextRunAtIso(currentRunAt: string, repeatMinutes: number, nowMs: number): string {
  const stepMs = repeatMinutes * 60_000;
  let nextMs = Date.parse(currentRunAt);
  if (!Number.isFinite(nextMs)) nextMs = nowMs;
  nextMs += stepMs;
  while (nextMs <= nowMs) nextMs += stepMs;
  return new Date(nextMs).toISOString();
}

function parseJsonSafe(raw: string): unknown {
  if (!raw?.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

async function executeTaskRow(row: DbTaskRow): Promise<{
  ok: boolean;
  httpStatus: number | null;
  summary: string;
  error: string;
}> {
  const nowIso = new Date().toISOString();
  try {
    if (row.action_type === "notify") {
      return {
        ok: true,
        httpStatus: null,
        summary: row.message ? `Đã phát thông báo: ${row.title} — ${row.message}` : `Đã phát thông báo: ${row.title}`,
        error: "",
      };
    }

    if (row.action_type === "webhook") {
      const check = validateWebhookUrl(row.target_url);
      if (!check.ok) throw new Error(check.error);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(check.url.toString(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            event: "webos.scheduled_task",
            taskId: row.task_id,
            appId: row.app_id,
            title: row.title,
            message: row.message,
            payload: parseJsonSafe(row.payload_json),
            triggeredAt: nowIso,
          }),
          redirect: "manual",
          signal: controller.signal,
        });
        const snippet = (await res.text()).trim().replace(/\s+/g, " ").slice(0, 240);
        if (!res.ok) {
          return {
            ok: false,
            httpStatus: res.status,
            summary: "",
            error: `HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`,
          };
        }
        return {
          ok: true,
          httpStatus: res.status,
          summary: `Webhook HTTP ${res.status}${snippet ? ` — ${snippet}` : ""}`,
          error: "",
        };
      } finally {
        clearTimeout(timer);
      }
    }

    if (row.action_type === "telegram") {
      const botToken = (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim();
      if (!botToken) throw new Error("Chưa cấu hình TELEGRAM_BOT_TOKEN trên Edge Function.");
      if (!row.target_url.trim()) throw new Error("Thiếu Chat ID Telegram.");

      const text = [`[${row.app_name || row.app_id}] ${row.title}`, row.message || ""].filter(Boolean).join("\n");
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: row.target_url.trim(), text }),
      });
      const snippet = (await res.text()).trim().replace(/\s+/g, " ").slice(0, 240);
      if (!res.ok) {
        return { ok: false, httpStatus: res.status, summary: "", error: `Telegram HTTP ${res.status}${snippet ? `: ${snippet}` : ""}` };
      }
      return {
        ok: true,
        httpStatus: res.status,
        summary: `Đã gửi Telegram tới ${row.target_url.trim()} (HTTP ${res.status})`,
        error: "",
      };
    }

    throw new Error(`Không hỗ trợ loại tác vụ: ${String(row.action_type)}`);
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      summary: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "Chỉ hỗ trợ phương thức POST." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ ok: false, error: "Thiếu cấu hình SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY." }, 500);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const dispatcherSecret = (Deno.env.get("TASK_DISPATCHER_SECRET") ?? "").trim();
  const reqSecret = (req.headers.get("x-dispatcher-secret") ?? "").trim();
  const authHeader = req.headers.get("authorization") ?? "";
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";

  const isTrustedDispatcher =
    (dispatcherSecret !== "" && reqSecret === dispatcherSecret) ||
    (bearerToken !== "" && bearerToken === serviceRoleKey);

  let authUserId = "";
  if (!isTrustedDispatcher && bearerToken) {
    const { data } = await admin.auth.getUser(bearerToken);
    authUserId = data.user?.id ?? "";
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: "Dữ liệu JSON không hợp lệ." }, 400);
  }

  const action = String(payload.action ?? "dispatch_due");

  if (action === "dispatch_due") {
    if (!isTrustedDispatcher && !authUserId) {
      return jsonResponse({ ok: false, error: "Không có quyền kích hoạt bộ quét tác vụ." }, 401);
    }

    const { data: claimed, error: claimErr } = await admin.rpc("claim_due_scheduled_tasks", { p_limit: 20 });
    if (claimErr) {
      return jsonResponse({ ok: false, error: claimErr.message }, 500);
    }

    const rows = (claimed ?? []) as DbTaskRow[];
    const results: Array<{ taskId: string; appId: string; status: string; summary: string; error: string }> = [];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    for (const row of rows) {
      const exec = await executeTaskRow(row);
      const nextStatus = row.repeat_minutes > 0 ? "queued" : exec.ok ? "succeeded" : "failed";
      const nextRun = row.repeat_minutes > 0 ? nextRunAtIso(row.run_at, row.repeat_minutes, nowMs) : row.run_at;

      await admin
        .from("scheduled_tasks")
        .update({
          status: nextStatus,
          run_at: nextRun,
          last_run_at: nowIso,
          last_result: exec.ok ? exec.summary : "",
          last_error: exec.ok ? "" : exec.error,
        })
        .match({ user_id: row.user_id, app_id: row.app_id, task_id: row.task_id });

      await admin.from("scheduled_task_runs").insert({
        user_id: row.user_id,
        app_id: row.app_id,
        task_id: row.task_id,
        ran_at: nowIso,
        action_type: row.action_type,
        status: exec.ok ? "succeeded" : "failed",
        http_status: exec.httpStatus,
        summary: exec.ok ? exec.summary : exec.error,
        error: exec.error,
      });

      results.push({
        taskId: row.task_id,
        appId: row.app_id,
        status: nextStatus,
        summary: exec.summary,
        error: exec.error,
      });
    }

    // Wake Render Go Scheduler only when there is actual work due in scheduler_runs / scheduler_tasks.
    let renderWake: { attempted: boolean; ok: boolean; status?: number; error?: string } = {
      attempted: false,
      ok: false,
    };
    const renderUrl = (Deno.env.get("RENDER_SCHEDULER_URL") ?? "").trim().replace(/\/+$/, "");
    const renderToken = (Deno.env.get("RENDER_SCHEDULER_TOKEN") ?? "").trim();
    if (renderUrl && renderToken) {
      const nowIsoCheck = new Date().toISOString();
      const [{ count: queuedCount }, { count: dueTaskCount }, { count: retryDueCount }, { count: expiredLeaseCount }, { count: waitingParentCount }] = await Promise.all([
        admin.from("scheduler_runs").select("id", { count: "exact", head: true }).eq("status", "QUEUED"),
        admin
          .from("scheduler_tasks")
          .select("id", { count: "exact", head: true })
          .eq("enabled", true)
          .not("next_run_at", "is", null)
          .lte("next_run_at", nowIsoCheck),
        admin
          .from("scheduler_runs")
          .select("id", { count: "exact", head: true })
          .eq("status", "RETRY_WAIT")
          .not("retry_at", "is", null)
          .lte("retry_at", nowIsoCheck),
        admin
          .from("scheduler_runs")
          .select("id", { count: "exact", head: true })
          .eq("status", "RUNNING")
          .not("lease_expires_at", "is", null)
          .lte("lease_expires_at", nowIsoCheck),
        admin
          .from("scheduler_runs")
          .select("id", { count: "exact", head: true })
          .eq("status", "WAITING_CHILDREN"),
      ]);
      const hasRenderWork =
        (queuedCount ?? 0) > 0 ||
        (dueTaskCount ?? 0) > 0 ||
        (retryDueCount ?? 0) > 0 ||
        (expiredLeaseCount ?? 0) > 0 ||
        (waitingParentCount ?? 0) > 0;
      if (hasRenderWork) {
        renderWake.attempted = true;
        const wakeController = new AbortController();
        const wakeTimer = setTimeout(() => wakeController.abort(), 15_000);
        try {
          const wakeRes = await fetch(`${renderUrl}/v1/scheduler/wake`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${renderToken}`,
            },
            signal: wakeController.signal,
          });
          renderWake = { attempted: true, ok: wakeRes.ok, status: wakeRes.status };
        } catch (err) {
          renderWake = {
            attempted: true,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        } finally {
          clearTimeout(wakeTimer);
        }
      }
    }

    return jsonResponse({ ok: true, dispatched: results.length, results, renderWake });
  }

  const targetUserId = authUserId || (isTrustedDispatcher ? String(payload.userId ?? "") : "");
  if (!targetUserId) {
    return jsonResponse({ ok: false, error: "Cần đăng nhập hoặc khóa máy chủ hợp lệ." }, 401);
  }

  if (action === "enqueue") {
    const taskId = String(payload.id ?? payload.taskId ?? "").trim();
    const appId = String(payload.appId ?? "").trim();
    const title = String(payload.title ?? "").trim() || "Tác vụ hẹn giờ";
    const actionType = (String(payload.actionType ?? "notify") as TaskActionType);
    const targetUrl = String(payload.targetUrl ?? "").trim();
    if (!taskId || !appId) {
      return jsonResponse({ ok: false, error: "Thiếu taskId hoặc appId." }, 400);
    }
    if (actionType === "webhook") {
      const check = validateWebhookUrl(targetUrl);
      if (!check.ok) return jsonResponse({ ok: false, error: check.error }, 400);
    }
    const runAt = String(payload.runAt ?? new Date().toISOString());
    const repeatMinutes = Math.max(0, Math.round(Number(payload.repeatMinutes) || 0));

    const { data, error } = await admin
      .from("scheduled_tasks")
      .upsert(
        {
          user_id: targetUserId,
          app_id: appId,
          task_id: taskId,
          app_name: String(payload.appName ?? appId),
          title,
          message: String(payload.message ?? ""),
          run_at: runAt,
          repeat_minutes: repeatMinutes,
          action_type: actionType,
          target_url: targetUrl,
          payload_json: String(payload.payloadJson ?? "{}"),
          status: "queued",
          last_error: "",
        },
        { onConflict: "user_id,app_id,task_id" },
      )
      .select()
      .single();

    if (error) return jsonResponse({ ok: false, error: error.message }, 500);
    return jsonResponse({ ok: true, task: data });
  }

  if (action === "cancel") {
    const taskId = String(payload.id ?? payload.taskId ?? "").trim();
    const appId = String(payload.appId ?? "").trim();
    const { data, error } = await admin
      .from("scheduled_tasks")
      .update({ status: "cancelled" })
      .match({ user_id: targetUserId, app_id: appId, task_id: taskId })
      .select()
      .maybeSingle();

    if (error) return jsonResponse({ ok: false, error: error.message }, 500);
    return jsonResponse({ ok: true, task: data });
  }

  if (action === "run_now") {
    const taskId = String(payload.id ?? payload.taskId ?? "").trim();
    const appId = String(payload.appId ?? "").trim();
    const { data: row, error } = await admin
      .from("scheduled_tasks")
      .select("*")
      .match({ user_id: targetUserId, app_id: appId, task_id: taskId })
      .maybeSingle();

    if (error || !row) return jsonResponse({ ok: false, error: error?.message || "Không tìm thấy tác vụ." }, 404);
    const typed = row as DbTaskRow;
    const exec = await executeTaskRow(typed);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextStatus = typed.repeat_minutes > 0 ? "queued" : exec.ok ? "succeeded" : "failed";
    const nextRun = typed.repeat_minutes > 0 ? nextRunAtIso(typed.run_at, typed.repeat_minutes, nowMs) : typed.run_at;

    const { data: updated } = await admin
      .from("scheduled_tasks")
      .update({
        status: nextStatus,
        run_at: nextRun,
        attempts: typed.attempts + 1,
        last_run_at: nowIso,
        last_result: exec.ok ? exec.summary : "",
        last_error: exec.ok ? "" : exec.error,
      })
      .match({ user_id: typed.user_id, app_id: typed.app_id, task_id: typed.task_id })
      .select()
      .single();

    const { data: runRow } = await admin
      .from("scheduled_task_runs")
      .insert({
        user_id: typed.user_id,
        app_id: typed.app_id,
        task_id: typed.task_id,
        ran_at: nowIso,
        action_type: typed.action_type,
        status: exec.ok ? "succeeded" : "failed",
        http_status: exec.httpStatus,
        summary: exec.ok ? exec.summary : exec.error,
        error: exec.error,
      })
      .select()
      .single();

    return jsonResponse({ ok: exec.ok, task: updated, run: runRow, error: exec.error || undefined });
  }

  if (action === "list") {
    const appId = String(payload.appId ?? "").trim();
    let taskQuery = admin.from("scheduled_tasks").select("*").eq("user_id", targetUserId);
    let runQuery = admin
      .from("scheduled_task_runs")
      .select("*")
      .eq("user_id", targetUserId)
      .order("ran_at", { ascending: false })
      .limit(50);

    if (appId) {
      taskQuery = taskQuery.eq("app_id", appId);
      runQuery = runQuery.eq("app_id", appId);
    }

    const [{ data: tasks }, { data: runs }] = await Promise.all([taskQuery, runQuery]);
    return jsonResponse({ ok: true, tasks: tasks ?? [], runs: runs ?? [] });
  }

  return jsonResponse({ ok: false, error: `Không hỗ trợ hành động "${action}".` }, 400);
});
