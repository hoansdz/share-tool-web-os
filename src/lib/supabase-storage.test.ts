import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as syncQueue from "./sync-queue";
import {
  clearSyncQueueForTests,
  computeContentHash,
  enqueueSyncOperation,
  getKnownRemoteHash,
  listSyncOperations,
  markSyncOperationConflict,
  setKnownRemoteHash,
  updateSyncOperation,
} from "./sync-queue";
import {
  flushUserSyncQueue,
  getCloudStorageStatus,
  listSupabaseUserObjects,
  queueUserFileUpload,
  resolveSyncConflict,
  retryUserSyncQueue,
  subscribeCloudStorageStatus,
  toUsersBucketKey,
} from "./supabase-storage";

const files = new Map<string, Blob>();
const localFiles = new Map<string, string>();
const mockWriteText = vi.fn(async (path: string, text: string) => {
  localFiles.set(path, text);
});

const bucket = {
  upload: vi.fn(async (key: string, blob: Blob) => {
    files.set(key, blob);
    return { error: null };
  }),
  download: vi.fn(async (key: string) => ({ data: files.get(key), error: null })),
  list: vi.fn(async (prefix: string, options: { limit: number; offset?: number }) => {
    const names = [...files.keys()]
      .filter((key) => key.startsWith(`${prefix}/`) && !key.slice(prefix.length + 1).includes("/"))
      .map((key) => ({ name: key.slice(prefix.length + 1), id: key, metadata: { size: 1 } }));
    return { data: names.slice(options.offset ?? 0, (options.offset ?? 0) + options.limit), error: null };
  }),
  remove: async (keys: string[]) => {
    for (const key of keys) files.delete(key);
    return { error: null };
  },
};
vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ storage: { from: () => bucket } }),
}));
vi.mock("@/lib/supabase-tables", () => ({ indexClassifiedFileMeta: async () => {} }));
vi.mock("@/lib/os-fs", () => ({
  osFs: {
    getUserScope: () => "solo",
    exists: async (path: string) => localFiles.has(path),
    writeText: (path: string, text: string) => mockWriteText(path, text),
  },
}));

const userId = "solo";
const a = "/home/a.txt";
const b = "/home/b.txt";
const read = (path: string) => files.get(toUsersBucketKey(userId, path))?.text();
const setRemote = (path: string, text: string) =>
  files.set(toUsersBucketKey(userId, path), new Blob([text], { type: "text/plain;charset=utf-8" }));
const save = (path: string, content: string) =>
  enqueueSyncOperation({ userId, operation: "upload", path, content });

it("stores files with Vietnamese names under a key Supabase accepts", async () => {
  const path = "/home/Tài liệu/ghi chú.txt";
  save(path, "nội dung");
  await flushUserSyncQueue(userId);
  expect([...files.keys()]).toEqual(["solo/home/=u=T=C3=A0i li=E1=BB=87u/=u=ghi ch=C3=BA.txt"]);
  expect(await read(path)).toBe("nội dung");
  expect(listSyncOperations(userId)).toEqual([]);
});

it("lists cloud files by their real name", async () => {
  setRemote("/home/ghi chú.txt", "x");
  expect((await listSupabaseUserObjects(userId)).map(({ name, path }) => [name, path])).toEqual([
    ["ghi chú.txt", "/home/ghi chú.txt"],
  ]);
});

beforeEach(() => {
  clearSyncQueueForTests();
  files.clear();
  localFiles.clear();
  bucket.upload.mockClear();
  bucket.download.mockClear();
  mockWriteText.mockClear();
  mockWriteText.mockImplementation(async (path: string, text: string) => {
    localFiles.set(path, text);
  });
  vi.restoreAllMocks();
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

it("resolves a conflict with keep-local using the newest queued upload and unblocks the queue", async () => {
  setRemote(a, "cloud-v2");
  setKnownRemoteHash(userId, a, computeContentHash("cloud-v1"));
  const first = save(a, "local-v1");
  markSyncOperationConflict(userId, first.id, computeContentHash("cloud-v2"));
  // Queue a newer local save behind the conflict
  save(a, "local-v2");
  save(b, "other");

  const result = await resolveSyncConflict(userId, first.id, "keep-local");
  expect(result).toEqual({ ok: true });
  expect(await read(a)).toBe("local-v2");
  expect(getKnownRemoteHash(userId, a)).toBe(computeContentHash("local-v2"));

  // Flush runs asynchronously after resolveSyncConflict releases the lock
  await vi.waitFor(async () => {
    expect(await read(b)).toBe("other");
  });
  expect(listSyncOperations(userId)).toHaveLength(0);
});

it("resolves a conflict with use-cloud by backing up local content first without re-queueing an upload", async () => {
  setRemote(a, "cloud-v2");
  setKnownRemoteHash(userId, a, computeContentHash("cloud-v1"));
  const first = save(a, "local-v1");
  markSyncOperationConflict(userId, first.id, computeContentHash("cloud-v2"));
  save(a, "local-v2");

  // Simulate osFs.writeText calling queueUserFileUpload on write
  mockWriteText.mockImplementation(async (path: string, text: string) => {
    localFiles.set(path, text);
    queueUserFileUpload(userId, path, text);
  });

  const result = await resolveSyncConflict(userId, first.id, "use-cloud");
  expect(result).toEqual({ ok: true });

  const backupEntry = [...localFiles.entries()].find(([path]) => path.startsWith("/home/Documents/a.txt."));
  expect(backupEntry).toBeDefined();
  expect(backupEntry?.[1]).toBe("local-v2");
  expect(localFiles.get(a)).toBe("cloud-v2");
  expect(getKnownRemoteHash(userId, a)).toBe(computeContentHash("cloud-v2"));
  // No upload should remain queued for the conflicted path itself (only the backup file may be queued).
  const remaining = listSyncOperations(userId);
  expect(remaining.filter((op) => op.path === a)).toHaveLength(0);
  expect(remaining.every((op) => op.path === backupEntry?.[0])).toBe(true);
});

it("aborts use-cloud when backup fails without losing conflict or queued uploads", async () => {
  setRemote(a, "cloud-v2");
  const first = save(a, "local-v1");
  markSyncOperationConflict(userId, first.id, computeContentHash("cloud-v2"));
  mockWriteText.mockRejectedValueOnce(new Error("disk full"));

  const result = await resolveSyncConflict(userId, first.id, "use-cloud");
  expect(result.ok).toBe(false);
  expect(result.error).toContain("sao lưu");
  expect(localFiles.get(a)).toBeUndefined();
  expect(listSyncOperations(userId)).toHaveLength(1);
  expect(listSyncOperations(userId)[0].status).toBe("conflict");
});

it("returns ok:false and refreshes recorded hash when remote changed again", async () => {
  setRemote(a, "cloud-v3");
  const op = save(a, "local-v1");
  markSyncOperationConflict(userId, op.id, computeContentHash("cloud-v2"));

  const result = await resolveSyncConflict(userId, op.id, "keep-local");
  expect(result.ok).toBe(false);
  expect(listSyncOperations(userId)[0].remoteHash).toBe(computeContentHash("cloud-v3"));
  expect(await read(a)).toBe("cloud-v3");
});

it("changes nothing when re-downloading remote fails during conflict resolution", async () => {
  setRemote(a, "cloud-v2");
  const op = save(a, "local-v1");
  markSyncOperationConflict(userId, op.id, computeContentHash("cloud-v2"));
  bucket.download.mockResolvedValueOnce({ data: undefined, error: new Error("network") as never });

  const result = await resolveSyncConflict(userId, op.id, "use-cloud");
  expect(result.ok).toBe(false);
  expect(mockWriteText).not.toHaveBeenCalled();
  expect(listSyncOperations(userId)).toHaveLength(1);
  expect(listSyncOperations(userId)[0].status).toBe("conflict");
});

it("refuses auto-resolution when a move or delete is queued after the conflict", async () => {
  setRemote(a, "cloud-v2");
  const op = save(a, "local-v1");
  markSyncOperationConflict(userId, op.id, computeContentHash("cloud-v2"));
  enqueueSyncOperation({ userId, operation: "move", path: a, targetPath: b });

  const result = await resolveSyncConflict(userId, op.id, "keep-local");
  expect(result.ok).toBe(false);
  expect(listSyncOperations(userId)[0].status).toBe("conflict");
});

it("accepts a stale baseline refreshed by another tab when the queued op is newer", async () => {
  setRemote(a, "tab1-v2");
  setKnownRemoteHash(userId, a, computeContentHash("v1"));
  const op = save(a, "tab2-v3");
  const baselineTime = op.updatedAt - 100;
  vi.spyOn(syncQueue, "readPersistedRemoteBaseline").mockResolvedValueOnce({
    hash: computeContentHash("tab1-v2"),
    updatedAt: baselineTime,
  });

  const res = await flushUserSyncQueue(userId);
  expect(res).toEqual({ synced: 1, failed: 0, conflicts: 0 });
  expect(await read(a)).toBe("tab2-v3");
  expect(getKnownRemoteHash(userId, a)).toBe(computeContentHash("tab2-v3"));
});

it("keeps conflict when queued op is older than the persisted baseline from another tab", async () => {
  setRemote(a, "tab1-v2");
  setKnownRemoteHash(userId, a, computeContentHash("v1"));
  const op = save(a, "tab2-old");
  const newerBaselineTime = op.updatedAt + 5_000;
  updateSyncOperation(userId, op.id, { updatedAt: op.updatedAt });
  vi.spyOn(syncQueue, "readPersistedRemoteBaseline").mockResolvedValueOnce({
    hash: computeContentHash("tab1-v2"),
    updatedAt: newerBaselineTime,
  });

  const res = await flushUserSyncQueue(userId);
  expect(res).toEqual({ synced: 0, failed: 0, conflicts: 1 });
  expect(await read(a)).toBe("tab1-v2");
  expect(listSyncOperations(userId)[0].status).toBe("conflict");
});

it("downloads the live object instead of a cached copy", async () => {
  setRemote(a, "v1");
  setKnownRemoteHash(userId, a, computeContentHash("v1"));
  save(a, "v2");
  await flushUserSyncQueue(userId);
  const call = bucket.download.mock.calls[0] as unknown[];
  expect(call[1]).toEqual({ cacheNonce: expect.any(String) });
  expect(call[2]).toEqual({ cache: "no-store" });
});

it("does not report a conflict for a save made while the previous one uploads", async () => {
  setRemote(a, "v0");
  setKnownRemoteHash(userId, a, computeContentHash("v0"));
  save(a, "v1");
  bucket.upload.mockImplementationOnce(async (key, blob) => {
    files.set(key, blob);
    save(a, "v2");
    return { error: null };
  });
  expect(await flushUserSyncQueue(userId)).toEqual({ synced: 2, failed: 0, conflicts: 0 });
  expect(await read(a)).toBe("v2");
});

it("releases a false conflict and uploads only the newest save", async () => {
  setRemote(a, "base");
  setKnownRemoteHash(userId, a, computeContentHash("base"));
  const first = save(a, "local-v1");
  markSyncOperationConflict(userId, first.id, computeContentHash("stale cached copy"));
  save(a, "local-v2");
  expect(await flushUserSyncQueue(userId)).toEqual({ synced: 1, failed: 0, conflicts: 0 });
  expect(await read(a)).toBe("local-v2");
  expect(listSyncOperations(userId)).toHaveLength(0);
});

it("keeps a real conflict for the user to decide", async () => {
  setRemote(a, "other device");
  setKnownRemoteHash(userId, a, computeContentHash("base"));
  const op = save(a, "local");
  markSyncOperationConflict(userId, op.id, computeContentHash("other device"));
  await flushUserSyncQueue(userId);
  expect(await read(a)).toBe("other device");
  expect(listSyncOperations(userId)[0].status).toBe("conflict");
});

const installs = "/home/.webos/installed-apps.json";
const list = (...items: [string, number, boolean?][]) =>
  JSON.stringify(items.map(([appId, installedAt, removed]) => ({ appId, version: "1.0.0", installedAt, removed })));
const times = (text: string | undefined) =>
  Object.fromEntries((JSON.parse(text ?? "[]") as { appId: string; installedAt: number }[]).map((x) => [x.appId, x.installedAt]));

it("joins the install lists of two devices instead of asking the user", async () => {
  setRemote(installs, list(["both", 5], ["cloud-only", 2]));
  setKnownRemoteHash(userId, installs, computeContentHash("base"));
  save(installs, list(["both", 9], ["mine-only", 3]));
  expect(await flushUserSyncQueue(userId)).toEqual({ synced: 1, failed: 0, conflicts: 0 });
  const expected = { both: 9, "cloud-only": 2, "mine-only": 3 };
  expect(times(await read(installs))).toEqual(expected);
  expect(times(localFiles.get(installs))).toEqual(expected);
  expect(getKnownRemoteHash(userId, installs)).toBe(computeContentHash((await read(installs))!));
  expect(listSyncOperations(userId)).toHaveLength(0);
});

it("clears an install list conflict left from an earlier visit", async () => {
  setRemote(installs, list(["app", 7, true]));
  setKnownRemoteHash(userId, installs, computeContentHash("base"));
  const op = save(installs, list(["app", 1]));
  markSyncOperationConflict(userId, op.id, computeContentHash("older cloud copy"));
  save(installs, list(["app", 1], ["new", 8]));
  expect(await flushUserSyncQueue(userId)).toEqual({ synced: 1, failed: 0, conflicts: 0 });
  expect(times(await read(installs))).toEqual({ app: 7, new: 8 });
  expect(listSyncOperations(userId)).toHaveLength(0);
});

it("keeps the install list conflict when the copy on this device is damaged", async () => {
  setRemote(installs, list(["app", 7]));
  setKnownRemoteHash(userId, installs, computeContentHash("base"));
  save(installs, "{broken");
  expect(await flushUserSyncQueue(userId)).toMatchObject({ synced: 0, conflicts: 1 });
  expect(times(await read(installs))).toEqual({ app: 7 });
});

it("lists every file of a folder larger than one page", async () => {
  for (let i = 0; i < 450; i += 1) setRemote(`/home/n${i}.txt`, "x");
  const listed = await listSupabaseUserObjects(userId);
  expect(listed).toHaveLength(450);
  expect(new Set(listed.map((item) => item.path)).size).toBe(450);
});

it("does not overwrite the cloud copy when the conflict check cannot read it", async () => {
  setRemote(a, "edited elsewhere");
  setKnownRemoteHash(userId, a, computeContentHash("v1"));
  save(a, "mine");
  bucket.download.mockResolvedValueOnce({ data: undefined, error: new Error("Failed to fetch") } as never);
  expect(await flushUserSyncQueue(userId)).toMatchObject({ synced: 0, failed: 1 });
  expect(await read(a)).toBe("edited elsewhere");
  await retryUserSyncQueue(userId);
  expect(listSyncOperations(userId)[0]?.status).toBe("conflict");
  expect(await read(a)).toBe("edited elsewhere");
});

it("uploads again when the cloud copy was deleted", async () => {
  setKnownRemoteHash(userId, a, computeContentHash("v1"));
  save(a, "mine");
  const missing = Object.assign(new Error("Object not found"), { status: 400, statusCode: "404", code: "NoSuchKey" });
  bucket.download.mockResolvedValueOnce({ data: undefined, error: missing } as never);
  expect(await flushUserSyncQueue(userId)).toMatchObject({ synced: 1, failed: 0 });
  expect(await read(a)).toBe("mine");
});

const slowUpload = (onStart: (key: string, active: number) => void = () => {}) => {
  let active = 0;
  bucket.upload.mockImplementation(async (key: string, blob: Blob) => {
    active += 1;
    onStart(key, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    if (key.includes("bad")) return { error: new Error("rejected") } as never;
    files.set(key, blob);
    return { error: null };
  });
};

describe("uploading several files at once", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    bucket.upload.mockImplementation(async (key: string, blob: Blob) => {
      files.set(key, blob);
      return { error: null };
    });
  });

  it("sends at most six files at a time and says synced only at the end", async () => {
    let peak = 0;
    slowUpload((_, active) => (peak = Math.max(peak, active)));
    for (let i = 0; i < 20; i += 1) save(`/home/f${i}.txt`, `v${i}`);
    const tooEarly: number[] = [];
    const stop = subscribeCloudStorageStatus(() => {
      const left = listSyncOperations(userId).length;
      if (left > 0 && getCloudStorageStatus(userId).state === "synced") tooEarly.push(left);
    });
    expect(await flushUserSyncQueue(userId)).toEqual({ synced: 20, failed: 0, conflicts: 0 });
    stop();
    expect(peak).toBe(6);
    expect(tooEarly).toEqual([]);
    expect(getCloudStorageStatus(userId).state).toBe("synced");
    for (let i = 0; i < 20; i += 1) expect(await read(`/home/f${i}.txt`)).toBe(`v${i}`);
  });

  it("finishes the other files when one is rejected", async () => {
    slowUpload();
    for (const name of ["1", "bad", "2", "3"]) save(`/home/${name}.txt`, name);
    expect(await flushUserSyncQueue(userId)).toEqual({ synced: 3, failed: 1, conflicts: 0 });
    const left = listSyncOperations(userId);
    expect(left.map((op) => [op.path, op.status])).toEqual([["/home/bad.txt", "failed"]]);
  });

  it("keeps files not sent yet waiting when the network drops midway", async () => {
    let started = 0;
    slowUpload(() => {
      started += 1;
      if (started === 6) vi.stubGlobal("navigator", { onLine: false });
    });
    for (let i = 0; i < 15; i += 1) save(`/home/f${i}.txt`, `v${i}`);
    expect(await flushUserSyncQueue(userId)).toEqual({ synced: 6, failed: 0, conflicts: 0 });
    expect(listSyncOperations(userId).map((op) => op.status)).toEqual(Array(9).fill("pending"));
    vi.unstubAllGlobals();
    expect(await flushUserSyncQueue(userId)).toMatchObject({ synced: 9, failed: 0 });
    expect(await read("/home/f14.txt")).toBe("v14");
  });

  it("ends with the newest text when a file is saved again while it uploads", async () => {
    let saved = false;
    slowUpload((key) => {
      if (saved || !key.endsWith("/a.txt")) return;
      saved = true;
      save(a, "second");
    });
    save(a, "first");
    save(b, "other");
    expect(await flushUserSyncQueue(userId)).toEqual({ synced: 3, failed: 0, conflicts: 0 });
    expect(await read(a)).toBe("second");
    expect(await read(b)).toBe("other");
  });

  it("deletes a folder only after the uploads queued before it", async () => {
    slowUpload();
    for (let i = 0; i < 4; i += 1) save(`/home/dir/f${i}.txt`, "x");
    enqueueSyncOperation({ userId, operation: "delete", path: "/home/dir" });
    save("/home/dir/new.txt", "after");
    expect(await flushUserSyncQueue(userId)).toMatchObject({ failed: 0, conflicts: 0 });
    expect([...files.keys()]).toEqual(["solo/home/dir/new.txt"]);
  });
});
