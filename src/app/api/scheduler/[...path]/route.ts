import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_BASE_URL = "https://share-tool-web-os.onrender.com";
const REQUEST_TIMEOUT_MS = 25_000;
/** A deployment first runs every schedule once on the server (at most 100 seconds). */
const DEPLOY_TIMEOUT_MS = 115_000;
export const maxDuration = 120;

function isAllowedPath(segments: string[]): boolean {
  if (segments.length === 0) return false;
  if (segments.length === 1 && segments[0] === "health") return true;
  if (segments[0] !== "v1") return false;
  const section = segments[1];
  if (!section) return false;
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

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  if (!isAllowedPath(path)) {
    return NextResponse.json({ error: "Đường dẫn Scheduler API không hợp lệ" }, { status: 400 });
  }

  const { baseUrl, token } = getServerConfig();
  const isHealth = path.length === 1 && path[0] === "health";
  const isEvents = path.length === 2 && path[0] === "v1" && path[1] === "events";

  const routeLabel = `${req.method.toUpperCase()} /${path.join("/")}`;

  if (!isHealth && !token) {
    console.warn(`[scheduler-proxy] 503 ${routeLabel}: missing SCHEDULER_API_TOKEN`);
    return NextResponse.json(
      { error: "Chưa cấu hình SCHEDULER_API_TOKEN trên server WebOS" },
      { status: 503 },
    );
  }

  if (!isHealth) {
    const owner = process.env.SCHEDULER_OWNER_ID?.trim();
    const client = await createClient();
    if (!owner || !client) {
      console.warn(`[scheduler-proxy] 503 ${routeLabel}: missing SCHEDULER_OWNER_ID or auth client`);
      return NextResponse.json({ error: "Scheduler owner not configured" }, { status: 503 });
    }
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) {
      console.warn(`[scheduler-proxy] 401 ${routeLabel}: sign in required`);
      return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    }
    if (data.user.id !== owner) {
      console.warn(`[scheduler-proxy] 403 ${routeLabel}: user does not match SCHEDULER_OWNER_ID`);
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const targetUrl = new URL(`${baseUrl}/${path.map(encodeURIComponent).join("/")}`);
  targetUrl.search = req.nextUrl.search;

  const headers: Record<string, string> = {
    Accept: isEvents ? "text/event-stream" : "application/json",
  };
  if (token && !isHealth) {
    headers.Authorization = `Bearer ${token}`;
  }

  const method = req.method.toUpperCase();
  let body: string | undefined;
  if (method !== "GET" && method !== "HEAD" && method !== "DELETE") {
    headers["Content-Type"] = "application/json";
    body = await req.text();
  }

  const controller = new AbortController();
  const timeoutMs = method === "POST" && path.join("/") === "v1/deployments" ? DEPLOY_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
  const timer = isEvents ? null : setTimeout(() => controller.abort(), timeoutMs);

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
      console.warn(
        `[scheduler-proxy] ${upstream.status} ${routeLabel}: ${text.slice(0, 240).replace(/\s+/g, " ").trim()}`,
      );
    }
    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    return new Response(text, {
      status: upstream.status,
      headers: { "Content-Type": contentType },
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    if (isAbort) {
      console.error(`[scheduler-proxy] 504 ${routeLabel}: upstream timeout after ${timeoutMs}ms`);
      return NextResponse.json(
        { error: "Dịch vụ Scheduler phản hồi quá chậm hoặc đang khởi động lại" },
        { status: 504 },
      );
    }
    console.error(`[scheduler-proxy] 502 ${routeLabel}:`, err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { error: "Không thể kết nối tới dịch vụ Scheduler" },
      { status: 502 },
    );
  } finally {
    if (timer) clearTimeout(timer);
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
