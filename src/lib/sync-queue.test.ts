import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  clearSyncQueueForTests,
  computeBackoffMs,
  computeContentHash,
  enqueueSyncOperation,
  getRunnableOperations,
  getSyncQueueSnapshot,
  listSyncOperations,
  markSyncOperationConflict,
  markSyncOperationFailed,
  resetFailedOperationsForRetry,
  updateSyncOperation,
} from "./sync-queue";

describe("Persistent Cloud Sync Queue", () => {
  beforeEach(() => {
    clearSyncQueueForTests();
  });

  it.each(["upload", "delete"] as const)("preserves the original file across a move followed by %s", (operation) => {
    const file = { userId: "u1", path: "/home/a.txt" };
    enqueueSyncOperation({ ...file, operation: "upload", content: "v1" });
    enqueueSyncOperation({ ...file, operation: "move", targetPath: "/home/b.txt" });
    enqueueSyncOperation({ ...file, operation, content: operation === "upload" ? "v2" : undefined });
    const ops = listSyncOperations("u1");
    expect(ops.map(op => op.operation)).toEqual(["upload", "move", operation]);
    expect(ops[0].content).toBe("v1");
    expect(ops[2].createdAt).toBeGreaterThan(ops[1].createdAt);
    expect(getRunnableOperations("u1")).toEqual([ops[0]]);
  });

  it("makes every caller wait for the queue saved on the device", async () => {
    const saved = [{ id: "1", userId: "u1", path: "/home/a.txt", operation: "upload", status: "pending", createdAt: 1 }];
    const later = (result: unknown) => {
      const req: { result: unknown; onsuccess?: () => void } = { result };
      setTimeout(() => req.onsuccess?.(), 5);
      return req;
    };
    vi.stubGlobal("indexedDB", {
      open: () =>
        later({
          objectStoreNames: { contains: (name: string) => name === "operations" },
          transaction: () => ({ objectStore: () => ({ index: () => ({ getAll: () => later(saved) }) }) }),
        }),
    });
    vi.resetModules();
    try {
      const fresh = await import("./sync-queue");
      const loads = [fresh.hydrateSyncQueue("u1"), fresh.hydrateSyncQueue("u1")];
      expect((await Promise.all(loads)).map((ops) => ops.length)).toEqual([1, 1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("coalesces multiple uploads to the same file", () => {
    enqueueSyncOperation({ userId: "u1", path: "/home/a.txt", operation: "upload", content: "v1" });
    enqueueSyncOperation({ userId: "u1", path: "/home/a.txt", operation: "upload", content: "v2" });
    const ops = listSyncOperations("u1");
    expect(ops).toHaveLength(1);
    expect(ops[0].content).toBe("v2");
    expect(ops[0].localHash).toBe(computeContentHash("v2"));
  });

  it("isolates queues per user", () => {
    enqueueSyncOperation({ userId: "u1", path: "/home/a.txt", operation: "upload", content: "1" });
    enqueueSyncOperation({ userId: "u2", path: "/home/a.txt", operation: "upload", content: "2" });
    expect(listSyncOperations("u1")).toHaveLength(1);
    expect(listSyncOperations("u2")).toHaveLength(1);
    expect(listSyncOperations("u1")[0].content).toBe("1");
    expect(listSyncOperations("u2")[0].content).toBe("2");
  });

  it("replaces pending upload when deleted", () => {
    enqueueSyncOperation({ userId: "u1", path: "/home/temp.txt", operation: "upload", content: "draft" });
    enqueueSyncOperation({ userId: "u1", path: "/home/temp.txt", operation: "delete" });
    const ops = listSyncOperations("u1");
    expect(ops).toHaveLength(1);
    expect(ops[0].operation).toBe("delete");
  });

  it("applies exponential backoff on failure and supports manual retry", () => {
    const op = enqueueSyncOperation({ userId: "u1", path: "/home/doc.md", operation: "upload", content: "hello" });
    markSyncOperationFailed("u1", op.id, "Mất kết nối");
    let snap = getSyncQueueSnapshot("u1");
    expect(snap.failedCount).toBe(1);
    expect(snap.operations[0].retryCount).toBe(1);
    expect(computeBackoffMs(1)).toBe(2000);
    expect(computeBackoffMs(3)).toBe(8000);

    const retried = resetFailedOperationsForRetry("u1");
    expect(retried).toBe(1);
    snap = getSyncQueueSnapshot("u1");
    expect(snap.pendingCount).toBe(1);
    expect(snap.failedCount).toBe(0);
  });

  it("tracks conflict state without silently overwriting", () => {
    const op = enqueueSyncOperation({ userId: "u1", path: "/home/note.md", operation: "upload", content: "local" });
    markSyncOperationConflict("u1", op.id, "remote-hash-xyz");
    const snap = getSyncQueueSnapshot("u1");
    expect(snap.conflictCount).toBe(1);
    expect(snap.operations[0].remoteHash).toBe("remote-hash-xyz");
  });

  it("pauses dependent operations on a failed path while letting independent paths continue", () => {
    const uploadA = enqueueSyncOperation({ userId: "u1", path: "/home/a.txt", operation: "upload", content: "A" });
    enqueueSyncOperation({ userId: "u1", path: "/home/a.txt", targetPath: "/home/b.txt", operation: "move" });
    enqueueSyncOperation({ userId: "u1", path: "/home/b.txt", operation: "delete" });
    const uploadC = enqueueSyncOperation({ userId: "u1", path: "/home/c.txt", operation: "upload", content: "C" });

    markSyncOperationFailed("u1", uploadA.id, "timeout");

    const runnable = getRunnableOperations("u1", Date.now());
    expect(runnable.map((op) => op.id)).toEqual([uploadC.id]);
  });

  it("blocks dependent operations while an earlier operation on the same path is syncing", () => {
    const uploadX = enqueueSyncOperation({ userId: "u2", path: "/home/x.txt", operation: "upload", content: "X" });
    enqueueSyncOperation({ userId: "u2", path: "/home/x.txt", targetPath: "/home/y.txt", operation: "move" });
    const uploadZ = enqueueSyncOperation({ userId: "u2", path: "/home/z.txt", operation: "upload", content: "Z" });

    // Simulate in-flight status
    updateSyncOperation("u2", uploadX.id, { status: "syncing" });

    const runnable = getRunnableOperations("u2", Date.now());
    expect(runnable.map((op) => op.id)).toEqual([uploadZ.id]);
  });
});
