import { NextResponse } from "next/server";
import { TERMINAL_OWNER_ID } from "@/lib/terminal-owner";
import { createClient } from "@/utils/supabase/server";

export async function terminalOwner() {
  const client = await createClient();
  if (!client) {
    return { error: NextResponse.json({ ok: false, error: "Chưa cấu hình Supabase." }, { status: 503 }) };
  }
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    return { error: NextResponse.json({ ok: false, error: "Hãy đăng nhập WebOS để mở Terminal." }, { status: 401 }) };
  }
  if (data.user.id !== TERMINAL_OWNER_ID) {
    return { error: NextResponse.json({ ok: false, error: "Cloud Terminal chỉ dành cho chủ hệ thống." }, { status: 403 }) };
  }
  return { user: data.user };
}
