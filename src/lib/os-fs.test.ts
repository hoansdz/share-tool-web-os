import { describe, expect, it, vi } from "vitest";
import { createMemoryFs } from "./os-fs";

describe("OsFileSystem", () => {
  it("seeds a usable home tree on first boot", async () => {
    const fs = createMemoryFs();
    await fs.init();
    const entries = await fs.list();
    expect(entries.map((entry) => entry.name)).toContain("Documents");
    expect(entries.map((entry) => entry.name)).toContain("README.md");
    expect(await fs.exists("/home/Documents/chao-mung.md")).toBe(true);
    expect(await fs.readText("/home/README.md")).toContain("WebOS");
  });

  it("creates, lists, renames and removes files", async () => {
    const fs = createMemoryFs();
    await fs.init();
    await fs.writeText("/home/Documents/moi.txt", "hello");
    expect(await fs.readText("/home/Documents/moi.txt")).toBe("hello");

    await fs.move("/home/Documents/moi.txt", "/home/Projects/moi.txt");
    expect(await fs.exists("/home/Documents/moi.txt")).toBe(false);
    expect(await fs.readText("/home/Projects/moi.txt")).toBe("hello");

    await fs.copy("/home/Projects/moi.txt", "/home/Downloads/sao.txt");
    expect(await fs.readText("/home/Downloads/sao.txt")).toBe("hello");

    await fs.remove("/home/Downloads/sao.txt");
    expect(await fs.exists("/home/Downloads/sao.txt")).toBe(false);
  });

  it("leaves nothing behind when copying or moving a folder fails midway", async () => {
    const fs = createMemoryFs();
    await fs.init();
    await fs.mkdir("/home/Documents/nguon");
    await fs.writeText("/home/Documents/nguon/a.txt", "a");
    await fs.writeText("/home/Documents/nguon/b.txt", "b");
    for (const run of [fs.copy.bind(fs), fs.move.bind(fs)]) {
      const write = vi.spyOn(fs, "writeText").mockImplementation(async (path, text) => {
        if (path.endsWith("b.txt")) throw new Error("Hết dung lượng");
        write.mockRestore();
        await fs.writeText(path, text);
        vi.spyOn(fs, "writeText").mockRejectedValueOnce(new Error("Hết dung lượng"));
      });
      await expect(run("/home/Documents/nguon", "/home/Documents/dich")).rejects.toThrow("Hết dung lượng");
      vi.restoreAllMocks();
      expect(await fs.exists("/home/Documents/dich")).toBe(false);
      expect(await fs.readText("/home/Documents/nguon/a.txt")).toBe("a");
      expect(await fs.readText("/home/Documents/nguon/b.txt")).toBe("b");
    }
    await fs.move("/home/Documents/nguon", "/home/Documents/dich");
    expect(await fs.readText("/home/Documents/dich/b.txt")).toBe("b");
  });

  it("creates directories and refuses to delete a non-empty one", async () => {
    const fs = createMemoryFs();
    await fs.init();
    await fs.mkdir("/home/Documents/web");
    await fs.writeText("/home/Documents/web/index.html", "<h1>hello</h1>");
    await expect(fs.remove("/home/Documents/web")).rejects.toThrow("không rỗng");
    await fs.remove("/home/Documents/web", { recursive: true });
    expect(await fs.exists("/home/Documents/web/index.html")).toBe(false);
  });

  it("reports changes to subscribers", async () => {
    const fs = createMemoryFs();
    await fs.init();
    const paths: string[] = [];
    const unsubscribe = fs.subscribe((change) => paths.push(`${change.kind}:${change.path}`));
    await fs.writeText("/home/Documents/su-kien.txt", "1");
    await fs.mkdir("/home/Documents/thu-muc");
    await fs.remove("/home/Documents/su-kien.txt");
    unsubscribe();
    expect(paths).toEqual([
      "write:/home/Documents/su-kien.txt",
      "dir:/home/Documents/thu-muc",
      "remove:/home/Documents/su-kien.txt",
    ]);
  });

  it("tells subscribers where a moved file went", async () => {
    const fs = createMemoryFs();
    await fs.init();
    await fs.writeText("/home/Documents/cu.txt", "1");
    const changes: unknown[] = [];
    const unsubscribe = fs.subscribe((change) => {
      if (change.kind === "remove") changes.push(change);
    });
    await fs.move("/home/Documents/cu.txt", "/home/Documents/moi.txt");
    await fs.remove("/home/Documents/moi.txt");
    unsubscribe();
    expect(changes).toEqual([
      { path: "/home/Documents/cu.txt", kind: "remove", movedTo: "/home/Documents/moi.txt" },
      { path: "/home/Documents/moi.txt", kind: "remove" },
    ]);
  });

  it("blocks traversal and protects the root", async () => {
    const fs = createMemoryFs();
    await fs.init();
    await expect(fs.writeText("/home/../secret.txt", "x")).rejects.toThrow();
    await expect(fs.remove("/home")).rejects.toThrow("gốc");
  });
});
