import { afterEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rememberSession, restoreSession } from "./session";

function setup() {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  const auth = {
    onAuthStateChange: vi.fn(),
    getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    refreshSession: vi.fn().mockResolvedValue({ error: null }),
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: "verified" } } }),
  };
  const client = { auth } as unknown as SupabaseClient;
  rememberSession(client, "key");
  return { store, auth, client, emit: auth.onAuthStateChange.mock.calls[0][0] };
}

afterEach(() => vi.unstubAllGlobals());

it("restores after cookie loss, rotates the token and forgets it on logout", async () => {
  const { store, auth, client, emit } = setup();
  emit("SIGNED_IN", { refresh_token: "one" });
  emit("INITIAL_SESSION", null);
  expect(await restoreSession(client, "key")).toEqual({ id: "verified" });
  expect(auth.refreshSession).toHaveBeenCalledWith({ refresh_token: "one" });
  emit("TOKEN_REFRESHED", { refresh_token: "two" });
  expect(store.get("key")).toBe("two");
  emit("SIGNED_OUT", null);
  expect(await restoreSession(client, "key")).toBeNull();
});

it("prefers an existing session over a backup", async () => {
  const { auth, client, store } = setup();
  store.set("key", "old");
  auth.getSession.mockResolvedValue({ data: { session: {} } });
  expect(await restoreSession(client, "key")).toEqual({ id: "verified" });
  expect(auth.refreshSession).not.toHaveBeenCalled();
});

it("keeps the token on network failure and discards a rejected token", async () => {
  const { store, auth, client } = setup();
  store.set("key", "token");
  auth.refreshSession.mockResolvedValueOnce({ error: { status: 503 } });
  await expect(restoreSession(client, "key")).rejects.toMatchObject({ status: 503 });
  expect(store.get("key")).toBe("token");
  auth.refreshSession.mockResolvedValueOnce({ error: { status: 400 } });
  expect(await restoreSession(client, "key")).toBeNull();
  expect(store.has("key")).toBe(false);
  expect(auth.getUser).not.toHaveBeenCalled();
});
