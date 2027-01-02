import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SCOPE } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth-store";

const remoteFiles = new Map<string, { text: string; updatedAt: number }>();
const queuedUploads: Array<{ userId: string; path: string; text: string }> = [];
const queuedDeletes: string[] = [];
const flushMock = vi.fn(async () => ({ synced: 0, failed: 0, conflicts: 0 }));

vi.mock("@/lib/supabase-storage", () => ({
  listSupabaseUserObjects: vi.fn(async () =>
    [...remoteFiles.entries()].map(([path, entry]) => ({
      name: path.split("/").pop() ?? path,
      path,
      size: entry.text.length,
      updatedAt: entry.updatedAt,
    })),
  ),
  downloadFileFromSupabaseUsers: vi.fn(async (_userId: string, path: string) => remoteFiles.get(path)?.text ?? null),
  queueUserFileUpload: vi.fn((userId: string, path: string, text: string) => {
    queuedUploads.push({ userId, path, text });
  }),
  queueUserFileDelete: vi.fn((_userId: string, path: string) => {
    queuedDeletes.push(path);
  }),
  queueUserFileMove: vi.fn(),
  flushUserSyncQueue: (...args: Parameters<typeof flushMock>) => flushMock(...args),
}));

import { OsFileSystem } from "@/lib/os-fs";
import { downloadFileFromSupabaseUsers } from "@/lib/supabase-storage";
import { clearSyncQueueForTests, computeContentHash, enqueueSyncOperation, setKnownRemoteHash } from "@/lib/sync-queue";

describe("OsFileSystem syncAndMergeLocalWithSupabase", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    remoteFiles.clear();
    queuedUploads.length = 0;
    queuedDeletes.length = 0;
    flushMock.mockClear();
    vi.mocked(downloadFileFromSupabaseUsers).mockClear();
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });
    useAuthStore.getState().setSupabaseUser(null);
    useAuthStore.getState().setCloudSyncEnabled(true);
  });

  it("pulls remote files and merges missing local files without overwriting cloud files", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });

    await fs.setUserScope(LOCAL_SCOPE);
    await fs.writeText("/home/Documents/local-only.txt", "from-local");
    await fs.writeText("/home/Documents/shared.txt", "stale-local");

    remoteFiles.set("/home/Documents/remote-only.txt", { text: "from-cloud", updatedAt: 2000 });
    remoteFiles.set("/home/Documents/shared.txt", { text: "fresh-cloud", updatedAt: 2000 });

    useAuthStore.getState().setSupabaseUser({ id: "user-1", role: "editor" });
    await fs.setUserScope("user-1");

    const result = await fs.syncAndMergeLocalWithSupabase();
    expect(result).toEqual({ pulled: 2, merged: 1 });

    expect(await fs.readText("/home/Documents/remote-only.txt")).toBe("from-cloud");
    expect(await fs.readText("/home/Documents/shared.txt")).toBe("fresh-cloud");
    expect(await fs.readText("/home/Documents/local-only.txt")).toBe("from-local");

    expect(queuedUploads).toEqual([
      { userId: "user-1", path: "/home/Documents/local-only.txt", text: "from-local" },
    ]);
    expect(flushMock).toHaveBeenCalledWith("user-1");
  });

  it("removes the old cloud copies when a folder is renamed", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: "user-1", role: "editor" });
    await fs.setUserScope("user-1");
    await fs.writeText("/home/Projects/old/a.txt", "a");
    await fs.writeText("/home/Projects/old/sub/b.txt", "b");
    queuedUploads.length = 0;
    queuedDeletes.length = 0;

    await fs.move("/home/Projects/old", "/home/Projects/new");

    expect(queuedUploads.map((item) => item.path).sort()).toEqual([
      "/home/Projects/new/a.txt",
      "/home/Projects/new/sub/b.txt",
    ]);
    expect(queuedDeletes.sort()).toEqual(["/home/Projects/old/a.txt", "/home/Projects/old/sub/b.txt"]);
  });

  it("skips re-merging the same local file version after it was already merged", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });

    await fs.setUserScope(LOCAL_SCOPE);
    await fs.writeText("/home/Documents/once.txt", "v1");

    useAuthStore.getState().setSupabaseUser({ id: "user-2", role: "editor" });
    await fs.setUserScope("user-2");

    expect(await fs.syncAndMergeLocalWithSupabase()).toEqual({ pulled: 0, merged: 1 });
    queuedUploads.length = 0;
    flushMock.mockClear();

    // User deletes the file in their account; the already-merged local copy must not resurrect it.
    await fs.remove("/home/Documents/once.txt");
    expect(await fs.syncAndMergeLocalWithSupabase()).toEqual({ pulled: 0, merged: 0 });
    expect(await fs.exists("/home/Documents/once.txt")).toBe(false);
    expect(queuedUploads).toHaveLength(0);
    expect(flushMock).not.toHaveBeenCalled();
  });

  it("never pulls over unsynced edits or brings back an unsynced delete", async () => {
    const userId = "user-4";
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: userId, role: "editor" });
    await fs.setUserScope(userId);
    await fs.writeText("/home/Documents/draft.txt", "unsynced edit");
    enqueueSyncOperation({ userId, path: "/home/Documents/draft.txt", operation: "upload", content: "unsynced edit" });
    enqueueSyncOperation({ userId, path: "/home/Documents/old", operation: "delete" });

    const newer = Date.now() + 60_000;
    remoteFiles.set("/home/Documents/draft.txt", { text: "cloud", updatedAt: newer });
    remoteFiles.set("/home/Documents/old/a.txt", { text: "deleted here", updatedAt: newer });
    remoteFiles.set("/home/Documents/older.txt", { text: "unrelated", updatedAt: newer });

    try {
      expect(await fs.syncAndMergeLocalWithSupabase()).toEqual({ pulled: 1, merged: 0 });
      expect(await fs.readText("/home/Documents/draft.txt")).toBe("unsynced edit");
      expect(await fs.exists("/home/Documents/old/a.txt")).toBe(false);
      expect(await fs.readText("/home/Documents/older.txt")).toBe("unrelated");
      expect(flushMock).toHaveBeenCalledWith(userId);
    } finally {
      clearSyncQueueForTests(userId);
    }
  });

  it("leaves a local file it cannot read alone and still pulls the others", async () => {
    const userId = "user-unreadable";
    const path = "/home/Documents/locked.txt";
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: userId, role: "editor" });
    await fs.setUserScope(userId);
    await fs.writeText(path, "edited while off");
    setKnownRemoteHash(userId, path, computeContentHash("synced"));
    remoteFiles.set(path, { text: "other device", updatedAt: Date.now() + 60_000 });
    remoteFiles.set("/home/Documents/other.txt", { text: "other", updatedAt: Date.now() + 60_000 });
    const backend = (fs as unknown as { backend: { read(path: string): Promise<string> } }).backend;
    const read = backend.read.bind(backend);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    backend.read = async (target) => {
      if (target === path) throw new Error("locked");
      return read(target);
    };
    try {
      expect((await fs.syncAndMergeLocalWithSupabase()).pulled).toBe(1);
      expect(warn).toHaveBeenCalled();
      backend.read = read;
      expect(await fs.readText(path)).toBe("edited while off");
      expect(await fs.readText("/home/Documents/other.txt")).toBe("other");
    } finally {
      warn.mockRestore();
      clearSyncQueueForTests(userId);
    }
  });

  it("never drops an edit made while sync was off", async () => {
    const userId = "user-off";
    const path = "/home/Documents/note.txt";
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: userId, role: "editor" });
    await fs.setUserScope(userId);
    setKnownRemoteHash(userId, path, computeContentHash("synced"));
    useAuthStore.getState().setCloudSyncEnabled(false);
    await fs.writeText(path, "edited while off");
    useAuthStore.getState().setCloudSyncEnabled(true);
    queuedUploads.length = 0;

    try {
      // Another device saved later: keep the local text and let the queue raise the conflict.
      remoteFiles.set(path, { text: "other device", updatedAt: Date.now() + 60_000 });
      expect(await fs.syncAndMergeLocalWithSupabase()).toEqual({ pulled: 0, merged: 0 });
      expect(await fs.readText(path)).toBe("edited while off");
      expect(queuedUploads).toEqual([{ userId, path, text: "edited while off" }]);

      // The cloud is older: the edit is simply uploaded.
      queuedUploads.length = 0;
      remoteFiles.set(path, { text: "synced", updatedAt: 1000 });
      await fs.syncAndMergeLocalWithSupabase();
      expect(queuedUploads).toEqual([{ userId, path, text: "edited while off" }]);

      // No local edit: the newer cloud version is pulled as before.
      queuedUploads.length = 0;
      setKnownRemoteHash(userId, path, computeContentHash("edited while off"));
      remoteFiles.set(path, { text: "newer", updatedAt: Date.now() + 60_000 });
      expect((await fs.syncAndMergeLocalWithSupabase()).pulled).toBe(1);
      expect(await fs.readText(path)).toBe("newer");
      expect(queuedUploads).toEqual([]);
    } finally {
      clearSyncQueueForTests(userId);
    }
  });

  it("does not write one account's files into another after an account switch", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    remoteFiles.set("/home/Documents/secret.txt", { text: "of user-1", updatedAt: 2000 });
    useAuthStore.getState().setSupabaseUser({ id: "user-1", role: "editor" });
    await fs.setUserScope("user-1");

    vi.mocked(downloadFileFromSupabaseUsers).mockImplementationOnce(async () => {
      useAuthStore.getState().setSupabaseUser({ id: "user-2", role: "editor" });
      await fs.setUserScope("user-2");
      return "of user-1";
    });
    expect(await fs.syncWithSupabaseUsers()).toEqual({ pulled: 0 });
    expect(await fs.exists("/home/Documents/secret.txt")).toBe(false);
  });

  it("counts again when a file is saved during the count", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: false });
    await fs.init();
    const before = (await fs.stats()).files;
    fs.notifyExternal();
    const counting = fs.stats();
    await fs.writeText("/home/Documents/late.txt", "x");
    await counting;
    expect((await fs.stats()).files).toBe(before + 1);
  });

  it("counts cloud files that are not downloaded yet, once each", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: "user-stats", role: "editor" });
    await fs.setUserScope("user-stats");
    await fs.writeText("/home/Documents/edited.txt", "12345");
    const before = await fs.stats();

    remoteFiles.set("/home/Documents/edited.txt", { text: "1", updatedAt: 1 });
    remoteFiles.set("/home/Cloud/deep/big.txt", { text: "x".repeat(1000), updatedAt: 1 });
    remoteFiles.set("/home/Cloud/small.txt", { text: "abc", updatedAt: 1 });
    await fs.syncIndexWithSupabaseUsers();
    const listed = { files: before.files + 2, dirs: before.dirs + 2, bytes: before.bytes + 1003 };
    expect(await fs.stats()).toEqual(listed);

    await fs.readText("/home/Cloud/deep/big.txt");
    expect(await fs.stats()).toEqual(listed);

    await fs.remove("/home/Cloud/small.txt");
    expect(await fs.stats()).toEqual({ ...listed, files: listed.files - 1, bytes: listed.bytes - 3 });
  });

  it("shares one count between callers and never answers with a count older than the call", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: false });
    const before = (await fs.stats()).files;
    const list = vi.spyOn((fs as unknown as { backend: { list: (dir: string) => unknown } }).backend, "list");
    fs.notifyExternal();
    await fs.stats();
    const callsPerCount = list.mock.calls.length;

    list.mockClear();
    const answers: Array<Promise<{ files: number }>> = [];
    const stop = fs.subscribe(() => answers.push(fs.stats()));
    for (let i = 0; i < 20; i += 1) await fs.writeText(`/home/Documents/burst-${i}.txt`, "x");
    stop();
    expect((await answers[19]).files).toBe(before + 20);
    expect(list.mock.calls.length).toBeLessThan(callsPerCount * 20);
  });

  it("counts again for a caller who joined a count that failed", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: false });
    const before = (await fs.stats()).files;
    const backend = (fs as unknown as { backend: { list: (dir: string) => Promise<unknown> } }).backend;
    let fail: (cause: Error) => void = () => {};
    vi.spyOn(backend, "list").mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    fs.notifyExternal();
    const first = fs.stats().catch((cause: Error) => cause.message);
    await fs.writeText("/home/Documents/after.txt", "x");
    const second = fs.stats();
    fail(new Error("folder removed"));
    expect(await first).toBe("folder removed");
    expect((await second).files).toBe(before + 1);
  });

  it("does nothing when cloud sync is disabled", async () => {
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });

    await fs.setUserScope(LOCAL_SCOPE);
    await fs.writeText("/home/Documents/local.txt", "keep-local");

    useAuthStore.getState().setSupabaseUser({ id: "user-3", role: "editor" });
    useAuthStore.getState().setCloudSyncEnabled(false);
    await fs.setUserScope("user-3");

    expect(await fs.syncAndMergeLocalWithSupabase()).toEqual({ pulled: 0, merged: 0 });
    expect(await fs.exists("/home/Documents/local.txt")).toBe(false);
    expect(queuedUploads).toHaveLength(0);
  });

  it("populates list, exists, and stat with synthesized folders during lazy sync without downloading files", async () => {
    const userId = "user-lazy-index";
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: userId, role: "editor" });
    await fs.setUserScope(userId);

    const updatedAt = Date.now() + 10_000;
    remoteFiles.set("/home/Projects/nested/deep/note.md", { text: "hello deep", updatedAt });
    remoteFiles.set("/home/Documents/only-cloud.txt", { text: "cloud doc", updatedAt });

    const events: string[] = [];
    const unsubscribe = fs.subscribe((event) => events.push(`${event.source}:${event.path}`));
    try {
      const result = await fs.syncAndMergeLocalWithSupabase({ lazy: true });
      expect(result).toEqual({ pulled: 0, merged: 0 });
      expect(vi.mocked(downloadFileFromSupabaseUsers)).not.toHaveBeenCalled();
      expect(events).toContain("supabase:/home");

      expect(await fs.exists("/home/Projects/nested")).toBe(true);
      expect(await fs.stat("/home/Projects/nested")).toMatchObject({ kind: "dir", size: 0 });
      expect(await fs.exists("/home/Projects/nested/deep/note.md")).toBe(true);
      expect(await fs.stat("/home/Projects/nested/deep/note.md")).toEqual({
        kind: "file",
        size: "hello deep".length,
        modifiedAt: updatedAt,
      });

      const projectsEntries = await fs.list("/home/Projects");
      expect(projectsEntries.find((entry) => entry.name === "nested")?.kind).toBe("dir");

      const docEntries = await fs.list("/home/Documents");
      expect(docEntries.find((entry) => entry.name === "only-cloud.txt")).toMatchObject({
        kind: "file",
        size: "cloud doc".length,
        modifiedAt: updatedAt,
      });
      expect(vi.mocked(downloadFileFromSupabaseUsers)).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      clearSyncQueueForTests(userId);
    }
  });

  it("lists a folder that is still only in the cloud, and still fails for one that is nowhere", async () => {
    const userId = "user-cloud-only-dir";
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: userId, role: "editor" });
    await fs.setUserScope(userId);
    // The browser's storage throws for a missing folder; the memory one answers with nothing.
    const { backend } = fs as unknown as {
      backend: { list(path: string): Promise<unknown[]>; stat(path: string): Promise<unknown> };
    };
    const list = backend.list.bind(backend);
    backend.list = async (path) => {
      if ((await backend.stat(path)) === null) throw new Error(`Không tìm thấy: ${path}`);
      return list(path);
    };
    remoteFiles.set("/home/Apps/game/schedule/save.atl", { text: "x", updatedAt: Date.now() + 10_000 });
    try {
      await fs.syncAndMergeLocalWithSupabase({ lazy: true });
      expect((await fs.list("/home/Apps/game/schedule")).map((entry) => entry.name)).toEqual(["save.atl"]);
      await expect(fs.list("/home/Apps/nowhere")).rejects.toThrow("Không tìm thấy");
    } finally {
      clearSyncQueueForTests(userId);
    }
  });

  it("downloads only the requested remote-only file on demand, caches it, and deduplicates concurrent reads", async () => {
    const userId = "user-lazy-read";
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: userId, role: "editor" });
    await fs.setUserScope(userId);

    const updatedAt = Date.now() + 60_000;
    remoteFiles.set("/home/Documents/target.txt", { text: "on-demand-content", updatedAt });
    remoteFiles.set("/home/Documents/other.txt", { text: "unused-content", updatedAt });

    await fs.syncAndMergeLocalWithSupabase({ lazy: true });
    expect(vi.mocked(downloadFileFromSupabaseUsers)).not.toHaveBeenCalled();

    let release!: (value: string | null) => void;
    vi.mocked(downloadFileFromSupabaseUsers).mockImplementationOnce(
      () => new Promise<string | null>((resolve) => {
        release = resolve;
      }),
    );

    try {
      const read1 = fs.readText("/home/Documents/target.txt");
      const read2 = fs.readText("/home/Documents/target.txt");
      await vi.waitFor(() => {
        expect(vi.mocked(downloadFileFromSupabaseUsers)).toHaveBeenCalledTimes(1);
      });
      release("on-demand-content");

      expect(await Promise.all([read1, read2])).toEqual(["on-demand-content", "on-demand-content"]);
      expect(vi.mocked(downloadFileFromSupabaseUsers)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(downloadFileFromSupabaseUsers)).toHaveBeenCalledWith(userId, "/home/Documents/target.txt");

      // Subsequent read uses the cached local copy even with a future remote timestamp.
      expect(await fs.readText("/home/Documents/target.txt")).toBe("on-demand-content");
      expect(vi.mocked(downloadFileFromSupabaseUsers)).toHaveBeenCalledTimes(1);
    } finally {
      clearSyncQueueForTests(userId);
    }
  });

  it("never overwrites a file with an unsynced local edit when reading after lazy sync", async () => {
    const userId = "user-lazy-unsynced";
    const path = "/home/Documents/draft.txt";
    const fs = new OsFileSystem({ backend: "memory", enforcePermissions: true });
    useAuthStore.getState().setSupabaseUser({ id: userId, role: "editor" });
    await fs.setUserScope(userId);

    await fs.writeText(path, "local-unsynced-edit");
    enqueueSyncOperation({ userId, path, operation: "upload", content: "local-unsynced-edit" });
    remoteFiles.set(path, { text: "older-or-other-cloud", updatedAt: Date.now() + 60_000 });

    try {
      await fs.syncAndMergeLocalWithSupabase({ lazy: true });
      vi.mocked(downloadFileFromSupabaseUsers).mockClear();

      expect(await fs.readText(path)).toBe("local-unsynced-edit");
      expect(vi.mocked(downloadFileFromSupabaseUsers)).not.toHaveBeenCalled();
    } finally {
      clearSyncQueueForTests(userId);
    }
  });
});
