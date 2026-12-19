import {
  dispatchDueTasks,
  forwardToEdgeDispatcher,
  resolveEdgeDispatcherConfig,
} from "@/lib/scheduled-tasks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let body: Record<string, unknown> = {};
  try {
    const raw = await request.text();
    if (raw.trim()) {
      body = JSON.parse(raw) as Record<string, unknown>;
    }
  } catch {
    return Response.json({ ok: false, error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const edgeCfg = resolveEdgeDispatcherConfig();
  const authorization = request.headers.get("authorization") ?? undefined;
  if (edgeCfg.enabled) {
    try {
      const remote = await forwardToEdgeDispatcher(
        { action: "dispatch_due", ...body },
        { authorization },
      );
      return Response.json({ ok: true, mode: "edge", ...(remote ?? {}) });
    } catch (error) {
      return Response.json(
        { ok: false, error: error instanceof Error ? error.message : String(error) },
        { status: 502 },
      );
    }
  }

  const userId = typeof body.userId === "string" && body.userId.trim() ? body.userId.trim() : undefined;
  const nowMs = typeof body.nowMs === "number" && Number.isFinite(body.nowMs) ? body.nowMs : Date.now();
  const result = await dispatchDueTasks(nowMs, userId, {
    allowLocalhost: process.env.WEBOS_ALLOW_LOCALHOST_WEBHOOK === "true",
  });

  return Response.json({
    ok: true,
    mode: "local",
    dispatched: result.dispatched,
    results: result.results,
  });
}
