import { describe, expect, it } from "vitest";
import { POST } from "./route";

describe("/api/git/remote route validation & security", () => {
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
