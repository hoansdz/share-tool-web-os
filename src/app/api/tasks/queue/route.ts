import {
  cancelTask,
  enqueueTask,
  forwardToEdgeDispatcher,
  listTasks,
  resolveEdgeDispatcherConfig,
  runTaskNow,
  type ScheduledTaskOptions,
} from "@/lib/scheduled-tasks";
import type { TaskActionType } from "@/runtime/contracts/host-api";
import { resolveTaskAccess } from "@/lib/task-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

function parseScopedAppId(request: Request): { ok: true; appId: string | null } | { ok: false } {
  const raw = request.headers.get("x-webos-app-id");
  if (raw === null) return { ok: true, appId: null };
  const trimmed = raw.trim();
  if (!APP_ID_RE.test(trimmed)) return { ok: false };
  return { ok: true, appId: trimmed };
}

function resolveLocalOptions(): ScheduledTaskOptions {
  return {
    allowLocalhost: process.env.WEBOS_ALLOW_LOCALHOST_WEBHOOK === "true",
  };
}

export async function GET(request: Request): Promise<Response> {
  const scoped = parseScopedAppId(request);
  if (!scoped.ok) {
    return Response.json({ ok: false, error: "Mã ứng dụng không hợp lệ." }, { status: 400 });
  }
  const url = new URL(request.url);
  const rawAppId = (url.searchParams.get("appId") ?? "").trim();
  if (scoped.appId && rawAppId && rawAppId !== scoped.appId) {
    return Response.json(
      { ok: false, error: "PERMISSION_DENIED: Không được phép truy cập hàng đợi của ứng dụng khác." },
      { status: 403 },
    );
  }
  const appId = scoped.appId ? scoped.appId : rawAppId || undefined;
  const edgeCfg = resolveEdgeDispatcherConfig();
  const authorization = request.headers.get("authorization") ?? undefined;
  const access = await resolveTaskAccess(request, url.searchParams.get("userId") ?? "", { edge: edgeCfg.enabled });
  if (!access.ok) return Response.json({ ok: false, error: access.error }, { status: access.status });
  const userId = access.userId || "local";

  if (edgeCfg.enabled) {
    try {
      const remote = await forwardToEdgeDispatcher<{
        ok?: boolean;
        tasks?: unknown[];
        runs?: unknown[];
      }>(
        { action: "list", userId, ...(appId ? { appId } : {}) },
        { authorization },
      );
      return Response.json({
        ok: true,
        mode: "edge",
        tasks: remote?.tasks ?? [],
        runs: remote?.runs ?? [],
      });
    } catch (error) {
      return Response.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        { status: 502 },
      );
    }
  }

  const data = listTasks(userId, appId, resolveLocalOptions());
  return Response.json({
    ok: true,
    mode: "local",
    tasks: data.tasks,
    runs: data.runs,
  });
}

export async function POST(request: Request): Promise<Response> {
  const scoped = parseScopedAppId(request);
  if (!scoped.ok) {
    return Response.json({ ok: false, error: "Mã ứng dụng không hợp lệ." }, { status: 400 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const action = String(body.action ?? "enqueue");
  const appId = String(body.appId ?? "").trim();
  if (scoped.appId && appId !== scoped.appId) {
    return Response.json(
      { ok: false, error: "PERMISSION_DENIED: Không được phép thao tác hàng đợi của ứng dụng khác." },
      { status: 403 },
    );
  }
  const id = String(body.id ?? body.taskId ?? "").trim();
  const edgeCfg = resolveEdgeDispatcherConfig();
  const authorization = request.headers.get("authorization") ?? undefined;
  const access = await resolveTaskAccess(request, String(body.userId ?? ""), { edge: edgeCfg.enabled });
  if (!access.ok) return Response.json({ ok: false, error: access.error }, { status: access.status });
  const userId = access.userId || "local";

  // The dispatcher's own sweep covers every account, so it only runs via /api/tasks/dispatch.
  if (!["enqueue", "cancel", "run_now"].includes(action)) {
    return Response.json({ ok: false, error: `Không hỗ trợ hành động "${action}".` }, { status: 400 });
  }

  if (edgeCfg.enabled) {
    try {
      const remote = await forwardToEdgeDispatcher({ ...body, action, userId }, { authorization });
      return Response.json({ ok: true, mode: "edge", ...(remote ?? {}) });
    } catch (error) {
      return Response.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        { status: 502 },
      );
    }
  }

  const options = resolveLocalOptions();

  try {
    if (action === "enqueue") {
      const task = enqueueTask(
        {
          id,
          userId,
          appId,
          appName: typeof body.appName === "string" ? body.appName : undefined,
          title: typeof body.title === "string" ? body.title : "",
          message: typeof body.message === "string" ? body.message : "",
          runAt: typeof body.runAt === "string" ? body.runAt : undefined,
          triggerAtMs: typeof body.triggerAtMs === "number" ? body.triggerAtMs : undefined,
          repeatMinutes: typeof body.repeatMinutes === "number" ? body.repeatMinutes : 0,
          actionType: body.actionType as TaskActionType | undefined,
          targetUrl: typeof body.targetUrl === "string" ? body.targetUrl : "",
          payloadJson: typeof body.payloadJson === "string" ? body.payloadJson : "{}",
        },
        options,
      );
      return Response.json({ ok: true, mode: "local", task });
    }

    if (action === "cancel") {
      if (!appId || !id) {
        return Response.json({ ok: false, error: "Thiếu appId hoặc id." }, { status: 400 });
      }
      const task = cancelTask(userId, appId, id, options);
      return Response.json({ ok: true, mode: "local", task });
    }

    if (action === "run_now") {
      if (!appId || !id) {
        return Response.json({ ok: false, error: "Thiếu appId hoặc id." }, { status: 400 });
      }
      const res = await runTaskNow(userId, appId, id, options);
      return Response.json(
        { ok: res.ok, mode: "local", task: res.task, run: res.run, error: res.error },
        { status: res.task ? 200 : 404 },
      );
    }

    return Response.json({ ok: false, error: `Không hỗ trợ hành động "${action}".` }, { status: 400 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      { status: 400 },
    );
  }
}
