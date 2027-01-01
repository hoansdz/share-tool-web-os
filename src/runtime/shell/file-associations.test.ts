import { describe, expect, it } from "vitest";
import { parseManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import {
  canAppReadVirtualPath,
  listCompatibleApps,
  matchFileAssociation,
  resolveDefaultAppForFile,
  supportsMultipleInstances,
} from "./file-associations";

function makeManifest(overrides: Partial<ToolManifest> = {}): ToolManifest {
  return parseManifest({
    id: "viewer-app",
    name: "Viewer App",
    version: "1.0.0",
    author: { name: "Test" },
    engine: "quickjs",
    entry: "main.js",
    permissions: {
      ui: true,
      notifications: true,
      fs: { read: true, write: false, paths: ["**"] },
    },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
    ui: { width: 600, height: 500, minWidth: 320, minHeight: 240 },
    ...overrides,
  });
}

describe("manifest fileAssociations & multiInstance", () => {
  it("rejects sandbox apps declaring fileAssociations without fs.read permission", () => {
    expect(() =>
      parseManifest({
        id: "no-read",
        name: "No Read",
        version: "1.0.0",
        author: { name: "Test" },
        engine: "quickjs",
        entry: "main.js",
        fileAssociations: [{ extensions: ["md"] }],
        permissions: { ui: true, notifications: false },
        limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
        ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
      }),
    ).toThrow(/permissions\.fs\.read/);
  });

  it("checks supportsMultipleInstances with a single window as default", () => {
    expect(supportsMultipleInstances(undefined)).toBe(false);
    expect(supportsMultipleInstances({ multiInstance: true })).toBe(true);
    expect(supportsMultipleInstances({ multiInstance: false })).toBe(false);
  });

  it("matches exact extensions before text/* and wildcard *", () => {
    const manifest = makeManifest({
      fileAssociations: [
        { extensions: ["*"], role: "viewer" },
        { extensions: ["md", "markdown"], role: "viewer", label: "Markdown" },
      ],
    });
    const exact = matchFileAssociation(manifest, "/home/Documents/guide.md");
    expect(exact?.specificity).toBe(3);
    expect(exact?.association.label).toBe("Markdown");

    const wildcard = matchFileAssociation(manifest, "/home/Downloads/archive.bin");
    expect(wildcard?.specificity).toBe(1);
  });

  it("enforces sandbox path permissions when listing compatible apps", () => {
    const editor = makeManifest({
      id: "editor",
      name: "Editor",
      engine: "native",
      fileAssociations: [{ extensions: ["text/*", "*"], role: "editor" }],
      permissions: { ui: true, notifications: true },
    });
    const docsViewer = makeManifest({
      id: "docs-only",
      name: "Docs Only",
      fileAssociations: [{ extensions: ["txt"], role: "viewer" }],
      permissions: { ui: true, notifications: false, fs: { read: true, write: false, paths: ["Documents/**"] } },
    });

    const inDocs = listCompatibleApps([editor, docsViewer], "/home/Documents/hello.txt");
    expect(inDocs.map((item) => [item.manifest.id, item.allowed])).toEqual([
      ["docs-only", true],
      ["editor", true],
    ]);

    const inProjects = listCompatibleApps([editor, docsViewer], "/home/Projects/hello.txt");
    expect(inProjects.map((item) => [item.manifest.id, item.allowed])).toEqual([
      ["editor", true],
      ["docs-only", false],
    ]);
    expect(canAppReadVirtualPath(docsViewer, "/home/Projects/hello.txt").allowed).toBe(false);
  });

  it("keeps Editor as default for text files and picks specific viewer for non-text", () => {
    const editor = makeManifest({
      id: "editor",
      name: "Editor",
      engine: "native",
      fileAssociations: [{ extensions: ["text/*", "*"], role: "editor" }],
      permissions: { ui: true, notifications: true },
    });
    const mdPreview = makeManifest({
      id: "markdown-preview",
      name: "Markdown Preview",
      fileAssociations: [{ extensions: ["md", "markdown"], role: "viewer" }],
    });
    const binViewer = makeManifest({
      id: "dat-viewer",
      name: "DAT Viewer",
      fileAssociations: [{ extensions: ["dat"], role: "viewer" }],
    });

    expect(resolveDefaultAppForFile([mdPreview, editor], "/home/README.md")?.id).toBe("editor");
    expect(resolveDefaultAppForFile([editor, binViewer], "/home/Downloads/dump.dat")?.id).toBe("dat-viewer");
  });
});
