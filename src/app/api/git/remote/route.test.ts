import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createClientMock, dnsLookupMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  dnsLookupMock: vi.fn(),
}));

vi.mock("@/utils/supabase/server", () => ({
  createClient: createClientMock,
}));

vi.mock("node:dns/promises", () => ({
  lookup: dnsLookupMock,
}));

import { POST } from "./route";

const authedSupabase = () => ({
  auth: {
    getUser: vi.fn(async () => ({
      data: { user: { id: "user-1" } },
      error: null,
    })),
  },
});

beforeEach(() => {
  createClientMock.mockResolvedValue(authedSupabase());
  dnsLookupMock.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
});

describe("/api/git/remote route validation & security", () => {
  it("returns 401 when unauthenticated", async () => {
    createClientMock.mockResolvedValue({
      auth: {
        getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      },
    });
    const req = new Request("http://localhost/api/git/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "list",
        config: { provider: "github", repo: "octocat/hello-world", branch: "main", subPath: "", token: "" },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("returns 503 when Supabase client is unavailable", async () => {
    createClientMock.mockResolvedValue(null);
    const req = new Request("http://localhost/api/git/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "list",
        config: { provider: "github", repo: "octocat/hello-world", branch: "main", subPath: "", token: "" },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(503);
  });

  it("blocks DNS rebinding resolving to private IP", async () => {
    dnsLookupMock.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const req = new Request("http://localhost/api/git/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "list",
        config: {
          provider: "gitea",
          baseUrl: "https://rebind.example.com",
          repo: "team/app",
          branch: "main",
          subPath: "",
          token: "",
        },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("nội bộ");
  });

  it("rejects invalid repository slug format", async () => {
    const req = new Request("http://localhost/api/git/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "list",
        config: { provider: "github", repo: "invalid-repo", branch: "main", subPath: "", token: "" },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });

  it("blocks path traversal on push", async () => {
    const req = new Request("http://localhost/api/git/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "push",
        config: { provider: "github", repo: "octocat/hello-world", branch: "main", subPath: "", token: "tok" },
        message: "test",
        updates: [{ path: "../secret.txt", content: "x" }],
        deletes: [],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("blocks loopback / private host SSRF for self-hosted providers", async () => {
    const req = new Request("http://localhost/api/git/remote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "list",
        config: {
          provider: "gitea",
          baseUrl: "https://127.0.0.1:3000",
          repo: "team/app",
          branch: "main",
          subPath: "",
          token: "",
        },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("nội bộ");
  });
});

describe("/api/git/remote provider behaviour", () => {
  afterEach(() => vi.unstubAllGlobals());

  const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
  const call = async (body: Record<string, unknown>) => {
    const res = await POST(
      new Request("http://localhost/api/git/remote", { method: "POST", body: JSON.stringify(body) }),
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const stub = (handler: (url: URL, init?: RequestInit) => unknown) => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const result = handler(new URL(input), init);
      return result === undefined
        ? new Response("{}", { status: 404 })
        : result instanceof Response
          ? result
          : new Response(JSON.stringify(result));
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const config = (provider: string, extra = {}) => ({
    provider,
    baseUrl: "https://git.example.com",
    repo: "team/app",
    branch: "main",
    token: "t",
    ...extra,
  });

  it.each(["https://[::1]", "https://[::ffff:127.0.0.1]", "https://localhost.", "https://nas.local"])(
    "blocks the internal address %s",
    async (baseUrl) => {
      const fetchMock = stub(() => ({}));
      const res = await call({ action: "list", config: config("gitea", { baseUrl }) });
      expect(res.status).toBe(422);
      expect(res.body.error).toContain("nội bộ");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("reports every file it leaves out of a pull", async () => {
    const tree = [
      { path: "big.txt", type: "blob", size: 200 * 1024, sha: "big" },
      { path: "logo.png", type: "blob", size: 4, sha: "bin" },
      ...Array.from({ length: 62 }, (_, i) => ({ path: `f${i}.txt`, type: "blob", size: 2, sha: `s${i}` })),
    ];
    stub((url) =>
      url.pathname.includes("/git/trees/")
        ? { tree }
        : { encoding: "base64", content: url.pathname.endsWith("/bin") ? b64("a\u0000b") : b64("ok") },
    );
    const { body } = await call({ action: "pull", config: config("gitea") });
    expect(Object.keys(body.files as object)).toHaveLength(59);
    const omitted = body.omitted as Array<{ path: string; reason: string }>;
    expect(omitted).toContainEqual({ path: "big.txt", reason: "too-large" });
    expect(omitted).toContainEqual({ path: "logo.png", reason: "binary" });
    expect(omitted.filter((item) => item.reason === "too-many")).toHaveLength(3);
  });

  it("reads every page of a GitLab tree", async () => {
    stub((url) => {
      const page = Number(url.searchParams.get("page"));
      return Array.from({ length: page === 1 ? 100 : 5 }, (_, i) => ({
        path: `p${page}-${i}.txt`,
        type: "blob",
        id: "x",
      }));
    });
    const { body } = await call({ action: "list", config: config("gitlab") });
    expect(body.files).toHaveLength(105);
    expect(body.truncated).toBe(false);
  });

  it("reads GitLab projects inside subgroups", async () => {
    const fetchMock = stub(() => []);
    const res = await call({ action: "list", config: { ...config("gitlab"), repo: "group/sub/app" } });
    expect(res.body.ok).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/projects/group%2Fsub%2Fapp/");
  });

  it.each([
    ["github", "../user"],
    ["gitea", "team/.."],
    ["gitlab", "group/../app"],
    ["github", "a/b/c"],
  ] as const)("rejects the %s repository name %s", async (provider, repo) => {
    const fetchMock = stub(() => []);
    const res = await call({ action: "list", config: { ...config(provider), repo } });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("limits Gitea history to the chosen folder", async () => {
    const fetchMock = stub(() => []);
    await call({ action: "log", config: { ...config("gitea"), subPath: "apps/demo" } });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("&path=apps%2Fdemo");
  });

  it("deletes files on Gitea", async () => {
    const fetchMock = stub((_url, init) =>
      init?.method === "DELETE" ? { commit: { sha: "abcdef123" } } : { sha: "old" },
    );
    const { body } = await call({
      action: "push",
      config: config("gitea"),
      message: "m",
      updates: [],
      deletes: ["src/old.atl"],
    });
    expect(body).toMatchObject({ ok: true, commitSha: "abcdef1" });
    const deletion = fetchMock.mock.calls.find(([, init]) => init?.method === "DELETE");
    expect(deletion?.[0]).toBe("https://git.example.com/api/v1/repos/team/app/contents/src/old.atl");
    expect(JSON.parse(String(deletion?.[1]?.body))).toMatchObject({ sha: "old", branch: "main" });
  });

  it("does not treat a failed lookup as a new file", async () => {
    const fetchMock = stub(() => new Response("{}", { status: 500 }));
    const res = await call({
      action: "push",
      config: config("gitlab"),
      message: "m",
      updates: [{ path: "a.txt", content: "x" }],
    });
    expect(res.status).toBe(422);
    expect(fetchMock.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
  });

  it("pushes file names with spaces and Vietnamese letters", async () => {
    const path = "ghi chú/Kế hoạch a..b (1).md";
    const fetchMock = stub((_url, init) =>
      init?.method === "POST" ? { commit: { sha: "abcdef123" } } : new Response("{}", { status: 404 }),
    );
    const { body } = await call({
      action: "push",
      config: config("gitea"),
      message: "m",
      updates: [{ path, content: "x" }],
    });
    expect(body).toMatchObject({ ok: true });
    const creation = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(creation?.[0]).toBe(
      `https://git.example.com/api/v1/repos/team/app/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    );
  });

  it.each(["/a.txt", "a/../b.txt", "./a.txt", "a//b.txt", "a\\b.txt", "a\nb.txt", ".git/config", "a\ud800.txt"])(
    "rejects the unsafe path %j and names it",
    async (path) => {
      const fetchMock = stub(() => ({}));
      const { status, body } = await call({
        action: "push",
        config: config("github"),
        message: "m",
        updates: [{ path, content: "x" }],
      });
      expect(status).toBe(400);
      expect(String(body.error)).toContain(JSON.stringify(path));
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(["github", "gitlab", "gitea"])("refuses to push over a newer commit on %s", async (provider) => {
    const fetchMock = stub((url, init) => {
      if (init?.method) return { id: "n", short_id: "n", commit: { sha: "n" } };
      if (url.pathname.includes("/git/ref/")) return { object: { sha: "newer" } };
      if (url.pathname.endsWith("/branches/main")) return { commit: { id: "newer" } };
      if (url.pathname.includes("/git/commits/")) return { tree: { sha: "t" } };
      return undefined;
    });
    const push = { action: "push", config: config(provider), message: "m", updates: [{ path: "a.txt", content: "x" }] };
    const res = await call({ ...push, expectedHeadSha: "seen" });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("Kiểm tra lại");
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method)).toBe(true);
    if (provider !== "github") {
      expect((await call({ ...push, expectedHeadSha: "newer" })).body.ok).toBe(true);
    }
  });

  it.each(["gitlab", "gitea"])("returns the branch head with a pull from %s", async (provider) => {
    stub((url) =>
      url.pathname.endsWith("/branches/main") ? { commit: { id: "abc" } } : provider === "gitlab" ? [] : { tree: [] },
    );
    expect((await call({ action: "pull", config: config(provider) })).body).toMatchObject({ ok: true, headSha: "abc" });
  });

  it("keeps the executable mode of a script on GitHub", async () => {
    const fetchMock = stub((url, init) => {
      if (url.pathname.includes("/git/ref/")) return { object: { sha: "head" } };
      if (init?.method) return { sha: "abcdef123" };
      if (url.pathname.includes("/git/commits/")) return { tree: { sha: "tree" } };
      return { tree: [{ path: "run.sh", mode: "100755", type: "blob", sha: "s" }] };
    });
    await call({
      action: "push",
      config: config("github"),
      message: "m",
      updates: [
        { path: "run.sh", content: "x" },
        { path: "new.txt", content: "y" },
      ],
    });
    const tree = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith("/git/trees") && init?.method === "POST");
    expect(JSON.parse(String(tree?.[1]?.body)).tree.map((item: { mode: string }) => item.mode)).toEqual([
      "100755",
      "100644",
    ]);
  });
});
