import { timingSafeEqual } from "node:crypto";
import {
  getWebosMcpDiscoveryInfo,
  handleWebosMcpRequest,
} from "@/lib/mcp/webos-mcp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json(getWebosMcpDiscoveryInfo());
}

const quota = new Map<number, { until: number; used: number }>();

function safeTokenEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function authorize(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const tokens = [process.env.WEBOS_MCP_READ_TOKEN, process.env.WEBOS_MCP_PREVIEW_TOKEN,
    process.env.WEBOS_MCP_WRITE_TOKEN, process.env.WEBOS_MCP_OVERWRITE_TOKEN];
  let matched = -1;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const ok = token ? safeTokenEqual(header, `Bearer ${token}`) : false;
    if (ok && matched === -1) {
      matched = i;
    }
  }
  return matched;
}

function consume(level: number, cost: number) {
  const now = Date.now();
  let bucket = quota.get(level);
  if (!bucket || bucket.until <= now) {
    bucket = { until: now + 60_000, used: 0 };
    quota.set(level, bucket);
  }
  bucket.used += cost;
  return bucket.used <= 120;
}

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  let size = 0;
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return text + decoder.decode();
    size += chunk.value.byteLength;
    if (size > 1024 * 1024) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
}

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return new Response(null, { status: 403 });
  const level = authorize(request);
  if (level < 0) return new Response(null, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  if (!consume(level, 1)) return new Response(null, { status: 429 });
  const rawBody = await readBody(request);
  if (rawBody === null) return new Response(null, { status: 413 });
  if (!rawBody.trim()) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 },
    );
  }

  const calls = Array.isArray(parsed) ? parsed : [parsed];
  if (!calls.length || calls.length > 8) return new Response(null, { status: 400 });
  if (!consume(level, calls.length - 1)) return new Response(null, { status: 429 });

  async function dispatch(item: unknown) {
    const rpc = item as { id?: unknown; method?: string; params?: { name?: string; arguments?: { overwrite?: boolean } } };
    if (rpc?.method === "tools/call" && rpc.id !== undefined) {
      const name = rpc.params?.name;
      const required = name === "rollback_app" ? 3 : name === "create_autolang_app" ? (rpc.params?.arguments?.overwrite === true ? 3 : 2)
        : ["get_autolang_guide","list_autolang_apps","read_autolang_app","list_app_versions","list_app_registry"].includes(name ?? "") ? 0 : 1;
      if (level < required) return { jsonrpc: "2.0", id: rpc.id, error: { code: -32001, message: "Insufficient MCP permissions" } };
    }
    return handleWebosMcpRequest(item);
  }

  if (Array.isArray(parsed)) {
    const out = [];
    for (const item of parsed) {
      const reply = await dispatch(item);
      if (reply !== null) out.push(reply);
    }
    if (out.length === 0) {
      return new Response(null, { status: 202 });
    }
    return Response.json(out);
  }

  const reply = await dispatch(parsed);
  if (reply === null) {
    return new Response(null, { status: 202 });
  }
  return Response.json(reply);
}
