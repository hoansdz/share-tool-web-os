import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildProjectManifest } from "@/apps/native/studio/templates";
import { osFs } from "@/lib/os-fs";
import { loadCustomApp, removeCustomApp, saveCustomApp } from "./custom-apps";

const APP_ID = "lock-demo";
const manifest = (version: string) =>
  buildProjectManifest({ id: APP_ID, name: "Lock demo", authorName: "Test", version, engine: "autolang", entry: "main.atl" });
const files = (version: string) => ({ "shared/a.atl": `// a ${version}`, "shared/b.atl": `// b ${version}` });

/** Node 22 (used by CI) has no Web Locks: one holder at a time per name, in request order. */
function createFakeLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, _options: unknown, run: () => Promise<T>): Promise<T> {
      const result = (tails.get(name) ?? Promise.resolve()).then(run);
      tails.set(name, result.catch(() => undefined));
      return result;
    },
  };
}

describe("app package lock", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { locks: createFakeLocks() });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await removeCustomApp(APP_ID);
    vi.unstubAllGlobals();
  });

  it("makes an app opened during an update wait for the complete package", async () => {
    await saveCustomApp(manifest("1.0.0"), "// main 1.0.0", files("1.0.0"));

    const write = osFs.writeText.bind(osFs);
    let resume = () => {};
    const paused = new Promise<void>((done) => { resume = done; });
    let reached = () => {};
    const halfWritten = new Promise<void>((done) => { reached = done; });
    vi.spyOn(osFs, "writeText").mockImplementation(async (path, text) => {
      if (path.endsWith("shared/a.atl")) {
        reached();
        await paused;
      }
      return write(path, text);
    });

    const saving = saveCustomApp(manifest("1.1.0"), "// main 1.1.0", files("1.1.0"), { replace: true });
    await halfWritten;
    let loaded = false;
    const loading = loadCustomApp(APP_ID).finally(() => { loaded = true; });
    await new Promise((done) => setTimeout(done, 50));
    expect(loaded).toBe(false);

    resume();
    await saving;
    const pkg = await loading;
    expect(pkg?.manifest.version).toBe("1.1.0");
    expect(pkg?.source).toBe("// main 1.1.0");
    expect(pkg?.modules).toEqual(files("1.1.0"));
  });

  it("releases the lock when a save fails", async () => {
    await saveCustomApp(manifest("1.0.0"), "// main", files("1.0.0"));
    vi.spyOn(osFs, "writeText").mockRejectedValueOnce(new Error("disk full"));
    await expect(saveCustomApp(manifest("1.1.0"), "// main", {})).rejects.toThrow("disk full");
    expect((await loadCustomApp(APP_ID))?.manifest.version).toBe("1.0.0");
  });
});
