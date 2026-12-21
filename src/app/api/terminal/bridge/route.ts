import { terminalOwner } from "../owner";
import { NextResponse } from "next/server";
import { resolveBridgeCommand, subscribeBridge, type BridgeResponse } from "@/lib/terminal-bridge-bus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** SSE stream subscribed by the active WebOS Desktop browser session to receive CLI commands. */
export async function GET() {
  const { error } = await terminalOwner();
  if (error) return error;
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let keepAlive: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(": connected\n\n"));
      unsubscribe = subscribeBridge((req) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(req)}\n\n`));
        } catch {
          // Stream closed
        }
      });
      keepAlive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          if (keepAlive) clearInterval(keepAlive);
        }
      }, 20_000);
    },
    cancel() {
      if (keepAlive) clearInterval(keepAlive);
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

/** Desktop client replies to a pending CLI bridge request here. */
export async function POST(request: Request) {
  const { error } = await terminalOwner();
  if (error) return error;
  let body: { id?: string; response?: BridgeResponse } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "Payload không hợp lệ." }, { status: 400 });
  }
  const id = (body.id ?? "").trim();
  if (!id || !body.response) {
    return NextResponse.json({ ok: false, error: "Thiếu id hoặc response." }, { status: 400 });
  }
  const matched = resolveBridgeCommand(id, body.response);
  return NextResponse.json({ ok: matched }, { status: matched ? 200 : 404 });
}
