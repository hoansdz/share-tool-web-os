import { beforeEach, expect, it, vi } from "vitest";
import { clearSyncQueueForTests, enqueueSyncOperation, listSyncOperations } from "./sync-queue";
import { flushUserSyncQueue, retryUserSyncQueue, toUsersBucketKey } from "./supabase-storage";

const files = new Map<string, Blob>();
const bucket = {
  upload: vi.fn(async (key: string, blob: Blob) => {
    files.set(key, blob);
    return { error: null };
  }),
  download: async (key: string) => ({ data: files.get(key), error: null }),
  remove: async ([key]: string[]) => {
    files.delete(key);
    return { error: null };
  },
};
vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ storage: { from: () => bucket } }),
}));
vi.mock("@/lib/supabase-tables", () => ({ indexClassifiedFileMeta: async () => {} }));

const userId = "solo";
const a = "/home/a.txt";
const b = "/home/b.txt";
const read = (path: string) => files.get(toUsersBucketKey(userId, path))?.text();
const save = (path: string, content: string) =>
  enqueueSyncOperation({ userId, operation: "upload", path, content });

beforeEach(() => {
  clearSyncQueueForTests();
  files.clear();
  bucket.upload.mockClear();
});

it("keeps both versions after an offline move and recreation of the original file", async () => {
  save(a, "original");
  enqueueSyncOperation({ userId, operation: "move", path: a, targetPath: b });
  save(a, "new");
  expect(await flushUserSyncQueue(userId)).toEqual({ synced: 3, failed: 0, conflicts: 0 });
  expect(await read(a)).toBe("new");
  expect(await read(b)).toBe("original");
});

it("uploads the newest queued content when another request is in flight", async () => {
  save(a, "first");
  save(b, "old");
  bucket.upload.mockImplementationOnce(async (key, blob) => {
    save(b, "new");
    files.set(key, blob);
    return { error: null };
  });
  await flushUserSyncQueue(userId);
  expect(await read(b)).toBe("new");
  expect(listSyncOperations(userId)).toHaveLength(0);
});

it("retries rejected requests without blocking other files", async () => {
  save(a, "retry");
  save(b, "independent");
  bucket.upload.mockRejectedValueOnce(new Error("offline"));
  expect(await flushUserSyncQueue(userId)).toMatchObject({ synced: 1, failed: 1 });
  expect(await read(b)).toBe("independent");
  await retryUserSyncQueue(userId);
  expect(await read(a)).toBe("retry");
  expect(listSyncOperations(userId)).toHaveLength(0);
});
