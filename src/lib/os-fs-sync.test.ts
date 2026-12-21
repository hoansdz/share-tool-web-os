import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SCOPE } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth-store";

const remoteFiles = new Map<string, { text: string; updatedAt: number }>();
const queuedUploads: Array<{ userId: string; path: string; text: string }> = [];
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
  queueUserFileDelete: vi.fn(),
  queueUserFileMove: vi.fn(),
  flushUserSyncQueue: (...args: Parameters<typeof flushMock>) => flushMock(...args),
}));

import { OsFileSystem } from "@/lib/os-fs";

describe("OsFileSystem syncAndMergeLocalWithSupabase", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    remoteFiles.clear();
    queuedUploads.length = 0;
    flushMock.mockClear();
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
});
