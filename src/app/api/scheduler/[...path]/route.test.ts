import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockGetClaims = vi.fn();
vi.mock("@/utils/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getClaims: mockGetClaims,
    },
  }),
}));

import { DELETE, GET, POST } from "./route";

function makeReq(path: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
  const url = `http://localhost:3000/api/scheduler/${path}`;
  return new NextRequest(url, {
    method: init.method ?? "GET",
    body: init.body,
    headers: init.headers,
  });
}

function makeCtx(path: string) {
  return {
    params: Promise.resolve({ path: path.split("?")[0].split("/").filter(Boolean) }),
  };
}

describe("/api/scheduler/[...path] notify proxy", () => {
  const ownerId = "a41439fe-3096-402b-873b-6c577daf454c";

  beforeEach(() => {
    vi.stubEnv("SCHEDULER_BASE_URL", "https://scheduler.example");
    vi.stubEnv("SCHEDULER_API_TOKEN", "secret-token");
    vi.stubEnv("SCHEDULER_OWNER_ID", ownerId);
    mockGetClaims.mockResolvedValue({ data: { claims: { sub: ownerId } }, error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    mockGetClaims.mockReset();
  });

  it("lets only the owner's shell manage exported schedules", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json([]));
    const call = async (method: "GET" | "POST", path: string, headers?: Record<string, string>) => {
      const req = makeReq(path, { method, headers, body: method === "POST" ? "{}" : undefined });
      return (await (method === "GET" ? GET : POST)(req, makeCtx(path))).status;
    };

    expect(await call("GET", "v1/exports?projectId=game")).toBe(200);
    for (const action of ["enable", "disable", "rotate"]) {
      expect(await call("POST", `v1/exports/${action}`)).toBe(200);
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);

    expect(await call("POST", "v1/exports")).toBe(400);
    expect(await call("GET", "v1/exports/enable")).toBe(400);
    expect(await call("POST", "v1/exports/delete")).toBe(400);
    expect(await call("POST", "v1/public/abc")).toBe(400);
    expect(await call("GET", "v1/exports", { ["x-webos-app-id"]: "game" })).toBe(403);
    expect(await call("POST", "v1/exports/enable", { ["x-webos-app-id"]: "game" })).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("allows only listed method/path pairs under v1/notify", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );

    for (const path of ["v1/notify/config", "v1/notify/inbox?limit=20"]) {
      const res = await GET(makeReq(path), makeCtx(path));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }

    for (const path of [
      "v1/notify/subscribe",
      "v1/notify/unsubscribe",
      "v1/notify/test",
      "v1/notify/read",
      "v1/notify/clear",
    ]) {
      const res = await POST(makeReq(path, { method: "POST", body: "{}" }), makeCtx(path));
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }

    const wrongMethodGet = await GET(makeReq("v1/notify/subscribe"), makeCtx("v1/notify/subscribe"));
    expect(wrongMethodGet.status).toBe(400);
    expect(wrongMethodGet.headers.get("cache-control")).toBe("private, no-store");

    const wrongMethodPost = await POST(makeReq("v1/notify/config", { method: "POST", body: "{}" }), makeCtx("v1/notify/config"));
    expect(wrongMethodPost.status).toBe(400);

    const wrongMethodDelete = await DELETE(makeReq("v1/notify/clear", { method: "DELETE" }), makeCtx("v1/notify/clear"));
    expect(wrongMethodDelete.status).toBe(400);

    const unknownPath = await POST(makeReq("v1/notify/send", { method: "POST", body: "{}" }), makeCtx("v1/notify/send"));
    expect(unknownPath.status).toBe(400);

    const nestedPath = await GET(makeReq("v1/notify/config/extra"), makeCtx("v1/notify/config/extra"));
    expect(nestedPath.status).toBe(400);

    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("enforces 16 KB body limit on POST v1/notify/* routes", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const bigBody = JSON.stringify({ endpoint: "https://fcm.googleapis.com/" + "a".repeat(17 * 1024) });
    const res = await POST(
      makeReq("v1/notify/subscribe", { method: "POST", body: bigBody }),
      makeCtx("v1/notify/subscribe"),
    );
    expect(res.status).toBe(413);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(fetchMock).not.toHaveBeenCalled();

    const headerBig = await POST(
      makeReq("v1/notify/subscribe", {
        method: "POST",
        body: "{}",
        headers: { "content-length": String(17 * 1024) },
      }),
      makeCtx("v1/notify/subscribe"),
    );
    expect(headerBig.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not log upstream response text for notify errors", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "SENSITIVE_SECRET_TOKEN_XYZ" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const res = await POST(
      makeReq("v1/notify/subscribe", { method: "POST", body: "{}" }),
      makeCtx("v1/notify/subscribe"),
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0]?.[0])).toBe("[scheduler-proxy] 400 POST /v1/notify/subscribe");
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("SENSITIVE_SECRET_TOKEN_XYZ");
  });

  it("returns private, no-store on auth and upstream errors", async () => {
    mockGetClaims.mockResolvedValue({ data: null, error: null });
    const unauth = await GET(makeReq("v1/notify/config"), makeCtx("v1/notify/config"));
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toBe("private, no-store");

    mockGetClaims.mockResolvedValue({ data: { claims: { sub: "other-user" } }, error: null });
    const forbidden = await GET(makeReq("v1/notify/config"), makeCtx("v1/notify/config"));
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get("cache-control")).toBe("private, no-store");
  });

  it("enforces app-scoped restrictions when x-webos-app-id is present", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );

    const invalidHeader = await GET(
      makeReq("v1/tasks", { headers: { "x-webos-app-id": "BAD_APP" } }),
      makeCtx("v1/tasks"),
    );
    expect(invalidHeader.status).toBe(400);

    for (const blocked of [
      "v1/notify/config",
      "v1/deployments",
      "v1/metrics",
      "v1/metrics/scripts",
      "v1/system/resources",
      "v1/scheduler/wake",
      "v1/storage/usage",
      "v1/cache",
      "v1/cache/usage",
      "v1/runs/tree",
    ]) {
      const res = await GET(
        makeReq(blocked, { headers: { "x-webos-app-id": "my-app" } }),
        makeCtx(blocked),
      );
      expect(res.status, blocked).toBe(403);
    }

    const crossList = await GET(
      makeReq("v1/tasks?projectId=other-app", { headers: { "x-webos-app-id": "my-app" } }),
      makeCtx("v1/tasks"),
    );
    expect(crossList.status).toBe(403);

    const crossExecute = await POST(
      makeReq("v1/execute", {
        method: "POST",
        headers: { "x-webos-app-id": "my-app" },
        body: JSON.stringify({ projectId: "other-app", script: "a" }),
      }),
      makeCtx("v1/execute"),
    );
    expect(crossExecute.status).toBe(403);

    const missingExecute = await POST(
      makeReq("v1/execute", {
        method: "POST",
        headers: { "x-webos-app-id": "my-app" },
        body: JSON.stringify({ script: "a" }),
      }),
      makeCtx("v1/execute"),
    );
    expect(missingExecute.status).toBe(403);

    const crossAi = await POST(
      makeReq("v1/ai/ask", {
        method: "POST",
        headers: { "x-webos-app-id": "my-app" },
        body: JSON.stringify({ projectId: "other-app", prompt: "hi" }),
      }),
      makeCtx("v1/ai/ask"),
    );
    expect(crossAi.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();

    const ownList = await GET(
      makeReq("v1/tasks", { headers: { "x-webos-app-id": "my-app" } }),
      makeCtx("v1/tasks"),
    );
    expect(ownList.status).toBe(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("projectId=my-app");

    const ownItem = await GET(
      makeReq("v1/tasks/task-1/runs", { headers: { "x-webos-app-id": "my-app" } }),
      makeCtx("v1/tasks/task-1/runs"),
    );
    expect(ownItem.status).toBe(200);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("projectId=my-app");

    const ownExecute = await POST(
      makeReq("v1/execute", {
        method: "POST",
        headers: { "x-webos-app-id": "my-app" },
        body: JSON.stringify({ projectId: "my-app", script: "a" }),
      }),
      makeCtx("v1/execute"),
    );
    expect(ownExecute.status).toBe(200);
  });
});
