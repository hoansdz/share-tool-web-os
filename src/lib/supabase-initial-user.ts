import { cookies } from "next/headers";
import type { UserRole } from "@/lib/permissions";
import { createClient } from "@/utils/supabase/server";

export interface InitialSupabaseUser {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: UserRole;
}

/**
 * Đọc phiên Supabase hiện có từ cookie để truyền user ban đầu xuống shell.
 * Lỗi cấu hình hoặc phiên hỏng đều trả null để shell fallback về hồ sơ cục bộ.
 */
export async function resolveInitialSupabaseUser(): Promise<InitialSupabaseUser | null> {
  try {
    const cookieStore = await cookies();
    const hasSessionCookie = cookieStore.getAll().some((cookie) => cookie.name.startsWith("sb-"));
    if (!hasSessionCookie) return null;
    const supabase = await createClient();
    if (!supabase) return null;
    const { data } = await supabase.auth.getUser();
    if (!data.user) return null;
    const meta = (data.user.user_metadata ?? {}) as { full_name?: string; name?: string; role?: UserRole };
    return {
      id: data.user.id,
      email: data.user.email,
      name: meta.full_name ?? meta.name ?? null,
      role: data.user.app_metadata.role,
    };
  } catch {
    return null;
  }
}
