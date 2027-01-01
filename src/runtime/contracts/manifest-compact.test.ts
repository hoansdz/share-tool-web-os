import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compactManifest, DEFAULT_LIMITS, DEFAULT_WINDOW, parseManifest, stringifyManifest } from "./manifest";

const MINIMAL = { id: "tiny", name: "Tiny", version: "1.0.0", author: { name: "Me" }, engine: "autolang", entry: "main.atl" };

describe("compact manifests", () => {
  it("accepts a manifest with only the required fields and fills in the defaults", () => {
    const manifest = parseManifest(MINIMAL);
    expect(manifest.ui).toEqual(DEFAULT_WINDOW);
    expect(manifest.limits).toEqual(DEFAULT_LIMITS);
    expect(compactManifest(manifest)).toEqual(MINIMAL);
  });

  it("still reads old packages and drops only what means nothing", () => {
    const old = parseManifest({
      ...MINIMAL,
      modules: ["lib/a.atl"],
      multiInstance: false,
      keepAlive: true,
      permissions: { ui: true, notifications: false, cloud: { read: true } },
      limits: DEFAULT_LIMITS,
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    });
    const compact = compactManifest(old);
    expect(compact).not.toHaveProperty("modules");
    expect(compact).not.toHaveProperty("multiInstance");
    expect(compact).not.toHaveProperty("limits");
    expect(compact).toMatchObject({ keepAlive: true, permissions: { cloud: { read: true } }, ui: { width: 500 } });
    const { modules: _modules, multiInstance: _multi, ...kept } = old;
    void _modules;
    void _multi;
    expect(parseManifest(JSON.parse(stringifyManifest(old)))).toEqual(kept);
  });

  it("keeps shipped apps free of window sizes and module lists", () => {
    const root = join(process.cwd(), "public", "apps");
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const raw = JSON.parse(readFileSync(join(root, entry.name, "manifest.json"), "utf8")) as Record<string, unknown>;
      expect(raw, entry.name).not.toHaveProperty("ui");
      expect(raw, entry.name).not.toHaveProperty("modules");
      expect(() => parseManifest(raw)).not.toThrow();
    }
  });
});
