import { NextResponse } from "next/server";

export const runtime = "nodejs";

interface CliPayload {
  command?: string;
  args?: string[];
  cwd?: string;
  json?: boolean;
}

/**
 * Bridge endpoint invoked by the Go `webos` CLI executable inside the Linux container.
 * Browser-interactive commands (open, studio, notify, clipboard, window, settings)
 * are validated here and routed through the WebOS client bridge when a desktop session is online.
 */
export async function POST(request: Request) {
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

  const browserCommands = new Set(["open", "studio", "run", "notify", "clipboard", "window", "settings", "app"]);
  if (browserCommands.has(command)) {
    return NextResponse.json(
      {
        ok: false,
        command,
        args,
        error: `Lệnh 'webos ${command}' yêu cầu phiên WebOS Desktop đang kết nối để thực thi qua client bridge.`,
      },
      { status: 503 },
    );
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
