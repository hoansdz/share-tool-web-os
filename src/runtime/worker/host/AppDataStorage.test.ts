import { describe, expect, it } from "vitest";
import { AppDataStorage } from "./AppDataStorage";

function createMemoryDirHandle() {
  const dirs = new Map<string, ReturnType<typeof createMemoryDirHandle>>();
  const files = new Map<string, string>();

  const handle = {
    kind: "directory" as const,
    name: "mem",
    async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
      const existing = dirs.get(name);
      if (existing) return existing;
      if (!opts?.create) throw new Error(`missing dir: ${name}`);
      const next = createMemoryDirHandle();
      dirs.set(name, next);
      return next;
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      if (!files.has(name) && !opts?.create) throw new Error(`missing file: ${name}`);
      return {
        kind: "file" as const,
        name,
        async getFile() {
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
          let buf = "";
          return {
            async write(chunk: string | Uint8Array) {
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
});
