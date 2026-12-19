import { describe, expect, it, vi } from "vitest";
import { ProjectFilesCache } from "./project-files-cache";

describe("ProjectFilesCache", () => {
  it("hydrates once, reuses cached files, and reads only changed files", async () => {
    const disk = new Map<string, string>([
      ["/home/Apps/demo/manifest.json", '{"id":"demo"}'],
      ["/home/Apps/demo/main.atl", "var a: Int = 1"],
      ["/home/Apps/demo/lib/util.atl", "fun f(): Int { return 1 }"],
    ]);

    const readAll = vi.fn(async () => ({
      "manifest.json": disk.get("/home/Apps/demo/manifest.json")!,
      "main.atl": disk.get("/home/Apps/demo/main.atl")!,
      "lib/util.atl": disk.get("/home/Apps/demo/lib/util.atl")!,
    }));
    const readFile = vi.fn(async (fullPath: string) => {
      const value = disk.get(fullPath);
      if (value === undefined) throw new Error("ENOENT");
      return value;
    });

    const cache = new ProjectFilesCache({ readAll, readFile });

    const first = await cache.getFiles("demo", "/home/Apps/demo");
    expect(first.cacheHit).toBe(false);
    expect(first.readCount).toBe(3);
    expect(readAll).toHaveBeenCalledTimes(1);

    const second = await cache.getFiles("demo", "/home/Apps/demo");
    expect(second.cacheHit).toBe(true);
    expect(second.readCount).toBe(0);
    expect(readAll).toHaveBeenCalledTimes(1);
    expect(readFile).toHaveBeenCalledTimes(0);

    disk.set("/home/Apps/demo/main.atl", "var a: Int = 2");
    cache.handleFsChange({ path: "/home/Apps/demo/main.atl", kind: "write" });

    const third = await cache.getFiles("demo", "/home/Apps/demo");
    expect(third.cacheHit).toBe(true);
    expect(third.readCount).toBe(1);
    expect(third.files["main.atl"]).toBe("var a: Int = 2");
    expect(readAll).toHaveBeenCalledTimes(1);
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile).toHaveBeenCalledWith("/home/Apps/demo/main.atl");
  });

  it("removes deleted files and folders without re-reading the project", async () => {
    const readAll = vi.fn(async () => ({
      "manifest.json": "{}",
      "main.atl": "ok",
      "lib/a.atl": "a",
      "lib/b.atl": "b",
    }));
    const readFile = vi.fn(async () => "");
    const cache = new ProjectFilesCache({ readAll, readFile });

    await cache.getFiles("demo", "/home/Apps/demo");
    cache.handleFsChange({ path: "/home/Apps/demo/lib", kind: "remove" });

    const afterDelete = await cache.getFiles("demo", "/home/Apps/demo");
    expect(afterDelete.cacheHit).toBe(true);
    expect(afterDelete.readCount).toBe(0);
    expect(afterDelete.files).toEqual({
      "manifest.json": "{}",
      "main.atl": "ok",
    });
  });

  it("invalidates cache on system or supabase root sync events", async () => {
    const readAll = vi.fn(async () => ({ "main.atl": "v1" }));
    const readFile = vi.fn(async () => "v1");
    const cache = new ProjectFilesCache({ readAll, readFile });

    await cache.getFiles("demo", "/home/Apps/demo");
    cache.handleFsChange({ path: "/home", kind: "dir", source: "supabase" });

    const reloaded = await cache.getFiles("demo", "/home/Apps/demo");
    expect(reloaded.cacheHit).toBe(false);
    expect(readAll).toHaveBeenCalledTimes(2);
  });
});
