import { rememberSession, restoreSession } from "./session";
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let browserClient: SupabaseClient | null = null;

export function getSupabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    "";
  return { url, key, configured: Boolean(url && key) };
}

/**
 * Reuse a single browser Supabase client across the shell and apps to avoid
 * re-allocating auth listeners and storage adapters on every render.
 */
export function createClient(): SupabaseClient | null {
  const { url, key, configured } = getSupabaseEnv();
  if (!configured) return null;
  if (!browserClient) {
    browserClient = createBrowserClient(url, key);
    if (typeof window !== "undefined") rememberSession(browserClient, sessionKey(url));
  }
  return browserClient;
}

function sessionKey(url: string) {
  return `webos:refresh:${new URL(url).host}`;
}

let restoring: ReturnType<typeof restoreSession> | undefined;

export function restoreBrowserUser() {
  const client = createClient();
  if (!client) return Promise.resolve(null);
  restoring ??= restoreSession(client, sessionKey(getSupabaseEnv().url)).finally(() => {
    restoring = undefined;
  });
  return restoring;
}
