import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getUser = vi.fn(async () => ({ data: { user: null as { id: string } | null } }));
vi.mock("@/utils/supabase/server", () => ({ createClient: async () => ({ auth: { getUser } }) }));

import { resolveTaskAccess } from "./task-access";
import { POST as queuePost } from "@/app/api/tasks/queue/route";

const request = (secret?: string) =>
  new Request("http://localhost/api/tasks/queue", secret ? { headers: { "x-dispatcher-secret": secret } } : undefined);

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example.com");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-key");
  vi.stubEnv("TASK_DISPATCHER_SECRET", "right-secret");
  getUser.mockResolvedValue({ data: { user: null } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("resolveTaskAccess", () => {
  it("rejects callers without a session", async () => {
    expect(await resolveTaskAccess(request(), "victim", { edge: true })).toMatchObject({ ok: false, status: 401 });
    expect(await resolveTaskAccess(request("wrong-secret"), "victim", { edge: true })).toMatchObject({ status: 401 });
    expect(await resolveTaskAccess(request(), "local", { edge: true })).toMatchObject({ status: 401 });
  });

  it("limits a signed-in user to their own tasks", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    expect(await resolveTaskAccess(request(), "", { edge: true })).toMatchObject({ ok: true, userId: "user-1" });
    expect(await resolveTaskAccess(request(), "user-1", { edge: true })).toMatchObject({ ok: true, userId: "user-1" });
    expect(await resolveTaskAccess(request(), "user-2", { edge: true })).toMatchObject({ ok: false, status: 403 });
  });

  it("trusts the dispatcher secret", async () => {
    expect(await resolveTaskAccess(request("right-secret"), "user-2", { edge: true })).toEqual({
      ok: true,
      userId: "user-2",
      trusted: true,
    });
  });

  it("keeps a local install without accounts usable", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(await resolveTaskAccess(request(), "", { edge: false })).toMatchObject({ ok: true, userId: "local" });
  });

  it("keeps the guest scope out of production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(await resolveTaskAccess(request(), "local", { edge: false })).toMatchObject({ ok: false, status: 401 });
  });
});

it("never forwards privileged queue actions", async () => {
  getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
  const fetchMock = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  const res = await queuePost(
    new Request("http://localhost/api/tasks/queue", {
      method: "POST",
      body: JSON.stringify({ action: "dispatch_due", userId: "user-1" }),
    }),
  );
  expect(res.status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();
});
