import { describe, expect, it, vi } from "vitest";
import { AppDataStorage } from "./AppDataStorage";

function createMemoryDirHandle(broken = new Set<string>(), full = { value: false }) {
  const dirs = new Map<string, ReturnType<typeof createMemoryDirHandle>>();
  const files = new Map<string, string>();

  const handle = {
    kind: "directory" as const,
    name: "mem",
    async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
      const existing = dirs.get(name);
      if (existing) return existing;
      if (!opts?.create) throw new Error(`missing dir: ${name}`);
      const next = createMemoryDirHandle(broken, full);
      dirs.set(name, next);
      return next;
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      if (!files.has(name) && !opts?.create) throw new DOMException(`missing file: ${name}`, "NotFoundError");
      return {
        kind: "file" as const,
        name,
        async getFile() {
          if (broken.has(name)) throw new DOMException("busy", "NotReadableError");
          const text = files.get(name) ?? "";
          const bytes = new TextEncoder().encode(text);
          return {
            size: bytes.byteLength,
            lastModified: 1,
            async text() {
              return text;
            },
            async arrayBuffer() {
              return bytes.buffer;
            },
          };
        },
        async createWritable() {
          if (full.value) throw new DOMException("full", "QuotaExceededError");
          let buf = "";
          return {
            async write(chunk: string | Uint8Array | ArrayBuffer) {
              buf = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
            },
            async close() {
              files.set(name, buf);
            },
          };
        },
      };
    },
    async removeEntry(name: string) {
      files.delete(name);
      dirs.delete(name);
    },
    async *[Symbol.asyncIterator](): AsyncIterableIterator<[string, unknown]> {
      for (const [name, dir] of dirs.entries()) yield [name, dir];
      for (const name of files.keys()) yield [name, await handle.getFileHandle(name)];
    },
  };

  return handle as unknown as FileSystemDirectoryHandle;
}

describe("AppDataStorage", () => {
  it("persists os.state in state.json and isolates per-app private files", async () => {
    const sharedRoot = createMemoryDirHandle();

    const first = new AppDataStorage({
      userId: "alice",
      appId: "note",
      getRootDir: async () => sharedRoot,
    });
    await first.init();
    first.setState("draft", "hello persisted");
    first.writeText("prefs.json", '{"fontSize":14}');
    await first.drain();

    // New app instance for the same user + appId restores persisted state & files.
    const reloaded = new AppDataStorage({
      userId: "alice",
      appId: "note",
      getRootDir: async () => sharedRoot,
    });
    await reloaded.init();
    expect(reloaded.getState("draft")).toBe("hello persisted");
    expect(reloaded.readText("prefs.json")).toBe('{"fontSize":14}');

    // A different app has completely isolated AppData.
    const otherApp = new AppDataStorage({
      userId: "alice",
      appId: "calculator",
      getRootDir: async () => sharedRoot,
    });
    await otherApp.init();
    expect(otherApp.getState("draft")).toBe("");
    expect(otherApp.exists("prefs.json")).toBe(false);
  });

  it("keeps saving when one file cannot be read, and backs that file up before replacing it", async () => {
    const broken = new Set<string>();
    const root = createMemoryDirHandle(broken);
    const open = async () => {
      const data = new AppDataStorage({ userId: "alice", appId: "note", getRootDir: async () => root });
      await data.init();
      return data;
    };
    const first = await open();
    first.writeText("good.json", "good");
    first.writeText("bad.json", "precious");
    await first.drain();

    broken.add("bad.json");
    const second = await open();
    expect(second.readText("good.json")).toBe("good");
    expect(second.exists("bad.json")).toBe(true);
    expect(second.list("").map((entry) => entry.path)).toEqual(["bad.json", "good.json"]);
    expect(() => second.readText("bad.json")).toThrow("could not be read");
    broken.clear();
    second.writeText("good.json", "newer");
    second.writeText("bad.json", "defaults");
    await second.drain();

    const third = await open();
    expect(third.readText("good.json")).toBe("newer");
    expect(third.readText("bad.json")).toBe("defaults");
    expect(third.readText("bad.json.bak")).toBe("precious");
  });

  it("keeps a damaged state.json as a backup", async () => {
    const root = createMemoryDirHandle();
    let dir = root;
    for (const part of ["storage", "alice", "appdata", "note"]) dir = await dir.getDirectoryHandle(part, { create: true });
    const writable = await (await dir.getFileHandle("state.json", { create: true })).createWritable();
    await writable.write('{"draft":"half');
    await writable.close();

    const data = new AppDataStorage({ userId: "alice", appId: "note", getRootDir: async () => root });
    await data.init();
    data.setState("draft", "new");
    await data.drain();
    const text = async (name: string) => (await (await dir.getFileHandle(name)).getFile()).text();
    expect(await text("state.json.bak")).toBe('{"draft":"half');
    expect(JSON.parse(await text("state.json"))).toEqual({ draft: "new" });
  });

  it("saves an app that changes state all the time", async () => {
    const root = createMemoryDirHandle();
    const open = () => new AppDataStorage({ userId: "alice", appId: "note", getRootDir: async () => root });
    const data = open();
    await data.init();
    vi.useFakeTimers();
    try {
      for (let i = 1; i <= 30; i += 1) {
        data.setState("ticks", String(i));
        await vi.advanceTimersByTimeAsync(100);
      }
    } finally {
      vi.useRealTimers();
    }
    // The page is closed without a shutdown: only what already reached the disk is left.
    const reloaded = open();
    await reloaded.init();
    expect(Number(reloaded.getState("ticks"))).toBeGreaterThanOrEqual(20);
  });

  it("reports failed writes once and saves the latest content later", async () => {
    const full = { value: false };
    const root = createMemoryDirHandle(new Set(), full);
    const failed: string[] = [];
    const open = () => new AppDataStorage({ userId: "alice", appId: "note", getRootDir: async () => root, onWriteError: (path) => failed.push(path) });
    const data = open();
    await data.init();
    full.value = true;
    data.setState("count", "1");
    data.writeText("a.txt", "one");
    data.writeText("a.txt", "two");
    await data.drain();
    await data.drain();
    expect(failed.sort()).toEqual(["a.txt", "state.json"]);

    full.value = false;
    await data.drain();
    const reloaded = open();
    await reloaded.init();
    expect(reloaded.getState("count")).toBe("1");
    expect(reloaded.readText("a.txt")).toBe("two");
  });

  it("limits one file to 10 MB and one app to 200 MB", () => {
    const data = new AppDataStorage({ userId: "alice", appId: "big" });
    const file = new Uint8Array(10 * 1024 * 1024);
    expect(() => data.writeBytes("over.bin", new Uint8Array(file.byteLength + 1))).toThrow(/QUOTA_EXCEEDED/);
    for (let i = 0; i < 20; i += 1) data.writeBytes(`${i}.bin`, file);
    expect(() => data.writeText("more.txt", "x")).toThrow(/QUOTA_EXCEEDED/);
    data.writeText("0.bin", "smaller");
    data.writeText("more.txt", "x");
    expect(data.readText("more.txt")).toBe("x");
  });
});
