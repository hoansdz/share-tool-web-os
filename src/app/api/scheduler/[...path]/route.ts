import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_BASE_URL = "https://share-tool-web-os.onrender.com";
const REQUEST_TIMEOUT_MS = 25_000;
const AI_ASK_TIMEOUT_MS = 95_000;
const AI_ASK_MAX_BYTES = 256 * 1024;
const NOTIFY_MAX_BYTES = 16 * 1024;
/** A deployment first runs every schedule once on the server (at most 100 seconds). */
const DEPLOY_TIMEOUT_MS = 115_000;
export const maxDuration = 120;

const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" };
const APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

function parseScopedAppId(req: NextRequest): { ok: true; appId: string | null } | { ok: false } {
  const raw = req.headers.get("x-webos-app-id");
  if (raw === null) return { ok: true, appId: null };
  const trimmed = raw.trim();
  if (!APP_ID_RE.test(trimmed)) return { ok: false };
  return { ok: true, appId: trimmed };
}

function isBlockedForScopedApp(segments: string[]): boolean {
  if (segments[0] !== "v1") return false;
  const joined = segments.join("/");
  if (segments[1] === "notify") return true;
  if (segments[1] === "exports") return true;
  if (segments[1] === "deployments") return true;
  if (segments[1] === "metrics") return true;
  if (joined === "v1/system/resources") return true;
  if (joined === "v1/scheduler/wake") return true;
  if (joined === "v1/storage/usage") return true;
  if (joined === "v1/cache" || joined === "v1/cache/usage") return true;
  if (joined === "v1/runs/tree") return true;
  return false;
}

function isAiRoute(segments: string[]): boolean {
  return segments.length >= 2 && segments[0] === "v1" && segments[1] === "ai";
}

function isNotifyRoute(segments: string[]): boolean {
  return segments.length >= 2 && segments[0] === "v1" && segments[1] === "notify";
}

function isAllowedPath(segments: string[], method: string): boolean {
  if (segments.length === 0) return false;
  if (segments.length === 1 && segments[0] === "health") return true;
  if (segments[0] !== "v1") return false;
  const section = segments[1];
  if (!section) return false;
  if (section === "ai") {
    return (
      segments.length === 3 &&
      ((method === "POST" && segments[2] === "ask") ||
        (method === "GET" && segments[2] === "usage"))
    );
  }
  if (section === "exports") {
    if (method === "GET") return segments.length === 2;
    return (
      method === "POST" &&
      segments.length === 3 &&
      (segments[2] === "enable" || segments[2] === "disable" || segments[2] === "rotate")
    );
  }
  // The public link is called on the scheduler directly, never with the owner's token.
  if (section === "public") return false;
  if (section === "notify") {
    if (segments.length !== 3) return false;
    const action = segments[2];
    if (method === "GET") return action === "config" || action === "inbox";
    if (method === "POST") {
      return (
        action === "subscribe" ||
        action === "unsubscribe" ||
        action === "test" ||
        action === "read" ||
        action === "clear"
      );
    }
    return false;
  }
  return (
    section === "execute" ||
    section === "call" ||
    section === "metrics" ||
    section === "storage" ||
    section === "cache" ||
    section === "deployments" ||
    section === "tasks" ||
    section === "runs" ||
    section === "events"
  );
}

function getServerConfig() {
  const baseUrl = (process.env.SCHEDULER_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const token = (process.env.SCHEDULER_API_TOKEN || "").trim();
  return { baseUrl, token };
}

function jsonNoStore(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: PRIVATE_NO_STORE });
}

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  const method = req.method.toUpperCase();
  const scoped = parseScopedAppId(req);
  if (!scoped.ok) {
    return jsonNoStore({ error: "Mã ứng dụng không hợp lệ" }, 400);
  }
  const scopedAppId = scoped.appId;

  const { baseUrl, token } = getServerConfig();
  const isHealth = path.length === 1 && path[0] === "health";
  const isEvents = path.length === 2 && path[0] === "v1" && path[1] === "events";
  const isAi = isAiRoute(path);
  const isAiAsk = isAi && method === "POST" && path[2] === "ask";
  const isNotify = isNotifyRoute(path);

  const routeLabel = `${method} /${path.join("/")}`;

  if (!isHealth && !token) {
    console.warn(`[scheduler-proxy] 503 ${routeLabel}: missing SCHEDULER_API_TOKEN`);
    return jsonNoStore(
      { error: "Chưa cấu hình SCHEDULER_API_TOKEN trên server WebOS" },
      503,
    );
  }

  if (!isHealth) {
    const owner = process.env.SCHEDULER_OWNER_ID?.trim();
    const client = await createClient();
    if (!owner || !client) {
      console.warn(`[scheduler-proxy] 503 ${routeLabel}: missing SCHEDULER_OWNER_ID or auth client`);
      return jsonNoStore({ error: "Scheduler owner not configured" }, 503);
    }
    // Checks the token's signature here instead of asking the Auth server on every request.
    const { data, error } = await client.auth.getClaims();
    if (error || !data?.claims.sub) {
      console.warn(`[scheduler-proxy] 401 ${routeLabel}: sign in required`);
      return jsonNoStore({ error: "Bạn cần đăng nhập." }, 401);
    }
    if (data.claims.sub !== owner) {
      console.warn(`[scheduler-proxy] 403 ${routeLabel}: user does not match SCHEDULER_OWNER_ID`);
      return jsonNoStore({ error: "Forbidden" }, 403);
    }
  }

  if (scopedAppId && isBlockedForScopedApp(path)) {
    console.warn(`[scheduler-proxy] 403 ${routeLabel}: blocked for app-scoped request`);
    return jsonNoStore({ error: "Forbidden" }, 403);
  }

  if (!isAllowedPath(path, method)) {
    return jsonNoStore({ error: "Đường dẫn Scheduler API không hợp lệ" }, 400);
  }

  const targetUrl = new URL(`${baseUrl}/${path.map(encodeURIComponent).join("/")}`);
  targetUrl.search = req.nextUrl.search;

  const isTasksCollection = path.length === 2 && path[0] === "v1" && path[1] === "tasks";
  const isTasksItem = path.length >= 3 && path[0] === "v1" && path[1] === "tasks";
  if (scopedAppId) {
    if (method === "GET" && isTasksCollection) {
      const requestedProject = targetUrl.searchParams.get("projectId");
      if (requestedProject !== null && requestedProject !== scopedAppId) {
        return jsonNoStore({ error: "Forbidden" }, 403);
      }
      targetUrl.searchParams.set("projectId", scopedAppId);
    } else if (isTasksItem) {
      const requestedProject = targetUrl.searchParams.get("projectId");
      if (requestedProject !== null && requestedProject !== scopedAppId) {
        return jsonNoStore({ error: "Forbidden" }, 403);
      }
      targetUrl.searchParams.set("projectId", scopedAppId);
    }
  }

  const headers: Record<string, string> = {
    Accept: isEvents ? "text/event-stream" : "application/json",
  };
  if (token && !isHealth) {
    headers.Authorization = `Bearer ${token}`;
  }

  let body: string | undefined;
  if (method !== "GET" && method !== "HEAD" && method !== "DELETE") {
    const maxBytes = isAiAsk ? AI_ASK_MAX_BYTES : isNotify ? NOTIFY_MAX_BYTES : 0;
    if (maxBytes > 0) {
      const contentLength = Number(req.headers.get("content-length") ?? 0);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        console.warn(`[scheduler-proxy] 413 ${routeLabel}`);
        return jsonNoStore(
          {
            error: isNotify
              ? "NOTIFY_INVALID: Dữ liệu gửi lên vượt quá 16 KB."
              : "AI_INPUT_TOO_LARGE: Nội dung yêu cầu AI vượt quá 256 KB.",
          },
          413,
        );
      }
    }
    headers["Content-Type"] = "application/json";
    body = await req.text();
    if (maxBytes > 0 && Buffer.byteLength(body, "utf8") > maxBytes) {
      console.warn(`[scheduler-proxy] 413 ${routeLabel}`);
      return jsonNoStore(
        {
          error: isNotify
            ? "NOTIFY_INVALID: Dữ liệu gửi lên vượt quá 16 KB."
            : "AI_INPUT_TOO_LARGE: Nội dung yêu cầu AI vượt quá 256 KB.",
        },
        413,
      );
    }

    const joined = path.join("/");
    const requiresProjectMatch =
      method === "POST" && (joined === "v1/execute" || joined === "v1/call" || joined === "v1/tasks");
    const checksOptionalProject = method === "POST" && joined === "v1/ai/ask";
    if (scopedAppId && (requiresProjectMatch || checksOptionalProject)) {
      let parsed: Record<string, unknown> | null = null;
      try {
        const raw = JSON.parse(body) as unknown;
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          parsed = raw as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
      if (!parsed) {
        return jsonNoStore({ error: "Dữ liệu JSON không hợp lệ" }, 400);
      }
      const bodyProjectId = parsed.projectId;
      if (requiresProjectMatch) {
        if (typeof bodyProjectId !== "string" || bodyProjectId !== scopedAppId) {
          return jsonNoStore({ error: "Forbidden" }, 403);
        }
      } else if (
        bodyProjectId !== undefined &&
        bodyProjectId !== null &&
        bodyProjectId !== "" &&
        bodyProjectId !== scopedAppId
      ) {
        return jsonNoStore({ error: "Forbidden" }, 403);
      }
    }
  }

  const controller = new AbortController();
  const timeoutMs = isAiAsk
    ? AI_ASK_TIMEOUT_MS
    : method === "POST" && path.join("/") === "v1/deployments"
      ? DEPLOY_TIMEOUT_MS
      : REQUEST_TIMEOUT_MS;
  let timedOut = false;
  const onClientAbort = () => controller.abort();
  if (isAi) {
    if (req.signal.aborted) {
      controller.abort();
    } else {
      req.signal.addEventListener("abort", onClientAbort, { once: true });
    }
  }
  const timer = isEvents ? null : setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method,
      headers,
      body,
      signal: isEvents ? req.signal : controller.signal,
      cache: "no-store",
    });

    if (isEvents && upstream.body) {
      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    const text = await upstream.text();
    if (upstream.status >= 400) {
      if (isAi || isNotify) {
        console.warn(`[scheduler-proxy] ${upstream.status} ${routeLabel}`);
      } else {
        console.warn(
          `[scheduler-proxy] ${upstream.status} ${routeLabel}: ${text.slice(0, 240).replace(/\s+/g, " ").trim()}`,
        );
      }
    }
    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    return new Response(text, {
      status: upstream.status,
      headers: {
        "Content-Type": contentType,
        ...PRIVATE_NO_STORE,
      },
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    if (isAi) {
      if (isAbort && !timedOut && req.signal.aborted) {
        console.warn(`[scheduler-proxy] 499 ${routeLabel}`);
        return new Response(null, { status: 499, headers: PRIVATE_NO_STORE });
      }
      if (isAbort) {
        console.error(`[scheduler-proxy] 504 ${routeLabel}`);
        return jsonNoStore(
          { error: "AI_TIMEOUT: Dịch vụ AI phản hồi quá chậm." },
          504,
        );
      }
      console.error(`[scheduler-proxy] 502 ${routeLabel}`);
      return jsonNoStore(
        { error: "AI_UNAVAILABLE: Không thể kết nối tới dịch vụ AI." },
        502,
      );
    }
    if (isNotify) {
      if (isAbort) {
        console.error(`[scheduler-proxy] 504 ${routeLabel}`);
        return jsonNoStore(
          { error: "NOTIFY_UNAVAILABLE: Dịch vụ thông báo phản hồi quá chậm." },
          504,
        );
      }
      console.error(`[scheduler-proxy] 502 ${routeLabel}`);
      return jsonNoStore(
        { error: "NOTIFY_UNAVAILABLE: Không thể kết nối tới dịch vụ thông báo." },
        502,
      );
    }
    if (isAbort) {
      console.error(`[scheduler-proxy] 504 ${routeLabel}: upstream timeout after ${timeoutMs}ms`);
      return jsonNoStore(
        { error: "Dịch vụ Scheduler phản hồi quá chậm hoặc đang khởi động lại" },
        504,
      );
    }
    console.error(`[scheduler-proxy] 502 ${routeLabel}:`, err instanceof Error ? err.message : String(err));
    return jsonNoStore(
      { error: "Không thể kết nối tới dịch vụ Scheduler" },
      502,
    );
  } finally {
    if (timer) clearTimeout(timer);
    if (isAi) req.signal.removeEventListener("abort", onClientAbort);
  }
}

export async function GET(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}

export async function POST(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}
