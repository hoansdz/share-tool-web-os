import { timingSafeEqual } from "node:crypto";
import { LOCAL_SCOPE, sanitizeUserScopeId } from "@/lib/permissions";
import { createClient } from "@/utils/supabase/server";

export type TaskAccess =
  | { ok: true; userId: string; trusted: boolean }
  | { ok: false; status: 401 | 403; error: string };

function hasDispatcherSecret(request: Request): boolean {
  const expected = Buffer.from((process.env.TASK_DISPATCHER_SECRET ?? "").trim());
  const given = Buffer.from((request.headers.get("x-dispatcher-secret") ?? "").trim());
  return expected.length > 0 && expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Decides whose tasks a request may touch. The Edge dispatcher trusts this
 * server's secret, so the `userId` a caller sends must never be believed:
 * it has to match the signed-in session unless the caller holds the secret.
 */
export async function resolveTaskAccess(
  request: Request,
  requestedUserId: string,
  options: { edge: boolean },
): Promise<TaskAccess> {
  const requested = requestedUserId.trim();
  if (hasDispatcherSecret(request)) return { ok: true, userId: requested, trusted: true };

  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  );
  if (!supabaseConfigured && !options.edge) {
    // Self-contained local install: there are no accounts to tell apart.
    return { ok: true, userId: requested || LOCAL_SCOPE, trusted: false };
  }

  const client = supabaseConfigured ? await createClient() : null;
  const { data } = client ? await client.auth.getUser() : { data: { user: null } };
  if (data.user) {
    const own = sanitizeUserScopeId(data.user.id);
    if (requested && requested !== own) {
      return { ok: false, status: 403, error: "Không có quyền truy cập tác vụ của người dùng khác." };
    }
    return { ok: true, userId: own, trusted: false };
  }

  const guestAllowed =
    !options.edge && process.env.NODE_ENV !== "production" && (!requested || requested === LOCAL_SCOPE);
  if (guestAllowed) return { ok: true, userId: LOCAL_SCOPE, trusted: false };
  return { ok: false, status: 401, error: "Hãy đăng nhập WebOS để dùng tác vụ hẹn giờ." };
}
