import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET, type StoreIndexEntry } from "./route";

let tempDir = "";
let previousStoreDir: string | undefined;

function writeJson(filePath: string, data: unknown): void {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function makeEntry(overrides: Partial<StoreIndexEntry> & { id: string; name: string }): StoreIndexEntry {
  return {
    latestVersion: "1.0.0",
    sha256: "abc123",
    publishedAt: "2026-12-30T00:00:00.000Z",
    fileName: `${overrides.id}.webos-project.json`,
    rawBytes: 120,
    compactBytes: 90,
    savedBytes: 30,
    excludedPaths: [],
    testsPassed: 1,
    versions: ["1.0.0"],
    ...overrides,
  };
}

function makeBundle(id: string, version: string) {
  return {
    format: "webos-project",
    formatVersion: 1,
    exportedAt: "2026-12-30T00:00:00.000Z",
    manifest: {
      id,
      name: `App ${id}`,
      version,
      engine: "autolang",
      entry: "main.atl",
      author: { id: "a41439fe-3096-402b-873b-6c577daf454c", name: "WebOS Admin" },
    },
    files: {
      "main.atl": `// ${id}@${version}`,
    },
  };
}

beforeEach(() => {
  previousStoreDir = process.env.WEBOS_STORE_DIR;
  tempDir = mkdtempSync(join(tmpdir(), "webos-store-releases-"));
  process.env.WEBOS_STORE_DIR = tempDir;
});

afterEach(() => {
  if (previousStoreDir === undefined) {
    delete process.env.WEBOS_STORE_DIR;
  } else {
    process.env.WEBOS_STORE_DIR = previousStoreDir;
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = "";
  }
});

describe("GET /api/apps/store-releases", () => {
  it("returns empty apps list when index does not exist", async () => {
    const res = await GET(new Request("http://localhost/api/apps/store-releases"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ apps: [] });
  });

  it("lists published apps sorted by id", async () => {
    const zeta = makeEntry({ id: "zeta-app", name: "Zeta", latestVersion: "1.2.0", versions: ["1.0.0", "1.2.0"] });
    const alpha = makeEntry({ id: "alpha-app", name: "Alpha", latestVersion: "2.0.0", versions: ["2.0.0"] });
    writeJson(join(tempDir, "index.json"), { apps: { "zeta-app": zeta, "alpha-app": alpha } });

    const res = await GET(new Request("http://localhost/api/apps/store-releases"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ apps: [alpha, zeta] });
  });

  it("returns raw bundle for latest version by default", async () => {
    const entry = makeEntry({
      id: "demo-app",
      name: "Demo App",
      latestVersion: "1.1.0",
      versions: ["1.0.0", "1.1.0"],
    });
    writeJson(join(tempDir, "index.json"), { apps: { "demo-app": entry } });
    const latestBundle = makeBundle("demo-app", "1.1.0");
    writeJson(join(tempDir, "releases", "demo-app", "1.0.0", "demo-app.webos-project.json"), makeBundle("demo-app", "1.0.0"));
    writeJson(join(tempDir, "releases", "demo-app", "1.1.0", "demo-app.webos-project.json"), latestBundle);

    const res = await GET(new Request("http://localhost/api/apps/store-releases?id=demo-app"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual(latestBundle);
  });

  it("returns raw bundle for a specific requested version", async () => {
    const entry = makeEntry({
      id: "demo-app",
      name: "Demo App",
      latestVersion: "1.1.0",
      versions: ["1.0.0", "1.1.0"],
    });
    writeJson(join(tempDir, "index.json"), { apps: { "demo-app": entry } });
    const olderBundle = makeBundle("demo-app", "1.0.0");
    writeJson(join(tempDir, "releases", "demo-app", "1.0.0", "demo-app.webos-project.json"), olderBundle);
    writeJson(join(tempDir, "releases", "demo-app", "1.1.0", "demo-app.webos-project.json"), makeBundle("demo-app", "1.1.0"));

    const res = await GET(new Request("http://localhost/api/apps/store-releases?id=demo-app&version=1.0.0"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual(olderBundle);
  });

  it("rejects invalid app ids and path traversal with 400", async () => {
    for (const badId of ["", "../secret", "..", "BadCase", "a", "foo/bar", "foo\\bar", "foo.bar"]) {
      const res = await GET(
        new Request(`http://localhost/api/apps/store-releases?id=${encodeURIComponent(badId)}`),
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("rejects invalid versions and path traversal with 400", async () => {
    const entry = makeEntry({ id: "demo-app", name: "Demo App" });
    writeJson(join(tempDir, "index.json"), { apps: { "demo-app": entry } });

    for (const badVersion of ["", "..", ".", "../1.0.0", "1.0.0/extra", "1.0\\0"]) {
      const res = await GET(
        new Request(
          `http://localhost/api/apps/store-releases?id=demo-app&version=${encodeURIComponent(badVersion)}`,
        ),
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  it("returns 404 when app id is missing from index", async () => {
    writeJson(join(tempDir, "index.json"), { apps: {} });
    const res = await GET(new Request("http://localhost/api/apps/store-releases?id=missing-app"));
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 404 when release bundle file does not exist", async () => {
    const entry = makeEntry({ id: "demo-app", name: "Demo App", latestVersion: "1.0.0" });
    writeJson(join(tempDir, "index.json"), { apps: { "demo-app": entry } });

    const res = await GET(new Request("http://localhost/api/apps/store-releases?id=demo-app&version=9.9.9"));
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});
