import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildReleasePath,
  getStoreBackend,
  getStoreBucketName,
  readReleaseBundle,
  readStoreIndex,
  releaseExists,
  StoreReleaseConflictError,
  StoreReleaseInvalidPathError,
  type StoreIndex,
  type StoreStorageBucketAdapter,
  writeReleaseBundle,
  writeStoreIndex,
} from "./store-release-storage";

function makeSampleIndex(): StoreIndex {
  return {
    apps: {
      "demo-app": {
        id: "demo-app",
        name: "Demo App",
        latestVersion: "1.0.0",
        sha256: "a".repeat(64),
        publishedAt: "2026-12-30T00:00:00.000Z",
        fileName: "demo-app.webos-project.json",
        rawBytes: 120,
        compactBytes: 90,
        savedBytes: 30,
        excludedPaths: ["tests/smoke.json"],
        testsPassed: 1,
        versions: ["1.0.0"],
      },
    },
  };
}

function createMemoryBucket(): {
  bucket: StoreStorageBucketAdapter;
  objects: Map<string, string>;
  uploadCalls: Array<{ path: string; upsert?: boolean; contentType?: string }>;
} {
  const objects = new Map<string, string>();
  const uploadCalls: Array<{ path: string; upsert?: boolean; contentType?: string }> = [];

  const bucket: StoreStorageBucketAdapter = {
    async download(path) {
      const value = objects.get(path);
      if (value === undefined) {
        return { data: null, error: { statusCode: "404", message: "Object not found" } };
      }
      return {
        data: { text: async () => value },
        error: null,
      };
    },
    async upload(path, body, options) {
      uploadCalls.push({ path, upsert: options?.upsert, contentType: options?.contentType });
      if (!options?.upsert && objects.has(path)) {
        return { data: null, error: { statusCode: "409", message: "The resource already exists" } };
      }
      const text = typeof body === "string" ? body : Buffer.from(body).toString("utf8");
      objects.set(path, text);
      return { data: { path }, error: null };
    },
    async list(folder = "", options) {
      const prefix = folder ? `${folder}/` : "";
      const names = new Set<string>();
      for (const key of objects.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const name = rest.split("/")[0];
        if (!name) continue;
        if (options?.search && !name.includes(options.search)) continue;
        names.add(name);
      }
      return { data: Array.from(names, (name) => ({ name })), error: null };
    },
  };

  return { bucket, objects, uploadCalls };
}

describe("store-release-storage backend detection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns local when supabase env vars are missing or partial", () => {
    vi.stubEnv("WEBOS_STORE_BACKEND", "");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(getStoreBackend()).toBe("local");

    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    expect(getStoreBackend()).toBe("local");

    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");
    expect(getStoreBackend()).toBe("local");
  });

  it("returns supabase when URL and service role key are present", () => {
    vi.stubEnv("WEBOS_STORE_BACKEND", "");
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");
    expect(getStoreBackend()).toBe("supabase");

    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://public.supabase.co");
    expect(getStoreBackend()).toBe("supabase");
  });

  it("forces local when WEBOS_STORE_BACKEND=local even with supabase creds", () => {
    vi.stubEnv("WEBOS_STORE_BACKEND", "local");
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-secret");
    expect(getStoreBackend()).toBe("local");
  });

  it("resolves default and overridden bucket name", () => {
    vi.stubEnv("WEBOS_STORE_BUCKET", "");
    expect(getStoreBucketName()).toBe("webos-store-releases");
    vi.stubEnv("WEBOS_STORE_BUCKET", "custom-bucket");
    expect(getStoreBucketName()).toBe("custom-bucket");
  });
});

describe("store-release-storage local backend", () => {
  let tempDir = "";
  let outsideDir = "";

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "webos-storage-local-"));
    outsideDir = mkdtempSync(join(tmpdir(), "webos-storage-outside-"));
    vi.stubEnv("WEBOS_STORE_BACKEND", "local");
    vi.stubEnv("WEBOS_STORE_DIR", tempDir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(tempDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it("handles missing or malformed index.json and round-trips writes", async () => {
    expect(await readStoreIndex()).toEqual({ apps: {} });

    writeFileSync(join(tempDir, "index.json"), "{not-json", "utf8");
    expect(await readStoreIndex()).toEqual({ apps: {} });

    const index = makeSampleIndex();
    await writeStoreIndex(index);
    expect(await readStoreIndex()).toEqual(index);
  });

  it("writes, checks existence, reads, and blocks overwriting immutable releases", async () => {
    expect(await releaseExists("demo-app", "1.0.0", "demo-app.webos-project.json")).toBe(false);
    expect(await readReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json")).toBeNull();

    const payload = JSON.stringify({ format: "webos-project", version: 1, files: {} });
    const saved = await writeReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", payload);
    expect(saved).toEqual({
      backend: "local",
      releasePath: "releases/demo-app/1.0.0/demo-app.webos-project.json",
    });

    expect(await releaseExists("demo-app", "1.0.0", "demo-app.webos-project.json")).toBe(true);
    expect(await readReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json")).toBe(payload);

    await expect(
      writeReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", "{}"),
    ).rejects.toBeInstanceOf(StoreReleaseConflictError);
    expect(await readReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json")).toBe(payload);
  });

  it("rejects invalid path segments and traversal attempts", async () => {
    expect(() => buildReleasePath("../secret", "1.0.0", "app.json")).toThrow(StoreReleaseInvalidPathError);
    expect(() => buildReleasePath("demo-app", "..", "app.json")).toThrow(StoreReleaseInvalidPathError);
    expect(() => buildReleasePath("demo-app", ".", "app.json")).toThrow(StoreReleaseInvalidPathError);
    expect(() => buildReleasePath("demo-app", "1.0.0", "../evil.json")).toThrow(StoreReleaseInvalidPathError);
    expect(() => buildReleasePath("demo-app", "1.0.0/sub", "app.json")).toThrow(StoreReleaseInvalidPathError);

    await expect(readReleaseBundle("demo-app", "../1.0.0", "app.json")).rejects.toBeInstanceOf(
      StoreReleaseInvalidPathError,
    );
    await expect(writeReleaseBundle("demo-app", "1.0.0", "sub/app.json", "{}")).rejects.toBeInstanceOf(
      StoreReleaseInvalidPathError,
    );
  });

  it("blocks reading a symlink pointing outside store root", async () => {
    const outsideFile = join(outsideDir, "secret.json");
    writeFileSync(outsideFile, '{"secret":true}', "utf8");
    const targetDir = join(tempDir, "releases", "demo-app", "1.0.0");
    mkdirSync(targetDir, { recursive: true });
    const linkPath = join(targetDir, "demo-app.webos-project.json");

    let linked = false;
    try {
      symlinkSync(outsideFile, linkPath);
      linked = true;
    } catch {
      // Symlink creation may require elevated privileges on some Windows setups.
    }
    if (!linked) return;

    await expect(
      readReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json"),
    ).rejects.toBeInstanceOf(StoreReleaseInvalidPathError);
  });
});

describe("store-release-storage supabase backend", () => {
  it("reads empty index on 404 and uploads index with upsert: true", async () => {
    const { bucket, uploadCalls } = createMemoryBucket();
    expect(await readStoreIndex({ backend: "supabase", supabaseBucket: bucket })).toEqual({ apps: {} });

    const index = makeSampleIndex();
    await writeStoreIndex(index, { backend: "supabase", supabaseBucket: bucket });
    expect(uploadCalls).toEqual([
      { path: "index.json", upsert: true, contentType: "application/json; charset=utf-8" },
    ]);
    expect(await readStoreIndex({ backend: "supabase", supabaseBucket: bucket })).toEqual(index);
  });

  it("throws on non-404 index download errors", async () => {
    const failingBucket: StoreStorageBucketAdapter = {
      async download() {
        return { data: null, error: { statusCode: "500", message: "Internal storage error" } };
      },
      async upload() {
        return { data: null, error: null };
      },
    };
    await expect(readStoreIndex({ backend: "supabase", supabaseBucket: failingBucket })).rejects.toThrow(
      "Internal storage error",
    );
  });

  it("uploads immutable bundles with upsert: false and maps 409 conflicts", async () => {
    const { bucket, uploadCalls } = createMemoryBucket();
    const opts = { backend: "supabase" as const, supabaseBucket: bucket };
    const payload = '{"ok":true}';

    expect(await releaseExists("demo-app", "1.0.0", "demo-app.webos-project.json", opts)).toBe(false);
    expect(await readReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", opts)).toBeNull();

    const saved = await writeReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", payload, opts);
    expect(saved).toEqual({
      backend: "supabase",
      releasePath: "releases/demo-app/1.0.0/demo-app.webos-project.json",
    });
    expect(uploadCalls[0]).toEqual({
      path: "releases/demo-app/1.0.0/demo-app.webos-project.json",
      upsert: false,
      contentType: "application/json; charset=utf-8",
    });

    expect(await releaseExists("demo-app", "1.0.0", "demo-app.webos-project.json", opts)).toBe(true);
    expect(await readReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", opts)).toBe(payload);

    await expect(
      writeReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", '{"overwrite":true}', opts),
    ).rejects.toBeInstanceOf(StoreReleaseConflictError);
    expect(await readReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", opts)).toBe(payload);
  });

  it("falls back to download when list() is unavailable on supabase bucket", async () => {
    const { bucket } = createMemoryBucket();
    const noListBucket: StoreStorageBucketAdapter = {
      download: bucket.download,
      upload: bucket.upload,
    };
    const opts = { backend: "supabase" as const, supabaseBucket: noListBucket };
    expect(await releaseExists("demo-app", "1.0.0", "demo-app.webos-project.json", opts)).toBe(false);
    await writeReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", "{}", opts);
    expect(await releaseExists("demo-app", "1.0.0", "demo-app.webos-project.json", opts)).toBe(true);
  });

  it("propagates non-conflict upload errors and validates paths", async () => {
    const failingBucket: StoreStorageBucketAdapter = {
      async download() {
        return { data: null, error: { statusCode: "404", message: "Object not found" } };
      },
      async upload() {
        return { data: null, error: { statusCode: "503", message: "Service unavailable" } };
      },
    };
    const opts = { backend: "supabase" as const, supabaseBucket: failingBucket };
    await expect(
      writeReleaseBundle("demo-app", "1.0.0", "demo-app.webos-project.json", "{}", opts),
    ).rejects.toThrow("Service unavailable");
    await expect(
      writeReleaseBundle("../evil", "1.0.0", "demo-app.webos-project.json", "{}", opts),
    ).rejects.toBeInstanceOf(StoreReleaseInvalidPathError);
  });
});
