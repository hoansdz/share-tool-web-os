import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}));

vi.mock("@/utils/supabase/server", () => ({
  createClient: createClientMock,
}));

import { GET, POST, type AutolangCompileItemResult } from "./route";

interface CompileAllResponseBody {
  ok: boolean;
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  results: AutolangCompileItemResult[];
  error?: string;
}

describe("/api/autolang/compile-all Route Handler", () => {
  beforeEach(() => {
    createClientMock.mockResolvedValue({
      auth: {
        getUser: vi.fn(async () => ({
          data: { user: { id: "a41439fe-3096-402b-873b-6c577daf454c" } },
          error: null,
        })),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 401 when unauthenticated and no compile token matches", async () => {
    createClientMock.mockResolvedValue({
      auth: {
        getUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      },
    });
    vi.stubEnv("AUTOLANG_COMPILE_TOKEN", "secret-token");

    const getRes = await GET(new Request("http://localhost:3000/api/autolang/compile-all"));
    expect(getRes.status).toBe(401);

    const badBearerRes = await GET(
      new Request("http://localhost:3000/api/autolang/compile-all", {
        headers: { Authorization: "Bearer wrong-token" },
      }),
    );
    expect(badBearerRes.status).toBe(401);

    const okBearerRes = await GET(
      new Request("http://localhost:3000/api/autolang/compile-all?app=notepad-pro", {
        headers: { Authorization: "Bearer secret-token" },
      }),
    );
    expect(okBearerRes.status).toBe(200);
  }, 30_000);

  it("compiles every shipped Studio and public Autolang app via GET Request cleanly", async () => {
    const res = await GET(new Request("http://localhost:3000/api/autolang/compile-all"));
    const body = (await res.json()) as CompileAllResponseBody;

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.failed).toBe(0);
    expect(body.total).toBeGreaterThanOrEqual(14);
    expect(body.passed).toBe(body.total);

    const ids = new Set(body.results.map((item) => item.id));
    for (const expectedId of [
      "note",
      "notepad-pro",
      "calculator",
      "markdown-preview",
      "focus-clock",
      "autolang-project",
      "hello-cli",
      "public/note",
      "public/mock-api-tester",
      "sample/hello.atl",
      "terminal/create-app",
    ]) {
      expect(ids.has(expectedId)).toBe(true);
    }
    expect(body.results.some((item) => item.source === "docs")).toBe(true);

    for (const item of body.results) {
      expect(item.ok).toBe(true);
      expect(item.errorCount).toBe(0);
      expect(item.warningCount).toBe(0);
      expect(item.diagnostics).toEqual([]);
    }
  }, 30_000);

  it("filters compilation to a single Autolang app via ?app=", async () => {
    const res = await GET(new Request("http://localhost:3000/api/autolang/compile-all?app=notepad-pro"));
    const body = (await res.json()) as CompileAllResponseBody;

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.total).toBe(1);
    expect(body.results[0]?.id).toBe("notepad-pro");
    expect(body.results[0]?.ok).toBe(true);
  }, 30_000);

  it("returns 404 when ?app= does not match any Autolang app", async () => {
    const res = await GET(new Request("http://localhost:3000/api/autolang/compile-all?app=khong-ton-tai"));
    const body = (await res.json()) as CompileAllResponseBody;

    expect(res.status).toBe(404);
    expect(body.ok).toBe(false);
    expect(typeof body.error).toBe("string");
  });

  it("returns 422 with diagnostics when POST receives invalid or removed-API Autolang source", async () => {
    const res = await POST(
      new Request("http://localhost:3000/api/autolang/compile-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "broken-app",
          entryFile: "main.atl",
          files: {
            "main.atl": `
class BrokenApp extends Application {
    constructor() { super() }
    @override
    fun onBuild(): Widget {
        os_state_set("k", "v")
        return Column([Button("Test", {}, "ghost")])
    }
}`,
          },
        }),
      }),
    );
    const body = (await res.json()) as CompileAllResponseBody;

    expect(res.status).toBe(422);
    expect(body.ok).toBe(false);
    expect(body.failed).toBe(1);
    expect(body.results[0]?.id).toBe("broken-app");
    expect(body.results[0]?.errorCount).toBeGreaterThan(0);
  }, 30_000);
});
