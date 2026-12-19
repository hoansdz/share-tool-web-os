import type { SupabaseClient } from "@supabase/supabase-js";

export function rememberSession(client: SupabaseClient, key: string) {
  client.auth.onAuthStateChange((event, session) => {
    try {
      if (event === "SIGNED_OUT") localStorage.removeItem(key);
      else if (session?.refresh_token) localStorage.setItem(key, session.refresh_token);
    } catch {
      // Cookies still work when browser storage is disabled or full.
    }
  });
}

export async function restoreSession(client: SupabaseClient, key: string) {
  const current = await client.auth.getSession();
  if (current.error) throw current.error;
  if (!current.data.session) {
    let token;
    try {
      token = localStorage.getItem(key);
    } catch {
      return null;
    }
    if (!token) return null;
    const { error } = await client.auth.refreshSession({ refresh_token: token });
    if (error) {
      if (error.status === 400 || error.status === 401 || error.status === 403) {
        if (localStorage.getItem(key) === token) localStorage.removeItem(key);
        return null;
      }
      throw error;
    }
  }
  // Never grant access based on a locally stored profile.
  const { data, error } = await client.auth.getUser();
  if (error) throw error;
  return data.user;
}
