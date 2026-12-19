import { describe, expect, it } from "vitest";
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

  it("blocks traversal and protects the root", async () => {
    const fs = createMemoryFs();
    await fs.init();
    await expect(fs.writeText("/home/../secret.txt", "x")).rejects.toThrow();
    await expect(fs.remove("/home")).rejects.toThrow("gốc");
  });
});
