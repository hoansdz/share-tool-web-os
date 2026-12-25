import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareFilesMaps, computeFilesBytes, computeFilesHash } from "@/apps/app-registry";

const appsRoot = path.resolve(process.cwd(), "public/apps");

function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

describe("public/apps bundle sync", () => {
  it("keeps every *.webos-project.json bundle in sync with its source files", () => {
    const outOfSync: string[] = [];

    for (const entry of fs.readdirSync(appsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const appDir = path.join(appsRoot, entry.name);
      const bundles = fs.readdirSync(appDir).filter((name) => name.endsWith(".webos-project.json"));

      for (const bundleName of bundles) {
        const bundle = JSON.parse(fs.readFileSync(path.join(appDir, bundleName), "utf8")) as {
          manifest?: unknown;
          files?: Record<string, string>;
        };

        const manifestPath = path.join(appDir, "manifest.json");
        if (fs.existsSync(manifestPath)) {
          const diskManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as unknown;
          if (JSON.stringify(bundle.manifest) !== JSON.stringify(diskManifest)) {
            outOfSync.push(`${entry.name}/${bundleName}: manifest.json`);
          }
        }

        for (const file of fs.readdirSync(appDir, { recursive: true, withFileTypes: true })) {
          const relPath = path.relative(appDir, path.join(file.parentPath, file.name)).replaceAll("\\", "/");
          if (!file.isFile() || relPath === "manifest.json" || relPath.endsWith(".webos-project.json")) continue;
          if (!(relPath in (bundle.files ?? {}))) outOfSync.push(`${entry.name}/${bundleName}: ${relPath} (not in bundle)`);
        }

        for (const [relPath, bundleContent] of Object.entries(bundle.files ?? {})) {
          const diskPath = path.join(appDir, relPath);
          if (!fs.existsSync(diskPath)) {
            outOfSync.push(`${entry.name}/${bundleName}: ${relPath} (missing on disk)`);
            continue;
          }
          const diskText = normalizeEol(fs.readFileSync(diskPath, "utf8"));
          if (diskText !== normalizeEol(String(bundleContent))) {
            outOfSync.push(`${entry.name}/${bundleName}: ${relPath}`);
          }
        }
      }
    }

    expect(
      outOfSync,
      `Out-of-sync public app bundle(s) found. Run \`npm run sync:bundles\`:\n${outOfSync.join("\n")}`,
    ).toEqual([]);
  });

  it("records every released bundle so installed copies can update themselves", () => {
    const history = JSON.parse(fs.readFileSync(path.join(appsRoot, "bundle-history.json"), "utf8")) as Record<string, string[]>;
    const missing = fs.readdirSync(appsRoot).filter((id) => {
      const file = path.join(appsRoot, id, `${id}.webos-project.json`);
      if (!fs.existsSync(file)) return false;
      const { files } = JSON.parse(fs.readFileSync(file, "utf8")) as { files: Record<string, string> };
      return !history[id]?.includes(computeFilesHash(files));
    });
    expect(missing, "Run `npm run sync:bundles`").toEqual([]);
  });

  it("measures normalized byte differences and detects changed files accurately", () => {
    const local = { "main.atl": "hello\r\nworld", "manifest.json": "{}" };
    const sameNormalized = { "main.atl": "hello\nworld", "manifest.json": "{\"v\":2}" };
    expect(compareFilesMaps(local, sameNormalized).changed).toBe(false);
    expect(computeFilesBytes(local)).toBe(computeFilesBytes(sameNormalized));

    const updated = { "main.atl": "hello\nworld!", "lib/a.atl": "x" };
    const diff = compareFilesMaps(local, updated);
    expect(diff.changed).toBe(true);
    expect(diff.byteDiff).toBe(2);
    expect(diff.changedFiles).toEqual(["lib/a.atl", "main.atl"]);
  });
});
