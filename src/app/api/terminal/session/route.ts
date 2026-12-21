import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

function signTerminalToken(payload: { sub: string; name: string; role: string; exp: number }, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export async function POST(request: Request) {
  const serviceUrl = (process.env.TERMINAL_SERVICE_URL ?? "http://localhost:8788").replace(/\/+$/, "");
  const secret = process.env.TERMINAL_AUTH_SECRET ?? "";

  if (!secret) {
    return NextResponse.json(
      {
        ok: false,
        error: "Terminal Service chưa được cấu hình (thiếu TERMINAL_AUTH_SECRET ở server).",
      },
      { status: 503 },
    );
  }

  let body: { userId?: string; displayName?: string; role?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  const userId = (body.userId ?? "").trim();
  const displayName = (body.displayName ?? "webos").trim();
  const role = (body.role ?? "user").trim();

  if (!userId) {
    return NextResponse.json({ ok: false, error: "Thiếu thông tin tài khoản người dùng." }, { status: 401 });
  }

  const exp = Math.floor(Date.now() / 1000) + 300;
  const token = signTerminalToken({ sub: userId, name: displayName, role, exp }, secret);
  const wsBaseUrl = serviceUrl.replace(/^http/i, "ws");

  return NextResponse.json({
    ok: true,
    serviceUrl,
    wsBaseUrl,
    token,
    expiresAt: exp * 1000,
  });
}
