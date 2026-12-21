import { terminalOwner } from "../owner";
import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

function signTerminalToken(payload: { sub: string; name: string; role: string; exp: number }, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export async function POST() {
  const serviceUrl = (process.env.TERMINAL_SERVICE_URL ?? "").trim().replace(/\/+$/, "");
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

  const { user, error } = await terminalOwner();
  if (error) return error;
  const userId = user.id;
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(serviceUrl) &&
      !(process.env.NODE_ENV === "development" && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(serviceUrl))) {
    return NextResponse.json({ ok: false, error: "Chưa cấu hình URL hợp lệ cho Cloud Terminal (TERMINAL_SERVICE_URL)." }, { status: 503 });
  }
  const name = user.user_metadata?.display_name;
  const displayName = typeof name === "string" ? name.trim().slice(0, 64) || "webos" : "webos";
  const role = "user";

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
