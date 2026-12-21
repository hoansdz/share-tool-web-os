import { terminalOwner } from "../owner";
import { NextResponse } from "next/server";
import { dispatchBridgeCommand } from "@/lib/terminal-bridge-bus";

export const runtime = "nodejs";

interface CliPayload {
  command?: string;
  args?: string[];
  cwd?: string;
  json?: boolean;
}

const BROWSER_COMMANDS = new Set(["open", "studio", "run", "notify", "clipboard", "window", "settings", "app"]);

/**
 * Bridge endpoint invoked by the Go `webos` CLI executable inside the Linux container.
 * Browser-interactive commands are dispatched over the SSE bridge to the active WebOS Desktop session.
 */
export async function POST(request: Request) {
  const { error } = await terminalOwner();
  if (error) return error;
  let body: CliPayload = {};
  try {
    body = (await request.json()) as CliPayload;
  } catch {
    return NextResponse.json({ ok: false, error: "Payload JSON không hợp lệ." }, { status: 400 });
  }

  const command = (body.command ?? "").trim();
  const args = Array.isArray(body.args) ? body.args.map(String) : [];

  if (!command) {
    return NextResponse.json({ ok: false, error: "Thiếu tên lệnh." }, { status: 400 });
  }

  if (BROWSER_COMMANDS.has(command)) {
    const reply = await dispatchBridgeCommand(command, args, body.cwd);
    return NextResponse.json(reply, { status: reply.ok ? 200 : 503 });
  }

  return NextResponse.json(
    {
      ok: false,
      command,
      args,
      error: `Lệnh 'webos ${command}' chưa được cấu hình backend bridge.`,
    },
    { status: 501 },
  );
}
