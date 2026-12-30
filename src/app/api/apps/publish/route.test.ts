import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const VALID_APP_ATL = `
class CounterPublishApp extends Application {
    var count: Int = 0

    constructor() {
        super()
        val saved = OsState.get("count")
        if (saved != "") {
            this.count = saved.toInt()
        }
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("Publish Demo"),
            Stat(label = "Dem", value = this.count.toString(), tone = Tone.INFO),
            Button(label = "Tang", tone = ButtonTone.PRIMARY, onClick = {
                this.count = this.count + 1
                OsState.set("count", this.count.toString())
            })
        ])
    }
}
`;

function makeManifest(overrides: Record<string, unknown> = {}) {
  return {
    id: "publish-demo",
    name: "Publish Demo",
    version: "1.0.0",
    author: { name: "WebOS Admin" },
    engine: "autolang",
    entry: "main.atl",
    modules: [],
    tests: ["tests/smoke.json"],
    supportsMobile: true,
    permissions: { ui: true, notifications: false },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
    ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
    ...overrides,
  };
}

function makeRequest(body: unknown, token = "secret-publish-token") {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request("http://localhost:3000/api/apps/publish", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("/api/apps/publish", () => {
  let storeDir = "";
  let rootDir = "";

  beforeEach(() => {
    storeDir = mkdtempSync(join(tmpdir(), "webos-store-"));
    rootDir = mkdtempSync(join(tmpdir(), "webos-publish-root-"));
    vi.stubEnv("WEBOS_PUBLISH_TOKEN", "secret-publish-token");
    vi.stubEnv("WEBOS_STORE_DIR", storeDir);
    vi.stubEnv("WEBOS_PUBLISH_ROOT", rootDir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(storeDir, { recursive: true, force: true });
    rmSync(rootDir, { recursive: true, force: true });
  });

  it("returns 401 when unauthorized for GET and POST", async () => {
    const getRes = await GET(new Request("http://localhost:3000/api/apps/publish"));
    expect(getRes.status).toBe(401);

    const postRes = await POST(makeRequest({ files: {} }, ""));
    expect(postRes.status).toBe(401);
  });

  it("returns 422 on path traversal attempts", async () => {
    const res = await POST(makeRequest({ path: "../secret" }));
    expect(res.status).toBe(422);
    const json = (await res.json()) as { ok: boolean; stage: string };
    expect(json.ok).toBe(false);
    expect(json.stage).toBe("manifest");
  });

  it("returns 422 and writes nothing when a declared test file is missing or fails", async () => {
    const missingRes = await POST(
      makeRequest({
        files: {
          "manifest.json": JSON.stringify(makeManifest()),
          "main.atl": VALID_APP_ATL,
        },
      }),
    );
    expect(missingRes.status).toBe(422);
    const missingJson = (await missingRes.json()) as { ok: boolean; stage: string; tests: Array<{ ok: boolean }> };
    expect(missingJson.ok).toBe(false);
    expect(missingJson.stage).toBe("test");
    expect(missingJson.tests[0]?.ok).toBe(false);
    expect(existsSync(join(storeDir, "index.json"))).toBe(false);

    const failRes = await POST(
      makeRequest({
        files: {
          "manifest.json": JSON.stringify(makeManifest()),
          "main.atl": VALID_APP_ATL,
          "tests/smoke.json": JSON.stringify({
            name: "Failing check",
            steps: [
              { action: "click", target: { label: "Tang" } },
              { action: "assert_ui", target: { label: "Dem" }, equals: "999" },
            ],
          }),
        },
      }),
    );
    expect(failRes.status).toBe(422);
    const failJson = (await failRes.json()) as { ok: boolean; stage: string; tests: Array<{ ok: boolean }> };
    expect(failJson.ok).toBe(false);
    expect(failJson.stage).toBe("test");
    expect(failJson.tests[0]?.ok).toBe(false);
    expect(existsSync(join(storeDir, "index.json"))).toBe(false);
  }, 60_000);

  it("publishes cleanly, excludes schedule/tests, strips comments, lists via GET, and rejects duplicate version with 409", async () => {
    const appDir = join(rootDir, "publish-demo");
    mkdirSync(join(appDir, "schedule"), { recursive: true });
    mkdirSync(join(appDir, "tests"), { recursive: true });
    writeFileSync(join(appDir, "manifest.json"), JSON.stringify(makeManifest(), null, 2));
    writeFileSync(join(appDir, "main.atl"), `// header comment\n${VALID_APP_ATL}`);
    writeFileSync(join(appDir, "schedule/job.atl"), "// backend only\nsetOutput(ok = true)\n");
    writeFileSync(
      join(appDir, "tests/smoke.json"),
      JSON.stringify({
        name: "Counter increments",
        steps: [
          { action: "click", target: { label: "Tang" } },
          { action: "assert_ui", target: { label: "Dem" }, equals: "1" },
        ],
      }),
    );

    const publishRes = await POST(makeRequest({ path: "publish-demo" }));
    expect(publishRes.status).toBe(201);
    const published = (await publishRes.json()) as {
      ok: boolean;
      id: string;
      version: string;
      fileName: string;
      sha256: string;
      excludedPaths: string[];
      releasePath: string;
      tests: Array<{ ok: boolean }>;
    };
    expect(published.ok).toBe(true);
    expect(published.id).toBe("publish-demo");
    expect(published.version).toBe("1.0.0");
    expect(published.fileName).toBe("publish-demo.webos-project.json");
    expect(published.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(published.excludedPaths).toEqual(["schedule/job.atl", "tests/smoke.json"]);
    expect(published.tests).toEqual([expect.objectContaining({ ok: true })]);

    const releaseDiskPath = join(storeDir, published.releasePath);
    expect(existsSync(releaseDiskPath)).toBe(true);
    const bundle = JSON.parse(readFileSync(releaseDiskPath, "utf8")) as {
      manifest: Record<string, unknown>;
      files: Record<string, string>;
    };
    expect(bundle.manifest.integrity).toEqual({ sha256: published.sha256 });
    expect(bundle.manifest.tests).toBeUndefined();
    expect(Object.keys(bundle.files)).toEqual(["main.atl"]);
    expect(bundle.files["main.atl"]).not.toContain("// header comment");

    const listRes = await GET(
      new Request("http://localhost:3000/api/apps/publish", {
        headers: { Authorization: "Bearer secret-publish-token" },
      }),
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { ok: boolean; apps: Record<string, { latestVersion: string; versions: string[] }> };
    expect(listJson.ok).toBe(true);
    expect(listJson.apps["publish-demo"]).toMatchObject({
      latestVersion: "1.0.0",
      versions: ["1.0.0"],
    });

    const dupRes = await POST(makeRequest({ path: "publish-demo" }));
    expect(dupRes.status).toBe(409);
    const dupJson = (await dupRes.json()) as { ok: boolean; stage: string };
    expect(dupJson.ok).toBe(false);
    expect(dupJson.stage).toBe("publish");
  }, 60_000);
});
