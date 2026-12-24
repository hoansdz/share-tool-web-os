import { describe, expect, it } from "vitest";
import { checkAutolangSyntaxAndTypes } from "./autolang-check";
import { buildProjectManifest, hasLegacyAutolangApi, PROJECT_TEMPLATES, validateProjectFiles } from "./templates";

const BASE_MANIFEST = {
  id: "sample-app",
  name: "Sample App",
  version: "1.0.0",
  author: { name: "Test" },
  permissions: { ui: true, notifications: true },
  limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
  ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
};

function manifestFile(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...BASE_MANIFEST, ...overrides });
}

describe("buildProjectManifest", () => {
  it("defaults version and allowed origins when omitted", () => {
    const manifest = buildProjectManifest({ id: "demo-app", name: "Demo", engine: "quickjs" });
    expect(manifest.version).toBe("1.0.0");
    expect(manifest.permissions.net?.allowedOrigins).toEqual(["https://api.demo.local"]);
  });

  it("keeps a custom version and network origins", () => {
    const manifest = buildProjectManifest({
      id: "demo-app",
      name: "Demo",
      version: "2.1.0-beta",
      engine: "autolang",
      netOrigins: ["https://api.example.com", "https://cdn.example.com"],
    });
    expect(manifest.version).toBe("2.1.0-beta");
    expect(manifest.permissions.net?.allowedOrigins).toEqual([
      "https://api.example.com",
      "https://cdn.example.com",
    ]);
  });
});

describe("validateProjectFiles", () => {
  it("reports a missing manifest", () => {
    const issues = validateProjectFiles({});
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ id: "manifest-missing", severity: "error", file: "manifest.json" });
  });

  it("reports invalid manifest JSON", () => {
    const issues = validateProjectFiles({ "manifest.json": "{not json" });
    expect(issues[0]).toMatchObject({ id: "manifest-invalid", severity: "error", file: "manifest.json" });
  });

  it("reports a missing entry file declared by the manifest", () => {
    const issues = validateProjectFiles({
      "manifest.json": manifestFile({ engine: "quickjs", entry: "main.js" }),
      "other.js": "const x = 1;",
    });
    expect(issues.some((issue) => issue.id === "entry-missing" && issue.file === "manifest.json")).toBe(true);
  });

  it("reports missing Autolang @import modules", () => {
    const issues = validateProjectFiles({
      "manifest.json": manifestFile({ engine: "autolang", entry: "main.atl" }),
      "main.atl": '@import("lib/missing")\nclass X extends Application {}\n',
    });
    const missing = issues.find((issue) => issue.id === "atl-missing-main.atl-lib/missing");
    expect(missing).toMatchObject({ severity: "error", file: "main.atl" });
    expect(missing?.message).toContain("lib/missing.atl");
  });

  it("warns when an Application subclass lacks constructor() and onBuild()", () => {
    const issues = validateProjectFiles({
      "manifest.json": manifestFile({ engine: "autolang", entry: "main.atl" }),
      "main.atl": "class Root extends Application {\n  fun helper() {}\n}\n",
    });
    expect(issues.some((issue) => issue.id === "atl-constructor-main.atl" && issue.severity === "error")).toBe(true);
    expect(issues.some((issue) => issue.id === "atl-onbuild-main.atl" && issue.severity === "warn")).toBe(true);
  });

  it("accepts os/notify in a schedule but not in the app itself", () => {
    const issues = validateProjectFiles({
      "manifest.json": manifestFile({ engine: "autolang", entry: "main.atl" }),
      "main.atl": '@import("os/notify")\nclass X extends Application {}\n',
      "schedule/remind.atl": '@import("os/notify")\n',
    });
    expect(issues.filter((issue) => issue.id.startsWith("atl-missing-")).map((issue) => issue.file)).toEqual([
      "main.atl",
    ]);
  });

  it("reports missing QuickJS require() modules", () => {
    const issues = validateProjectFiles({
      "manifest.json": manifestFile({ engine: "quickjs", entry: "main.js" }),
      "main.js": 'const helper = require("./lib/helper");\n',
      "lib/other.js": "exports.x = 1;",
    });
    expect(issues.some((issue) => issue.id === "js-missing-main.js-./lib/helper" && issue.severity === "error")).toBe(
      true,
    );
  });

  it("resolves require() relative to the importing file", () => {
    const issues = validateProjectFiles({
      "manifest.json": manifestFile({ engine: "quickjs", entry: "main.js" }),
      "main.js": 'const helper = require("./lib/helper");\n',
      "lib/helper.js": 'exports.api = require("./api");\n',
      "lib/api.js": "exports.get = () => 1;",
    });
    expect(issues).toEqual([]);
  });

  it("accepts a valid Autolang project", () => {
    const issues = validateProjectFiles({
      "manifest.json": manifestFile({ engine: "autolang", entry: "main.atl" }),
      "main.atl": '@import("lib/storage")\nclass Root extends Application {\n  constructor() { super() }\n  fun onBuild(): Widget { return Column([]) }\n}\n',
      "lib/storage.atl": "fun helper(): String { return \"ok\" }",
    });
    expect(issues).toEqual([]);
  });

  it("detects legacy Autolang syntax cleanly and reports false on standardized templates", () => {
    expect(hasLegacyAutolangApi('val v = os_state_get("k")')).toBe(true);
    expect(hasLegacyAutolangApi('val v = os.fs.readText("a.txt")')).toBe(true);
    expect(hasLegacyAutolangApi('Button("X", onClick = {}, tone = "ghost")')).toBe(true);
    for (const tpl of PROJECT_TEMPLATES) {
      if (tpl.engine !== "autolang") continue;
      const entrySource = tpl.files[tpl.entry] ?? "";
      expect(hasLegacyAutolangApi(entrySource, tpl.files)).toBe(false);
    }
  });
});

describe("blank Studio template", () => {
  it("is the first template and the default selection", () => {
    expect(PROJECT_TEMPLATES[0]).toMatchObject({ id: "blank-app", name: "Ứng dụng trống", engine: "autolang" });
  });

  it("compiles with the real Autolang compiler and has no errors", async () => {
    const tpl = PROJECT_TEMPLATES.find((item) => item.id === "blank-app");
    if (!tpl) throw new Error("missing blank-app template");
    const diagnostics = await checkAutolangSyntaxAndTypes({ entryFile: tpl.entry, files: tpl.files });
    expect(diagnostics.filter((item) => item.severity === "error")).toEqual([]);
  }, 30_000);
});
