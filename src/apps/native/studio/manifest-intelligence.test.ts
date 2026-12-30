import { describe, expect, it } from "vitest";
import { APP_ICONS } from "@/apps/registry";
import { getManifestCompletions, validateManifestText } from "./manifest-intelligence";

function createValidManifest(overrides: Record<string, unknown> = {}) {
  return {
    id: "demo-app",
    name: "Ứng dụng mẫu",
    version: "1.0.0",
    author: { name: "Studio User" },
    engine: "autolang",
    entry: "main.atl",
    icon: "notebook",
    permissions: {
      ui: true,
      notifications: false,
    },
    limits: {
      maxMemoryBytes: 33_554_432,
      maxOpcodeCount: 2_000_000,
      timeoutMs: 4_000,
    },
    ui: {
      width: 680,
      height: 560,
      minWidth: 360,
      minHeight: 300,
    },
    ...overrides,
  };
}

describe("manifest-intelligence completions", () => {
  it("suggests top-level keys including permissions, tests, keepAlive, and supportsMobile", () => {
    const text = '{\n  "id": "demo-app",\n  \n}';
    const cursor = text.lastIndexOf("\n}");
    const items = getManifestCompletions(text, cursor);
    const labels = items.map((item) => item.label);

    expect(labels).toContain("permissions");
    expect(labels).toContain("tests");
    expect(labels).toContain("keepAlive");
    expect(labels).toContain("supportsMobile");
    expect(labels).not.toContain("id");
  });

  it("suggests nested permissions keys including scheduler, cloud, ai, fs, and net", () => {
    const text = '{\n  "permissions": {\n    "ui": true,\n    \n  }\n}';
    const cursor = text.indexOf("    \n  }");
    const items = getManifestCompletions(text, cursor);
    const labels = items.map((item) => item.label);

    expect(labels).toContain("scheduler");
    expect(labels).toContain("cloud");
    expect(labels).toContain("ai");
    expect(labels).toContain("fs");
    expect(labels).toContain("net");
    expect(labels).not.toContain("ui");
  });

  it("suggests enum values for engine, mode, and icon", () => {
    const engineText = '{\n  "engine": ""\n}';
    const engineItems = getManifestCompletions(engineText, engineText.indexOf('""') + 1);
    expect(engineItems.map((i) => i.label)).toEqual(["autolang", "quickjs"]);

    const modeText = '{\n  "mode": ""\n}';
    const modeItems = getManifestCompletions(modeText, modeText.indexOf('""') + 1);
    expect(modeItems.map((i) => i.label)).toEqual(["gui", "cli", "hybrid"]);

    const iconText = '{\n  "icon": ""\n}';
    const iconItems = getManifestCompletions(iconText, iconText.indexOf('""') + 1);
    expect(iconItems.map((i) => i.label)).toEqual([...APP_ICONS]);
  });

  it("suggests project files for entry, modules[], and tests[]", () => {
    const projectFiles = [
      "manifest.json",
      "main.atl",
      "utils/helper.atl",
      "app.js",
      "data.json",
      "tests/smoke.json",
      "tests/ui.json",
      "README.md",
    ];

    const entryText = '{\n  "entry": ""\n}';
    const entryLabels = getManifestCompletions(entryText, entryText.indexOf('""') + 1, { projectFiles }).map(
      (i) => i.label,
    );
    expect(entryLabels).toEqual(["main.atl", "utils/helper.atl", "app.js"]);

    const modulesText = '{\n  "modules": [""]\n}';
    const moduleLabels = getManifestCompletions(modulesText, modulesText.indexOf('""') + 1, { projectFiles }).map(
      (i) => i.label,
    );
    expect(moduleLabels).toEqual(["main.atl", "utils/helper.atl", "app.js"]);

    const testsText = '{\n  "tests": [""]\n}';
    const testLabels = getManifestCompletions(testsText, testsText.indexOf('""') + 1, { projectFiles }).map(
      (i) => i.label,
    );
    expect(testLabels).toEqual(["tests/smoke.json", "tests/ui.json", "data.json"]);
    expect(testLabels).not.toContain("manifest.json");
  });

  it("suggests booleans and nested fileAssociations role values", () => {
    const boolText = '{\n  "keepAlive": \n}';
    const boolItems = getManifestCompletions(boolText, boolText.indexOf(": ") + 2);
    expect(boolItems.map((i) => i.label)).toEqual(["true", "false"]);

    const roleText = '{\n  "fileAssociations": [\n    {\n      "extensions": ["txt"],\n      "role": ""\n    }\n  ]\n}';
    const roleItems = getManifestCompletions(roleText, roleText.lastIndexOf('""') + 1);
    expect(roleItems.map((i) => i.label)).toEqual(["editor", "viewer"]);
  });
});

describe("manifest-intelligence validation", () => {
  it("reports invalid JSON syntax with approximate line and column", () => {
    const text = '{\n  "id": "demo-app",\n  "name": \n}';
    const diagnostics = validateManifestText(text);

    expect(diagnostics.length).toBe(1);
    expect(diagnostics[0].severity).toBe("error");
    expect(diagnostics[0].code).toBe("INVALID_JSON");
    expect(diagnostics[0].line).toBeGreaterThanOrEqual(3);
    expect(diagnostics[0].column).toBeGreaterThanOrEqual(1);
  });

  it("reports unknown strict keys with line location", () => {
    const text = JSON.stringify(createValidManifest({ unknownOption: 123 }), null, 2);
    const diagnostics = validateManifestText(text);
    const unknownDiag = diagnostics.find((d) => d.message.includes("unknownOption"));

    expect(unknownDiag).toBeDefined();
    expect(unknownDiag?.severity).toBe("error");
    expect(unknownDiag?.line).toBeGreaterThan(1);
  });

  it("reports invalid id slug and unknown icon", () => {
    const text = JSON.stringify(
      createValidManifest({
        id: "Invalid_Slug!",
        icon: "nonexistent-icon",
      }),
      null,
      2,
    );
    const diagnostics = validateManifestText(text);
    const slugDiag = diagnostics.find((d) => d.message.includes("id"));
    const iconDiag = diagnostics.find((d) => d.code === "UNKNOWN_ICON");

    expect(slugDiag).toBeDefined();
    expect(slugDiag?.severity).toBe("error");
    expect(slugDiag?.line).toBe(2);

    expect(iconDiag).toBeDefined();
    expect(iconDiag?.severity).toBe("warn");
    expect(iconDiag?.message).toContain("nonexistent-icon");
  });

  it("warns when declared entry or tests files are missing from projectFiles", () => {
    const text = JSON.stringify(
      createValidManifest({
        entry: "missing.atl",
        modules: ["lib/gone.atl"],
        tests: ["tests/missing.json"],
      }),
      null,
      2,
    );
    const diagnostics = validateManifestText(text, ["manifest.json", "main.atl"]);

    expect(diagnostics.some((d) => d.code === "MISSING_ENTRY" && d.message.includes("missing.atl"))).toBe(true);
    expect(diagnostics.some((d) => d.code === "MISSING_MODULE" && d.message.includes("lib/gone.atl"))).toBe(true);
    expect(diagnostics.some((d) => d.code === "MISSING_TEST" && d.message.includes("tests/missing.json"))).toBe(true);
  });
});
