import { describe, expect, it } from "vitest";
import { parseManifest } from "@/runtime/contracts/manifest";
import {
  buildStoreArtifact,
  compactAutolangSource,
  compactProjectFiles,
  isExcludedStorePath,
} from "./studio-build";

describe("studio-build safe compaction", () => {
  it("strips line and block comments while keeping strings and urls intact", () => {
    const source = `// file header
val url: String = "https://example.com//a/*b*/c" // inline comment
/* multi
   line */
val escaped: String = "quote \\" // stay"   
`;
    const result = compactAutolangSource(source);
    expect(result).toBe(
      `val url: String = "https://example.com//a/*b*/c"\nval escaped: String = "quote \\" // stay"\n`,
    );
  });

  it("compacts .atl and .json files while preserving relative paths and reporting byte savings", () => {
    const input = {
      "manifest.json": '{\n  "id": "demo",\n  "name": "Demo"\n}',
      "main.atl": "// comment\n\nval x: Int = 1\n",
      "README.md": "# Demo\n\nKeep markdown.\n",
    };
    const res = compactProjectFiles(input);
    expect(Object.keys(res.files)).toEqual(["manifest.json", "main.atl", "README.md"]);
    expect(res.files["manifest.json"]).toBe('{"id":"demo","name":"Demo"}');
    expect(res.files["main.atl"]).toBe("val x: Int = 1\n");
    expect(res.files["README.md"]).toBe("# Demo\n\nKeep markdown.\n");
    expect(res.compactBytes).toBeLessThan(res.rawBytes);
    expect(res.savedBytes).toBe(res.rawBytes - res.compactBytes);
  });

  it("excludes schedule, tests, nested bundles, manifest.json, and declared test paths", () => {
    const customTests = ["checks/smoke.json"];
    expect(isExcludedStorePath("schedule/job.atl", customTests)).toBe(true);
    expect(isExcludedStorePath("tests/main.json", customTests)).toBe(true);
    expect(isExcludedStorePath("demo.webos-project.json", customTests)).toBe(true);
    expect(isExcludedStorePath("manifest.json", customTests)).toBe(true);
    expect(isExcludedStorePath("checks/smoke.json", customTests)).toBe(true);
    expect(isExcludedStorePath("main.atl", customTests)).toBe(false);
    expect(isExcludedStorePath("lib/helper.atl", customTests)).toBe(false);
  });

  it("builds a clean single-file store artifact with sha256 integrity and stripped tests", async () => {
    const manifest = parseManifest({
      id: "demo-store",
      name: "Demo Store",
      version: "1.0.0",
      author: { name: "WebOS Admin" },
      engine: "autolang",
      entry: "main.atl",
      modules: ["lib/helper.atl", "schedule/worker.atl"],
      tests: ["tests/smoke.json", "custom/check.json"],
      permissions: { ui: true, notifications: false },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
      ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
    });

    const result = await buildStoreArtifact({
      manifest,
      exportedAt: "2026-01-01T00:00:00.000Z",
      files: {
        "manifest.json": JSON.stringify(manifest, null, 2),
        "main.atl": "// header comment\nval title: String = \"Demo\" // inline\n",
        "lib/helper.atl": "/* block */\nfun ok(): Bool { return true }\n",
        "schedule/worker.atl": "setOutput(ok = true)\n",
        "tests/smoke.json": '{"steps":[{"action":"assert_ui","target":{"label":"Demo"}}]}',
        "custom/check.json": '{"steps":[{"action":"assert_ui","target":{"label":"Demo"}}]}',
        "demo-store.webos-project.json": "{}",
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.fileName).toBe("demo-store.webos-project.json");
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.excludedPaths).toEqual([
      "custom/check.json",
      "demo-store.webos-project.json",
      "schedule/worker.atl",
      "tests/smoke.json",
    ]);
    expect(Object.keys(result.clientFiles).sort()).toEqual(["lib/helper.atl", "main.atl"]);
    expect(result.clientFiles["main.atl"]).toBe('val title: String = "Demo"\n');
    expect(result.clientFiles["lib/helper.atl"]).toBe("fun ok(): Bool { return true }\n");
    expect(result.savedBytes).toBe(result.rawBytes - result.compactBytes);
    expect(result.savedBytes).toBeGreaterThan(0);

    const parsedBundle = JSON.parse(result.json) as {
      format: string;
      formatVersion: number;
      manifest: Record<string, unknown>;
      files: Record<string, string>;
    };
    expect(parsedBundle.format).toBe("webos-project");
    expect(parsedBundle.formatVersion).toBe(1);
    expect(parsedBundle.manifest.integrity).toEqual({ sha256: result.sha256 });
    expect(parsedBundle.manifest.tests).toBeUndefined();
    expect(parsedBundle.manifest.modules).toEqual(["lib/helper.atl"]);
    expect(Object.keys(parsedBundle.files).sort()).toEqual(["lib/helper.atl", "main.atl"]);
  });
});
