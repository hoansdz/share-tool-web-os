import { afterEach, describe, expect, it, vi } from "vitest";
import type { FsChange } from "../../contracts/fs";
import { VirtualFileSystem, type FsPolicy } from "./VirtualFileSystem";

const allowAll: FsPolicy = { canRead: () => true, canWrite: () => true };

async function createFs(policy: FsPolicy = allowAll) {
  const syncs: FsChange[][] = [];
  const logs: string[] = [];
  const fs = new VirtualFileSystem({
    userId: "local",
    appId: "note",
    policy,
    onSync: (changes) => syncs.push(changes),
    onLog: (line) => logs.push(line),
  });
  await fs.init();
  return { fs, syncs, logs };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("VirtualFileSystem", () => {
  it("serves reads from the RAM buffer right after a write", async () => {
    const { fs, syncs } = await createFs();
    const fd = fs.open("note.txt", "rw");

    fs.write(fd, "xin chào");
    expect(fs.read(fd)).toBe("xin chào");
    expect(fs.exists("note.txt")).toBe(true);
    expect(fs.list("")).toEqual([{ path: "note.txt", kind: "file", size: 9, updatedAt: expect.any(Number) }]);
    expect(syncs).toHaveLength(0);

    fs.flush(fd);
    await fs.drain();
    expect(syncs).toEqual([[{ path: "note.txt", size: 9, updatedAt: expect.any(Number) }]]);
  });

  it("reuses one fd per path and keeps the buffer in RAM", async () => {
    const { fs } = await createFs();
    const first = fs.open("docs/a.txt", "rw");
    const second = fs.open("docs/a.txt", "rw");
    expect(second).toBe(first);
    fs.write(first, "hello");
    expect(fs.read(second)).toBe("hello");
    expect(fs.list("docs").map((entry) => entry.path)).toEqual(["docs/a.txt"]);
  });

  it("auto flushes after 2s of inactivity", async () => {
    vi.useFakeTimers();
    const { fs, syncs } = await createFs();
    const fd = fs.open("note.txt", "rw");

    fs.write(fd, "abc");
    expect(syncs).toHaveLength(0);

    vi.advanceTimersByTime(2_000);
    await fs.drain();
    expect(syncs).toHaveLength(1);
  });

  it("saves a file that is written all the time", async () => {
    vi.useFakeTimers();
    const { fs, syncs } = await createFs();
    const fd = fs.open("log.txt", "rw");
    for (let i = 0; i < 5; i += 1) {
      fs.write(fd, String(i));
      vi.advanceTimersByTime(1_000);
    }
    await fs.drain();
    expect(syncs.length).toBeGreaterThan(0);
  });

  it("enforces read/write permissions from the manifest", async () => {
    const writer = await createFs();
    const writable = writer.fs.open("note.txt", "rw");
    writer.fs.write(writable, "hi");
    writer.fs.close(writable);

    const readOnly = { canRead: (path: string) => path === "note.txt", canWrite: () => false };
    const { fs } = await createFs(readOnly);

    expect(() => fs.open("note.txt", "w")).toThrow(/write denied/);
    expect(() => fs.open("secret.txt", "r")).toThrow(/read denied/);
    expect(() => fs.open("note.txt", "r")).toThrow(/no such file/);
    expect(() => fs.open("../escape.txt", "r")).toThrow(/traversal/);
    expect(fs.exists("secret.txt")).toBe(false);
  });

  it("blocks traversal and invalid paths before touching storage", async () => {
    const { fs } = await createFs();
    expect(() => fs.open("../escape.txt", "rw")).toThrow(/traversal/);
    expect(() => fs.open("ok/../../escape.txt", "rw")).toThrow(/traversal/);
    expect(() => fs.open("", "rw")).toThrow(/empty/);
  });

  it("delete drops the entry and the fd", async () => {
    const { fs } = await createFs();
    const fd = fs.open("note.txt", "rw");
    fs.write(fd, "bye");

    expect(fs.remove("note.txt")).toBe(true);
    expect(fs.exists("note.txt")).toBe(false);
    expect(() => fs.read(fd)).toThrow(/invalid fd/);
    expect(fs.remove("note.txt")).toBe(false);
  });

  it("caps a single file at 10MB", async () => {
    const { fs } = await createFs();
    const fd = fs.open("big.txt", "rw");
    expect(() => fs.write(fd, "a".repeat(10 * 1024 * 1024 + 1))).toThrow(/10MB/);
  });

  it("supports one-shot read/write, mkdir and stat", async () => {
    const { fs, syncs } = await createFs();
    fs.writeText("docs/note.txt", "nội dung");
    expect(fs.readText("docs/note.txt")).toBe("nội dung");
    await fs.drain();
    expect(syncs).toHaveLength(1);

    expect(fs.mkdir("docs/sub")).toBe(1);
    expect(fs.mkdir("docs/sub")).toBe(0);
    expect(fs.list("docs").map((entry) => `${entry.kind}:${entry.path}`)).toEqual([
      "dir:docs/sub",
      "file:docs/note.txt",
    ]);
    expect(fs.list("docs/sub")).toEqual([]);

    expect(JSON.parse(fs.stat("docs/note.txt"))).toMatchObject({
      path: "docs/note.txt",
      kind: "file",
      size: 10,
    });
    expect(JSON.parse(fs.stat("docs/sub"))).toMatchObject({ kind: "dir" });
    expect(fs.stat("missing.txt")).toBe("");
    expect(() => fs.readText("missing.txt")).toThrow(/no such file/);
  });

  it("removes directories recursively", async () => {
    const { fs } = await createFs();
    fs.writeText("tree/a.txt", "a");
    fs.writeText("tree/b/c.txt", "c");
    fs.mkdir("tree/empty");

    expect(fs.remove("tree")).toBe(true);
    expect(fs.exists("tree/a.txt")).toBe(false);
    expect(fs.list("")).toEqual([]);
    expect(fs.remove("tree")).toBe(false);
  });

  it("preserves existing entries on incremental syncPaths without OPFS root", async () => {
    const { fs } = await createFs();
    fs.writeText("docs/a.txt", "alpha");
    fs.writeText("docs/b.txt", "beta");

    await fs.syncPaths(["docs/a.txt"]);
    await fs.syncPaths([]);

    expect(fs.readText("docs/a.txt")).toBe("alpha");
    expect(fs.readText("docs/b.txt")).toBe("beta");
  });
});

describe("VirtualFileSystem on OPFS", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Flat fake home folder: every directory lookup resolves to the same folder. */
  function stubHome(disk: Map<string, Uint8Array>, broken: Set<string>, full = { value: false }) {
    const file = (name: string) => ({
      kind: "file",
      async getFile() {
        if (broken.has(name)) throw new DOMException("busy", "NotReadableError");
        const bytes = disk.get(name)!;
        return { size: bytes.byteLength, lastModified: 1, arrayBuffer: async () => bytes.slice().buffer };
      },
      async createWritable() {
        if (full.value) throw new DOMException("full", "QuotaExceededError");
        return { async write(bytes: Uint8Array) { disk.set(name, bytes.slice()); }, async close() {} };
      },
    });
    const home = {
      kind: "directory",
      getDirectoryHandle: async () => home,
      async getFileHandle(name: string, opts?: { create?: boolean }) {
        if (!disk.has(name) && !opts?.create) throw new DOMException("missing", "NotFoundError");
        return file(name);
      },
      async *[Symbol.asyncIterator]() { for (const name of disk.keys()) yield [name, file(name)]; },
    };
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => home } });
  }
  const bytes = (text: string) => new TextEncoder().encode(text);
  const text = (data?: Uint8Array) => new TextDecoder().decode(data);

  it("reads back a 3 MB file and never truncates a larger one when appending", async () => {
    const disk = new Map([["log.txt", bytes("a".repeat(3 << 20))], ["huge.txt", bytes("b".repeat(11 << 20))]]);
    stubHome(disk, new Set());
    const { fs } = await createFs();
    fs.appendText("log.txt", "end");
    expect(() => fs.appendText("huge.txt", "end")).toThrow(/too large/);
    await fs.drain();
    expect(disk.get("log.txt")!.byteLength).toBe((3 << 20) + 3);
    expect(disk.get("huge.txt")!.byteLength).toBe(11 << 20);

    fs.writeText("huge.txt", "short");
    expect(fs.readText("huge.txt")).toBe("short");
  });

  it("keeps saving to disk and protects a file that cannot be read", async () => {
    const disk = new Map([["bad.txt", bytes("precious")], ["good.txt", bytes("old")]]);
    const broken = new Set(["bad.txt"]);
    stubHome(disk, broken);
    const { fs } = await createFs();
    fs.writeText("good.txt", "new");
    expect(fs.exists("bad.txt")).toBe(true);
    expect(() => fs.readText("bad.txt")).toThrow(/could not be read/);
    expect(() => fs.writeText("bad.txt", "sample")).toThrow(/could not be read/);
    await fs.drain();
    expect(text(disk.get("good.txt"))).toBe("new");
    expect(text(disk.get("bad.txt"))).toBe("precious");

    broken.clear();
    await fs.syncPaths(["bad.txt"]);
    expect(fs.readText("bad.txt")).toBe("precious");
  });

  it("keeps unsaved text and open files when the whole home is reloaded", async () => {
    const disk = new Map([["note.txt", bytes("old")], ["other.txt", bytes("1")]]);
    stubHome(disk, new Set());
    const { fs } = await createFs();
    const fd = fs.open("note.txt", "rw");
    const otherFd = fs.open("other.txt", "r");
    fs.write(fd, "typed, not flushed");
    fs.writeText("queued.txt", "queued");
    disk.set("other.txt", bytes("2"));

    await fs.syncPaths();
    expect(fs.read(fd)).toBe("typed, not flushed");
    expect(fs.read(otherFd)).toBe("2");
    fs.flushAll();
    await fs.drain();
    expect(text(disk.get("note.txt"))).toBe("typed, not flushed");
    expect(text(disk.get("queued.txt"))).toBe("queued");

    disk.delete("other.txt");
    await fs.syncPaths();
    expect(() => fs.read(otherFd)).toThrow(/invalid fd/);
  });

  it("does not let a refresh replace text whose write is still queued", async () => {
    const disk = new Map([["note.txt", bytes("old")]]);
    stubHome(disk, new Set());
    const { fs } = await createFs();
    fs.writeText("note.txt", "new");
    await fs.syncPaths(["note.txt"]);
    expect(fs.readText("note.txt")).toBe("new");

    const refresh = fs.syncPaths(["note.txt"]);
    fs.writeText("note.txt", "newer");
    await refresh;
    expect(fs.readText("note.txt")).toBe("newer");
  });

  it("reports a failed write once and saves it later", async () => {
    const disk = new Map([["note.txt", bytes("old")]]);
    const full = { value: true };
    stubHome(disk, new Set(), full);
    const failed: string[] = [];
    const fs = new VirtualFileSystem({ userId: "local", appId: "note", policy: allowAll, onWriteError: (path) => failed.push(path) });
    await fs.init();
    fs.writeText("note.txt", "new");
    await fs.drain();
    fs.flushAll();
    await fs.drain();
    expect(failed).toEqual(["note.txt"]);
    expect(text(disk.get("note.txt"))).toBe("old");

    full.value = false;
    fs.flushAll();
    await fs.drain();
    expect(text(disk.get("note.txt"))).toBe("new");
  });
});
