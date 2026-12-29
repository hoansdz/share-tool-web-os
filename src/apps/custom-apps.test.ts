import { uiApi } from "@/runtime/api/ui-api";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createEditorChanges } from "@/runtime/shell/editor-changes";
import { describe, expect, it, vi } from "vitest";
import type { HostAPI } from "@/runtime/contracts/host-api";
import { parseManifest } from "@/runtime/contracts/manifest";
import { validateUiJson } from "@/runtime/contracts/ui";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { QuickJSEngineAdapter } from "@/runtime/worker/engine/quickjs/QuickJSEngineAdapter";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import { buildProjectManifest, PROJECT_TEMPLATES, validateProjectFiles, seedStarterApp } from "@/apps/native/studio/templates";
import { isBuiltInDefaultApp } from "@/apps/registry";
import { clearAppSchedulesForApp, processDueAppSchedules, upsertAppSchedule } from "@/lib/app-scheduler";
import { CUSTOM_APPS_DIR, saveCustomApp, loadCustomApp, listProjectTree, readProjectFiles, readProjectFilesWithDrafts, removeCustomApp } from "./custom-apps";

function recursiveWorkspace(current: string) {
  return current.slice(0, current.indexOf("    fun buildFolderTree")) + `    fun buildFolderTree(dir: String, depth: Int): String[] {
        if (depth > 3) { return [] }
        val entries = OsFs.listEntries(dir)
        var out: String[] = []
        var i: Int = 0
        while (i < entries.size()) {
            val entry = entries[i]
            val entryPath = entry.path
            val entryKind = entry.kind
            val name = OsPath.basename(entryPath)
            if (entryKind == "dir") {
                val subNodes = this.buildFolderTree(entryPath, depth + 1)
                out.add(TreeNode(entryPath, name, subNodes, TreeNodeKind.DIR, depth == 0))
            } else {
                val ext = OsPath.ext(entryPath)
                val badge = if (ext != "") ext else "txt"
                val emptyChildren: String[] = []
                out.add(TreeNode(entryPath, name, emptyChildren, TreeNodeKind.FILE, false, badge))
            }
            i = i + 1
        }
        return out
    }
}
`;
}

function createHarness() {
  let schemaJson = "";
  let currentEvent: { type: string; nodeId: string; value?: string } | null = null;
  let launchFile = "";
  let clipboardText = "";
  const schedules = new Map<string, { id: string; title: string; triggerAtMs: number; repeatMinutes: number; message: string }>();
  const state = new Map<string, string>();
  const dataFiles = new Map<string, string>();
  const files = new Map<string, string>([
    ["README.md", "# WebOS\nHello"],
    ["Documents/chao-mung.md", "# Sổ tay\nNội dung"],
  ]);

  const host: HostAPI = {
    notify: () => undefined,
    log: () => undefined,
    app: { launchFile: () => launchFile },
    ui: {
      render: (json) => {
        schemaJson = json;
      },
      hasEvent: () => (currentEvent ? 1 : 0),
      eventType: () => currentEvent?.type ?? "",
      eventNode: () => currentEvent?.nodeId ?? "",
      eventValue: () => currentEvent?.value ?? "",
    },
    state: {
      get: (key) => state.get(key) ?? "",
      set: (key, value) => void state.set(key, value),
      remove: (key) => void state.delete(key),
      clear: () => state.clear(),
    },
    data: {
      exists: (p) => (dataFiles.has(p) ? 1 : 0),
      list: (dir) =>
        JSON.stringify(
          [...dataFiles.keys()]
            .filter((k) => !dir || k.startsWith(`${dir}/`))
            .map((path) => ({ path, kind: "file", size: dataFiles.get(path)?.length ?? 0, updatedAt: 1 })),
        ),
      remove: (p) => (dataFiles.delete(p) ? 1 : 0),
      readText: (p) => {
        const val = dataFiles.get(p);
        if (val === undefined) throw new Error(`missing data: ${p}`);
        return val;
      },
      writeText: (p, d) => void dataFiles.set(p, d),
      mkdir: () => 1,
      stat: (p) => (dataFiles.has(p) ? JSON.stringify({ path: p, kind: "file" }) : ""),
    },
    fs: {
      open: () => 1,
      read: () => "",
      write: () => undefined,
      flush: () => undefined,
      close: () => undefined,
      exists: (p) => (files.has(p) ? 1 : 0),
      list: (dir) =>
        JSON.stringify(
          [...files.keys()]
            .filter((k) => !dir || k.startsWith(`${dir}/`))
            .map((path) => ({ path, kind: "file", size: files.get(path)?.length ?? 0, updatedAt: 1 })),
        ),
      remove: (p) => (files.delete(p) ? 1 : 0),
      readText: (p) => {
        const val = files.get(p);
        if (val === undefined) throw new Error(`missing: ${p}`);
        return val;
      },
      writeText: (p, d) => void files.set(p, d),
      mkdir: () => 1,
      stat: (p) => (files.has(p) ? JSON.stringify({ path: p, kind: "file" }) : ""),
    },
    clipboard: {
      get: () => clipboardText,
      set: (value) => {
        clipboardText = value;
      },
    },
    env: { profileJson: () => '{"platform":"WebOS"}' },
    net: { fetchJson: () => '{"ok":true,"status":200}' },
    json: { escape: (v) => JSON.stringify(v).slice(1, -1) },
    schedule: {
      set: (id, title, triggerAtMs, repeatMinutes, message) => {
        schedules.set(id, { id, title, triggerAtMs, repeatMinutes, message });
      },
      cancel: (id) => {
        schedules.delete(id);
      },
    },
  };

  return {
    host,
    schema: () => schemaJson,
    dataFiles,
    files,
    schedules,
    setLaunchFile: (path: string) => {
      launchFile = path;
    },
    setEvent: (evt: { type: string; nodeId: string; value?: string } | null) => {
      currentEvent = evt;
    },
  };
}

describe("shipped Autolang / QuickJS apps and custom app storage", () => {
  it.each(["calculator", "markdown-preview", "focus-clock"])(
    "runs Autolang App Studio template %s and produces a valid UI schema",
    async (appId) => {
      const tpl = PROJECT_TEMPLATES.find((item) => item.id === appId);
      if (!tpl) throw new Error(`missing template ${appId}`);
      expect(tpl.supportsMobile).toBe(true);
      expect(tpl.engine).toBe("autolang");
      expect(tpl.author).toBe("WebOS Admin");

      const manifest = buildProjectManifest({
        id: tpl.id,
        name: tpl.name,
        authorName: tpl.author,
        engine: tpl.engine,
        entry: tpl.entry,
        description: tpl.description,
        fsPaths: tpl.fsPaths,
        multiInstance: tpl.multiInstance,
        supportsMobile: tpl.supportsMobile,
        mode: tpl.mode,
        terminal: tpl.terminal,
        fileAssociations: tpl.fileAssociations,
        ui: tpl.ui,
      });
      expect(manifest.supportsMobile).toBe(true);

      const fullFiles = {
        "manifest.json": JSON.stringify(manifest, null, 2),
        ...tpl.files,
      };
      expect(validateProjectFiles(fullFiles)).toEqual([]);
      const diags = await checkAutolangSyntaxAndTypes({
        entryFile: manifest.entry,
        files: tpl.files,
      });
      expect(diags).toEqual([]);

      const modules: Record<string, string> = {};
      for (const [k, v] of Object.entries(tpl.files)) {
        if (k !== manifest.entry) modules[k] = v;
      }

      const harness = createHarness();
      const engine = new AutolangEngineAdapter({
        instanceId: `test-${appId}`,
        manifest,
        source: tpl.files[manifest.entry],
        modules,
        host: harness.host,
        setEvent: () => undefined,
      });

      try {
        const init = await engine.init();
        expect(init.error).toBeUndefined();
        expect(init.ok).toBe(true);
        const result = await engine.run();
        expect(result.error).toBeUndefined();
        expect(result.ok).toBe(true);
        const validated = validateUiJson(harness.schema());
        expect(validated.ok).toBe(true);
      } finally {
        engine.destroy();
      }
    },
    30_000,
  );

  it(
    "runs the shipped data-explorer QuickJS app and produces a valid UI schema",
    async () => {
      const appId = "data-explorer";
      const manifest = parseManifest(
        JSON.parse(readFileSync(resolve(process.cwd(), `public/apps/${appId}/manifest.json`), "utf8")),
        appId,
      );
      const source = readFileSync(resolve(process.cwd(), `public/apps/${appId}/${manifest.entry}`), "utf8");
      const harness = createHarness();
      const engine = new QuickJSEngineAdapter({
        instanceId: `test-${appId}`,
        manifest,
        source,
        host: harness.host,
        setEvent: () => undefined,
      });

      try {
        const init = await engine.init();
        expect(init.ok).toBe(true);
        const result = await engine.run();
        expect(result.error).toBeUndefined();
        expect(result.ok).toBe(true);
        const validated = validateUiJson(harness.schema());
        expect(validated.ok).toBe(true);
      } finally {
        engine.destroy();
      }
    },
    30_000,
  );

  it("saves, loads and removes custom apps in ~/Apps", async () => {
    const saved = await saveCustomApp(
      {
        id: "demo-custom",
        name: "Demo Custom",
        version: "1.0.0",
        author: { name: "Test" },
        engine: "quickjs",
        entry: "main.js",
        permissions: { ui: true, notifications: true },
        limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3000 },
        ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
      },
      'Render(Title("Demo"));',
    );
    expect(saved.id).toBe("demo-custom");

    const loaded = await loadCustomApp("demo-custom");
    expect(loaded?.manifest.name).toBe("Demo Custom");
    expect(loaded?.source).toContain("Demo");

    await removeCustomApp("demo-custom");
    expect(await loadCustomApp("demo-custom")).toBeNull();
  });

  it("opens the file specified by launchFile inside the markdown-preview template", async () => {
    const tpl = PROJECT_TEMPLATES.find((item) => item.id === "markdown-preview");
    if (!tpl) throw new Error("missing markdown-preview template");
    const manifest = buildProjectManifest({
      id: tpl.id,
      name: tpl.name,
      authorName: tpl.author,
      engine: tpl.engine,
      entry: tpl.entry,
      description: tpl.description,
      fsPaths: tpl.fsPaths,
      multiInstance: tpl.multiInstance,
      supportsMobile: tpl.supportsMobile,
      fileAssociations: tpl.fileAssociations,
      ui: tpl.ui,
    });
    const modules: Record<string, string> = {};
    for (const [k, v] of Object.entries(tpl.files)) {
      if (k !== manifest.entry) modules[k] = v;
    }
    const harness = createHarness();
    harness.setLaunchFile("Documents/chao-mung.md");
    const engine = new AutolangEngineAdapter({
      instanceId: "test-md-launch",
      manifest,
      source: tpl.files[manifest.entry],
      modules,
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const init = await engine.init();
      expect(init.error).toBeUndefined();
      expect(init.ok).toBe(true);
      const result = await engine.run();
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      expect(harness.schema()).toContain("Sổ tay");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("saves multi-file project trees and runs QuickJS modules via require()", async () => {
    const manifest = {
      id: "multi-js",
      name: "Multi JS",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "quickjs" as const,
      entry: "main.js",
      permissions: { ui: true, notifications: true },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3000 },
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    };

    await saveCustomApp(manifest, 'const ui = require("./lib/view"); Render(Title(ui.heading()));', {
      "lib/view.js": 'const meta = require("../data/meta.json"); exports.heading = () => meta.title;',
      "data/meta.json": '{"title":"Multi JS Ready"}',
    });

    const loaded = await loadCustomApp("multi-js");
    expect(loaded?.modules?.["lib/view.js"]).toContain("meta.title");
    expect(loaded?.modules?.["data/meta.json"]).toContain("Multi JS Ready");

    // What Build and Schedule deploy read: files on disk plus unsaved editor text.
    const files = await readProjectFilesWithDrafts("multi-js", {
      [`${CUSTOM_APPS_DIR}/multi-js/data/meta.json`]: '{"title":"Draft"}',
      [`${CUSTOM_APPS_DIR}/multi-js-other/main.js`]: "not this project",
    });
    expect(files["data/meta.json"]).toBe('{"title":"Draft"}');
    expect(files["lib/view.js"]).toContain("meta.title");
    expect(Object.keys(files).sort()).toEqual(["data/meta.json", "lib/view.js", "main.js", "manifest.json"]);
    await expect(readProjectFiles(`${CUSTOM_APPS_DIR}/multi-js`)).rejects.toThrow("Mã ứng dụng không hợp lệ");

    const tree = await listProjectTree("multi-js");
    expect(tree.some((node) => node.kind === "dir" && node.name === "lib")).toBe(true);

    const harness = createHarness();
    const engine = new QuickJSEngineAdapter({
      instanceId: "test-multi-js",
      manifest: loaded!.manifest,
      source: loaded!.source,
      modules: loaded!.modules,
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      await engine.init();
      const result = await engine.run();
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      expect(harness.schema()).toContain("Multi JS Ready");
    } finally {
      engine.destroy();
      await removeCustomApp("multi-js");
    }
  }, 30_000);

  it("runs multi-file Autolang projects via @import()", async () => {
    const manifest = parseManifest({
      id: "multi-atl",
      name: "Multi ATL",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "autolang",
      entry: "main.atl",
      permissions: { ui: true, notifications: true },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    });

    const harness = createHarness();
    const engine = new AutolangEngineAdapter({
      instanceId: "test-multi-atl",
      manifest,
      source: '@import("lib/text")\nRender(Title(formatHeading("Modular")))',
      modules: {
        "lib/text.atl": 'fun formatHeading(s: String): String { return "[Project] " + s }',
      },
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const init = await engine.init();
      expect(init.error).toBeUndefined();
      expect(init.ok).toBe(true);
      const result = await engine.run();
      expect(result.ok).toBe(true);
      expect(harness.schema()).toContain("[Project] Modular");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("detects missing module imports and entry files in Studio diagnostics", () => {
    const issues = validateProjectFiles({
      "manifest.json": JSON.stringify({
        id: "broken-proj",
        name: "Broken",
        version: "1.0.0",
        author: { name: "Test" },
        engine: "quickjs",
        entry: "main.js",
        permissions: { ui: true, notifications: true },
        limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3000 },
        ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
      }),
      "main.js": 'const x = require("./lib/missing");',
    });
    expect(issues.some((d) => d.id === "js-missing-main.js-./lib/missing")).toBe(true);
  });

  it("defaults manifest entry to main.atl or main.js when omitted", () => {
    const base = {
      id: "default-entry",
      name: "Default Entry",
      version: "1.0.0",
      author: { name: "Test" },
      permissions: { ui: true, notifications: true },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3000 },
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    };
    expect(parseManifest({ ...base, engine: "autolang" }).entry).toBe("main.atl");
    expect(parseManifest({ ...base, engine: "quickjs" }).entry).toBe("main.js");
  });

  it("auto-boots class App extends Application in QuickJS and Autolang", async () => {
    const jsManifest = parseManifest({
      id: "class-js",
      name: "Class JS",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "quickjs",
      permissions: { ui: true, notifications: true },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3000 },
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    });
    const jsHarness = createHarness();
    const jsEngine = new QuickJSEngineAdapter({
      instanceId: "test-class-js",
      manifest: jsManifest,
      source: `
        class App extends Application {
          onCreate() {
            os.state.set("label", "created");
          }
          onBuild() {
            return Column([
              Title(os.state.get("label")),
              Button("Go", () => os.state.set("label", "clicked")),
            ]);
          }
        }
      `,
      host: jsHarness.host,
      setEvent: (evt) => jsHarness.setEvent(evt),
    });

    try {
      await jsEngine.init();
      const r1 = await jsEngine.run();
      expect(r1.ok).toBe(true);
      expect(jsHarness.schema()).toContain("created");

      const r2 = await jsEngine.dispatchEvent({ type: "click", nodeId: "__w_0", seq: 1 });
      expect(r2.ok).toBe(true);
      expect(jsHarness.schema()).toContain("clicked");
    } finally {
      jsEngine.destroy();
    }

    const atlManifest = parseManifest({
      id: "class-atl",
      name: "Class ATL",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "autolang",
      permissions: { ui: true, notifications: true },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    });
    const atlHarness = createHarness();
    const atlEngine = new AutolangEngineAdapter({
      instanceId: "test-class-atl",
      manifest: atlManifest,
      source: `
        class App extends Application {
            var label: String = ""
            constructor() {
                super()
                this.label = OsState.get("label")
            }
            @override
            fun onCreate() {
                this.label = "atl-created"
                OsState.set("label", this.label)
            }
            @override
            fun onBuild(): Widget {
                val badges = ["one", "two"].map { item -> Badge(item, Tone.INFO) }
                return Column([
                    Title(this.label),
                    Button("Go") {
                        this.label = "atl-clicked"
                        OsState.set("label", this.label)
                    },
                    Input("Draft", this.label) { next ->
                        this.label = "atl-changed:" + next
                        OsState.set("label", this.label)
                    },
                    Button("Save") {
                        OsState.set("saved", "1")
                    },
                    Row(badges)
                ])
            }
        }
      `,
      host: atlHarness.host,
      setEvent: (evt) => atlHarness.setEvent(evt),
    });

    try {
      const init = await atlEngine.init();
      expect(init.error).toBeUndefined();
      expect(init.ok).toBe(true);
      const r1 = await atlEngine.run();
      expect(r1.ok).toBe(true);
      expect(atlHarness.schema()).toContain("atl-created");

      const r2 = await atlEngine.dispatchEvent({ type: "click", nodeId: "__w_0", seq: 1 });
      expect(r2.ok).toBe(true);
      expect(atlHarness.schema()).toContain("atl-clicked");

      const r3 = await atlEngine.dispatchEvent({ type: "change", nodeId: "__w_1", value: "abc", seq: 2 });
      expect(r3.ok).toBe(true);
      expect(atlHarness.schema()).toContain("atl-changed:abc");

      const r4 = await atlEngine.dispatchEvent({ type: "click", nodeId: "__w_2", seq: 3 });
      expect(r4.ok).toBe(true);
      expect(atlHarness.host.state.get("saved")).toBe("1");
    } finally {
      atlEngine.destroy();
    }
  }, 30_000);

  it("commits Notepad++ edits before switching tabs without replaying them in another document", () => {
    vi.useFakeTimers();
    try {
      const pending = createEditorChanges();
      const events: string[] = [];
      const queue = (window: string, text: string) =>
        pending.schedule(window, "editor", () => { events.push(text); }, 80);
      const cancel = queue("first", "partial");
      cancel();
      queue("first", "latest");
      queue("second", "other window");
      vi.advanceTimersByTime(20);
      pending.flush("first");
      events.push("switch tab");
      expect(events).toEqual(["latest", "switch tab"]);
      vi.advanceTimersByTime(100);
      expect(events).toEqual(["latest", "switch tab", "other window"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("upgrades only released Notepad++ workspaces and preserves local changes", async () => {
    const tpl = PROJECT_TEMPLATES.find(t => t.id === "notepad-pro")!;
    const manifest = buildProjectManifest({ ...tpl, authorName: tpl.author });
    const path = "lib/workspace.atl";
    const current = tpl.files[path];
    const released = readFileSync("src/apps/__fixtures__/notepad-workspace-released.atl", "utf8").replace(/\r\n/g, "\n");
    try {
      for (const original of [released, recursiveWorkspace(released)]) for (const suffix of ["", "// local edits"]) {
        await saveCustomApp(manifest, tpl.files[tpl.entry], { [path]: original + suffix });
        await seedStarterApp(tpl.id);
        const loaded = await loadCustomApp(tpl.id);
        expect(loaded?.modules?.[path]).toBe(suffix ? original + suffix : current);
      }
    } finally {
      await removeCustomApp(tpl.id);
    }
  });

  it.each([
    { recursive: false, name: "launches Notepad++ from the desktop with a populated home and valid JSON" },
    ...(process.env.WEBOS_REPRO_RECURSIVE_TREE === "1" ? [{ recursive: true, name: "compiler recursive tree reproduction" }] : []),
  ])("$name", async ({ recursive }) => {
    const tpl = PROJECT_TEMPLATES.find(t => t.id === "notepad-pro")!;
    const manifest = buildProjectManifest({ ...tpl, authorName: tpl.author });
    let raw = "";
    const host = new WorkerHostAPI({ manifest, instanceId: "desktop", userId: "test-user",
      post(message) { if (message.kind === "ui.render") raw = message.schemaJson; },
    });
    await host.init();
    const seed = '# WebOS\nChào mừng tới "WebOS"\n- **Notepad++** mở tệp.';
    host.fs.writeText("README.md", seed);
    for (const app of PROJECT_TEMPLATES) {
      host.fs.writeText(`Apps/${app.id}/manifest.json`, "{}");
      for (const k of Object.keys(app.files)) host.fs.writeText(`Apps/${app.id}/${k}`, "test");
    }
    const modules = { ...tpl.files };
    if (recursive) modules["lib/workspace.atl"] = recursiveWorkspace(modules["lib/workspace.atl"]).replace("OsFs.listEntries(", "OsFs.list(");
    const probe = recursive ? vi.spyOn(uiApi, "treeNode") : null;
    const engine = new AutolangEngineAdapter({ manifest, instanceId: "desktop", host,
      source: tpl.files[tpl.entry], modules, setEvent: e => host.setEvent(e) });
    try {
      expect((await engine.init()).error).toBeUndefined();
      for (const count of [10, 55, 120, 300, 600]) {
        for (let n = 0; n < count; n++) host.fs.writeText(`Documents/group-${n%10}/example-${n}.txt`, "txt");
        raw = "";
        probe?.mockClear();
        const run = await engine.run();
        if (probe) {
          const emitted = new Set<string>();
          for (const [idx,call] of probe.mock.calls.entries()) {
            const children = call[2] ?? [];
            for (const [position,child] of children.entries()) {
              if (!emitted.has(child)) {
                throw new Error("TreeNode #" + idx + ", parent=" + call[0] + ", child=" + position +
                  ": value was not returned by any earlier TreeNode; prefix=" + JSON.stringify(String(child).slice(0,90)));
              }
            }
            emitted.add(probe.mock.results[idx].value);
          }
        }
        expect(run.error, `Extra files: ${count}, UI length: ${raw.length}`).toBeUndefined();
        const ui = validateUiJson(raw);
        if (!ui.ok) throw new Error(`${count} files, ${raw.length} chars: ${ui.error} ${raw.slice(-90)}`);
        expect(raw).toContain(JSON.stringify(seed));
        expect(raw).toContain(`Documents/group-${(count - 1) % 10}/example-${count - 1}.txt`);
        expect(raw).toContain("Apps/notepad-pro/lib/workspace.atl");
      }
    } finally { probe?.mockRestore(); engine.destroy(); }
  }, 30_000);

  it("runs the full Notepad++ Studio multi-file Autolang project including format, edit and search", async () => {
    const tpl = PROJECT_TEMPLATES.find((item) => item.id === "notepad-pro");
    if (!tpl) throw new Error("missing notepad-pro template");
    expect(tpl.engine).toBe("autolang");
    expect(tpl.author).toBe("WebOS Admin");

    const manifest = buildProjectManifest({
      id: tpl.id,
      name: tpl.name,
      authorName: tpl.author,
      engine: tpl.engine,
      entry: tpl.entry,
      description: tpl.description,
      fsPaths: tpl.fsPaths,
      multiInstance: tpl.multiInstance,
      supportsMobile: tpl.supportsMobile,
      fileAssociations: tpl.fileAssociations,
      ui: tpl.ui,
    });

    const fullFiles = {
      "manifest.json": JSON.stringify(manifest, null, 2),
      ...tpl.files,
    };
    expect(validateProjectFiles(fullFiles)).toEqual([]);
    const diags = await checkAutolangSyntaxAndTypes({
      entryFile: manifest.entry,
      files: tpl.files,
    });
    expect(diags).toEqual([]);

    const entrySource = tpl.files[manifest.entry];
    const modules: Record<string, string> = {};
    for (const [k, v] of Object.entries(tpl.files)) {
      if (k !== manifest.entry) modules[k] = v;
    }

    let schema = "";
    const host = new WorkerHostAPI({
      instanceId: "test-npp", userId: "test-user", manifest,
      launchPath: "Documents/sample.json",
      post(message) {
        if (message.kind === "ui.render") schema = message.schemaJson;
      },
    });
    await host.init();
    host.fs.writeText("Documents/sample.json", '{"z":2,"a":[1,2]}');
    host.fs.writeText("Apps/example/lib/helper.atl", "fun helper(): Int { return 1 }");

    const engine = new AutolangEngineAdapter({
      instanceId: "test-npp",
      manifest,
      source: entrySource,
      modules,
      host,
      setEvent: (evt) => host.setEvent(evt),
    });

    try {
      const init = await engine.init();
      expect(init.error).toBeUndefined();
      expect(init.ok).toBe(true);
      const firstRun = await engine.run();
      expect(firstRun.error).toBeUndefined();
      expect(firstRun.ok).toBe(true);

      const initialSchema = validateUiJson(schema);
      if (!initialSchema.ok) throw new Error(initialSchema.error);
      expect(schema).toContain("sample.json");

      const findNode = (node: ReturnType<typeof validateUiJson> extends infer T ? (T extends { ok: true; schema: infer S } ? S extends { root: infer N } ? N : never : never) : never, pred: (n: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
        const rec = node as unknown as Record<string, unknown>;
        if (pred(rec)) return rec;
        for (const group of [rec.children, rec.footer]) {
          if (!Array.isArray(group)) continue;
          for (const ch of group) {
            const hit = findNode(ch as never, pred);
            if (hit) return hit;
          }
        }
        if (rec.first) {
          const hit = findNode(rec.first as never, pred);
          if (hit) return hit;
        }
        if (rec.second) {
          const hit = findNode(rec.second as never, pred);
          if (hit) return hit;
        }
        if (rec.content) {
          const hit = findNode(rec.content as never, pred);
          if (hit) return hit;
        }
        return null;
      };

      const formatBtn = findNode(initialSchema.schema.root, (n) => n.type === "button" && n.label === "Format");
      const saveBtn = findNode(initialSchema.schema.root, (n) => n.type === "button" && n.label === "Lưu");
      if (!formatBtn || typeof formatBtn.id !== "string") throw new Error("missing Format button");
      if (!saveBtn || typeof saveBtn.id !== "string") throw new Error("missing Lưu button");

      const formatRun = await engine.dispatchEvent({ type: "click", nodeId: formatBtn.id, seq: 1 });
      expect(formatRun.error).toBeUndefined();
      expect(formatRun.ok).toBe(true);
      expect(schema).toContain('  \\"a\\": [');

      const saveRun = await engine.dispatchEvent({ type: "click", nodeId: saveBtn.id, seq: 2 });
      expect(saveRun.error).toBeUndefined();
      expect(saveRun.ok).toBe(true);
      expect(host.fs.readText("Documents/sample.json")).toContain('  "a": [');
      let seq = 2;
      const widget = (type: string, label?: string) => {
        const ui = validateUiJson(schema);
        if (!ui.ok) throw new Error(ui.error);
        const node = findNode(ui.schema.root, n => n.type === type && (!label || n.label === label));
        if (!node) throw new Error(`Missing ${type} ${label ?? ""}`);
        return node;
      };
      const interact = async (node: Record<string, unknown>, value?: string) => {
        if (typeof node.id !== "string") throw new Error("Missing widget id");
        schema = "";
        const result = await engine.dispatchEvent({
          type: value === undefined ? "click" : "change", nodeId: node.id, value, seq: ++seq,
        });
        expect(result.error).toBeUndefined();
        expect(result.ok).toBe(true);
        expect(schema).not.toBe("");
      };
      expect(JSON.stringify(widget("tree").nodes)).toContain("Apps/example/lib/helper.atl");
      const edited = '{"title":"Chào WebOS WebOS"}';
      await interact(widget("codeeditor"), edited);
      expect(widget("codeeditor").value).toBe(edited);
      expect(schema).toContain("Chưa lưu");
      await interact(widget("button", "Tìm & Thay"));
      expect(widget("modal").open).toBe(true);
      await interact(widget("input", "Từ khóa tìm"), "WebOS");
      expect(schema).toContain("Tìm thấy 2 kết quả");
      await interact(widget("input", "Thay thế bằng"), "bạn");
      await interact(widget("button", "Thay thế tất cả"));
      const replaced = '{"title":"Chào bạn bạn"}';
      expect(widget("codeeditor").value).toBe(replaced);
      await interact(widget("button", "Đóng"));
      expect(widget("modal").open).toBe(false);
      await interact(widget("button", "Lưu"));
      expect(host.fs.readText("Documents/sample.json")).toBe(replaced);
      await interact(widget("button", "Mới"));
      expect(widget("codeeditor").value).toBe("");
      await interact(widget("codeeditor"), "Nháp tab hai");
      const tabs = widget("tabs").tabs as { id: string }[];
      expect(tabs).toHaveLength(2);
      await interact(tabs[0]);
      expect(widget("codeeditor").value).toBe(replaced);
      await interact(tabs[1]);
      expect(widget("codeeditor").value).toBe("Nháp tab hai");

      for (let i = 0; i < 201; i++) host.fs.writeText(`Documents/many/file-${i}.txt`, "x");
      await interact(widget("button", "Lưu"));
      expect(widget("codeeditor").value).toBe("Nháp tab hai");
      expect(JSON.stringify(widget("tree").nodes)).toContain("Documents/many/file-0.txt");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("runs standardized onBuild(): Widget in Autolang and QuickJS and persists AppData", async () => {
    const atlTpl = PROJECT_TEMPLATES.find((item) => item.id === "autolang-project");
    if (!atlTpl) throw new Error("missing autolang-project template");

    const atlManifest = buildProjectManifest({
      id: atlTpl.id,
      name: atlTpl.name,
      engine: atlTpl.engine,
      entry: atlTpl.entry,
      fsPaths: atlTpl.fsPaths,
    });
    const atlModules: Record<string, string> = {};
    for (const [k, v] of Object.entries(atlTpl.files)) {
      if (k !== atlManifest.entry) atlModules[k] = v;
    }

    const atlHarness = createHarness();
    const atlEngine = new AutolangEngineAdapter({
      instanceId: "test-onbuild-atl",
      manifest: atlManifest,
      source: atlTpl.files[atlManifest.entry],
      modules: atlModules,
      host: atlHarness.host,
      setEvent: (evt) => atlHarness.setEvent(evt),
    });

    try {
      const init = await atlEngine.init();
      expect(init.error).toBeUndefined();
      expect(init.ok).toBe(true);

      const first = await atlEngine.run();
      expect(first.error).toBeUndefined();
      expect(first.ok).toBe(true);
      expect(validateUiJson(atlHarness.schema()).ok).toBe(true);
      expect(atlHarness.schema()).toContain("Ghi chú Dự án Autolang");

      const typed = await atlEngine.dispatchEvent({ type: "change", nodeId: "__w_0", value: "Noi dung moi", seq: 1 });
      expect(typed.ok).toBe(true);
      expect(atlHarness.schema()).toContain("Noi dung moi");
    } finally {
      atlEngine.destroy();
    }

    const jsManifest = parseManifest({
      id: "widget-js",
      name: "Widget JS",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "quickjs",
      permissions: { ui: true, notifications: true },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3000 },
      ui: { width: 500, height: 400, minWidth: 300, minHeight: 240 },
    });
    const jsHarness = createHarness();
    const jsEngine = new QuickJSEngineAdapter({
      instanceId: "test-onbuild-js",
      manifest: jsManifest,
      source: `
        class WidgetApp extends Application {
          onCreate() {
            this.status = "created";
          }
          onResize(w, h) {
            this.status = "resized:" + w + "x" + h;
          }
          onBuild() {
            return Scaffold(
              Card("Main", [Text(this.status || os.state.get("s") || "idle")]),
              Toolbar([Button("Ok")]),
              StatusBar(["Ready"])
            );
          }
        }
      `,
      host: jsHarness.host,
      setEvent: (evt) => jsHarness.setEvent(evt),
    });

    try {
      await jsEngine.init();
      const r1 = await jsEngine.run();
      expect(r1.ok).toBe(true);
      expect(validateUiJson(jsHarness.schema()).ok).toBe(true);
      expect(jsHarness.schema()).toContain("created");

      const r2 = await jsEngine.dispatchEvent({
        type: "resize",
        nodeId: "__viewport__",
        value: JSON.stringify({ width: 840, height: 520 }),
        seq: 1,
      });
      expect(r2.ok).toBe(true);
      expect(jsHarness.schema()).toContain("resized:840x520");
    } finally {
      jsEngine.destroy();
    }
  }, 30_000);

  it("compiles and runs the pure Autolang Note & Schedule app created in App Studio", async () => {
    const tpl = PROJECT_TEMPLATES.find((item) => item.id === "note");
    if (!tpl) throw new Error("missing note template");
    expect(tpl.engine).toBe("autolang");
    expect(Object.keys(tpl.files).every((f) => f.endsWith(".atl"))).toBe(true);

    const manifest = buildProjectManifest({
      id: tpl.id,
      name: tpl.name,
      engine: tpl.engine,
      entry: tpl.entry,
      description: tpl.description,
      fsPaths: tpl.fsPaths,
      multiInstance: tpl.multiInstance,
      fileAssociations: tpl.fileAssociations,
      ui: tpl.ui,
    });
    expect(isBuiltInDefaultApp(manifest.id)).toBe(false);
    expect(isBuiltInDefaultApp("files")).toBe(true);

    const fullFiles = {
      "manifest.json": JSON.stringify(manifest, null, 2),
      ...tpl.files,
    };
    expect(validateProjectFiles(fullFiles)).toEqual([]);

    const diags = await checkAutolangSyntaxAndTypes({
      entryFile: manifest.entry,
      files: tpl.files,
    });
    expect(diags).toEqual([]);

    const modules: Record<string, string> = {};
    for (const [k, v] of Object.entries(tpl.files)) {
      if (k !== manifest.entry) modules[k] = v;
    }

    const harness = createHarness();
    const engine = new AutolangEngineAdapter({
      instanceId: "test-note-atl",
      manifest,
      source: tpl.files[manifest.entry],
      modules,
      host: harness.host,
      setEvent: (evt) => harness.setEvent(evt),
    });

    const walkNodes = (
      node: unknown,
      pred: (n: Record<string, unknown>) => boolean,
    ): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      const rec = node as Record<string, unknown>;
      if (pred(rec)) return rec;
      for (const k of ["children", "footer", "sidebarFooter", "trailingActions"]) {
        const arr = rec[k];
        if (Array.isArray(arr)) {
          for (const ch of arr) {
            const hit = walkNodes(ch, pred);
            if (hit) return hit;
          }
        }
      }
      for (const k of ["first", "second", "content", "topBar", "body", "bottomBar"]) {
        if (rec[k]) {
          const hit = walkNodes(rec[k], pred);
          if (hit) return hit;
        }
      }
      return null;
    };

    try {
      const init = await engine.init();
      expect(init.error).toBeUndefined();
      expect(init.ok).toBe(true);

      const first = await engine.run();
      expect(first.error).toBeUndefined();
      expect(first.ok).toBe(true);
      const parsed1 = validateUiJson(harness.schema());
      if (!parsed1.ok) throw new Error(parsed1.error);
      expect(harness.schema()).toContain("Kế hoạch triển khai Edge Function");
      expect(harness.schedules.has("s_1")).toBe(true);

      // Export markdown to ~/Documents/ghi-chu-va-lich.md
      const exportBtn = walkNodes(parsed1.schema.root, (n) => n.type === "button" && n.label === "Xuất ra ~/Documents");
      if (!exportBtn || typeof exportBtn.id !== "string") throw new Error("missing export button");
      const exported = await engine.dispatchEvent({ type: "click", nodeId: exportBtn.id, seq: 1 });
      expect(exported.ok).toBe(true);
      expect(harness.files.get("Documents/ghi-chu-va-lich.md")).toContain("Kế hoạch triển khai Edge Function");

      // Switch to schedule tab via AdaptiveScaffold navigation
      const scaffold = walkNodes(
        parsed1.schema.root,
        (n) =>
          n.type === "adaptivescaffold" &&
          Array.isArray(n.navigation) &&
          n.navigation.some((item) => item && typeof item === "object" && (item as { id?: string }).id === "tab.schedule"),
      );
      if (!scaffold || typeof scaffold.id !== "string") throw new Error("missing schedule nav item");
      const switched = await engine.dispatchEvent({ type: "click", nodeId: scaffold.id, value: "tab.schedule", seq: 2 });
      expect(switched.ok).toBe(true);
      expect(harness.schema()).toContain("Chế độ Lịch");

      const parsedSchedTab = validateUiJson(harness.schema());
      if (!parsedSchedTab.ok) throw new Error(parsedSchedTab.error);
      const openModalBtn = walkNodes(
        parsedSchedTab.schema.root,
        (n) => n.type === "button" && n.label === "+ Tạo tác vụ mới",
      );
      if (!openModalBtn || typeof openModalBtn.id !== "string") throw new Error("missing open task modal button");
      await engine.dispatchEvent({ type: "click", nodeId: openModalBtn.id, value: "", seq: 3 });

      const parsedSched = validateUiJson(harness.schema());
      if (!parsedSched.ok) throw new Error(parsedSched.error);
      const titleInput = walkNodes(
        parsedSched.schema.root,
        (n) => n.type === "input" && n.label === "Tiêu đề nhắc việc",
      );
      if (!titleInput || typeof titleInput.id !== "string") throw new Error("missing schedule title input");
      await engine.dispatchEvent({ type: "change", nodeId: titleInput.id, value: "Họp kiểm thử Autolang", seq: 4 });

      const parsedAfterInput = validateUiJson(harness.schema());
      if (!parsedAfterInput.ok) throw new Error(parsedAfterInput.error);
      const saveSchedBtn = walkNodes(
        parsedAfterInput.schema.root,
        (n) => n.type === "button" && n.label === "Lưu tác vụ",
      );
      if (!saveSchedBtn || typeof saveSchedBtn.id !== "string") throw new Error("missing save schedule button");
      const savedSched = await engine.dispatchEvent({ type: "click", nodeId: saveSchedBtn.id, seq: 5 });
      expect(savedSched.ok).toBe(true);
      expect(harness.schema()).toContain("Họp kiểm thử Autolang");
      expect([...harness.schedules.values()].some((item) => item.title === "Họp kiểm thử Autolang")).toBe(true);

      // Every tab must render as written, without the host having to repair empty or overlong text.
      const tabs = (scaffold.navigation as { id: string }[]).map((item) => item.id);
      expect(tabs.length).toBeGreaterThan(2);
      let seq = 6;
      for (const tab of tabs) {
        await engine.dispatchEvent({ type: "click", nodeId: scaffold.id, value: tab, seq: seq++ });
        const parsed = validateUiJson(harness.schema());
        expect(parsed, tab).toMatchObject({ ok: true });
        expect(parsed.ok && parsed.repairs, tab).toBeUndefined();
      }
    } finally {
      engine.destroy();
    }
  }, 40_000);

  it("fires due one-shot and recurring schedules cleanly", () => {
    const userId = "sched-test-user";
    clearAppSchedulesForApp(userId, "note");
    const base = 1_700_000_000_000;
    upsertAppSchedule({
      userId,
      appId: "note",
      appName: "Lịch & Tự động hóa",
      id: "once-1",
      title: "Một lần",
      message: "",
      triggerAtMs: base,
      repeatMinutes: 0,
    });
    upsertAppSchedule({
      userId,
      appId: "note",
      appName: "Lịch & Tự động hóa",
      id: "repeat-1",
      title: "Lặp lại",
      message: "Nhắc định kỳ",
      triggerAtMs: base,
      repeatMinutes: 60,
    });

    const fired: string[] = [];
    const count1 = processDueAppSchedules(userId, base + 1_000, (entry) => fired.push(entry.id));
    expect(count1).toBe(2);
    expect(fired).toEqual(["once-1", "repeat-1"]);

    // One-shot does not fire again; recurring waits until +60 minutes
    expect(processDueAppSchedules(userId, base + 10 * 60_000, (entry) => fired.push(entry.id))).toBe(0);
    expect(processDueAppSchedules(userId, base + 61 * 60_000, (entry) => fired.push(entry.id))).toBe(1);
    clearAppSchedulesForApp(userId, "note");
  });

  it("evaluates expressions and records history in Autolang calculator GUI", async () => {
    const tpl = PROJECT_TEMPLATES.find((item) => item.id === "calculator")!;
    const manifest = buildProjectManifest({ ...tpl, authorName: tpl.author });
    const harness = createHarness();
    const engine = new AutolangEngineAdapter({
      instanceId: "test-calc-gui",
      manifest,
      source: tpl.files[manifest.entry],
      host: harness.host,
      setEvent: (evt) => harness.setEvent(evt),
    });

    const walk = (node: unknown, pred: (n: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      const rec = node as Record<string, unknown>;
      if (pred(rec)) return rec;
      if (Array.isArray(rec.children)) {
        for (const ch of rec.children) {
          const hit = walk(ch, pred);
          if (hit) return hit;
        }
      }
      if (rec.content) {
        const hit = walk(rec.content, pred);
        if (hit) return hit;
      }
      if (rec.body) {
        const hit = walk(rec.body, pred);
        if (hit) return hit;
      }
      if (rec.first) {
        const hit = walk(rec.first, pred);
        if (hit) return hit;
      }
      if (rec.second) {
        const hit = walk(rec.second, pred);
        if (hit) return hit;
      }
      return null;
    };

    try {
      expect((await engine.init()).ok).toBe(true);
      expect((await engine.run()).ok).toBe(true);

      const parsed = validateUiJson(harness.schema());
      if (!parsed.ok) throw new Error(parsed.error);
      const exprInput = walk(parsed.schema.root, (n) => n.type === "input" && n.label === "Biểu thức");
      const eqBtn = walk(parsed.schema.root, (n) => n.type === "button" && n.label === "=");
      if (!exprInput || typeof exprInput.id !== "string") throw new Error("missing expression input");
      if (!eqBtn || typeof eqBtn.id !== "string") throw new Error("missing = button");

      await engine.dispatchEvent({ type: "change", nodeId: exprInput.id, value: "(125 + 75) * 2", seq: 1 });
      const evalRes = await engine.dispatchEvent({ type: "click", nodeId: eqBtn.id, seq: 2 });
      expect(evalRes.error).toBeUndefined();
      expect(evalRes.ok).toBe(true);
      expect(harness.schema()).toContain("(125 + 75) * 2 = 400");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("records focus sessions in AppData for Autolang focus-clock", async () => {
    const tpl = PROJECT_TEMPLATES.find((item) => item.id === "focus-clock")!;
    const manifest = buildProjectManifest({ ...tpl, authorName: tpl.author });
    const harness = createHarness();
    const engine = new AutolangEngineAdapter({
      instanceId: "test-focus-gui",
      manifest,
      source: tpl.files[manifest.entry],
      host: harness.host,
      setEvent: (evt) => harness.setEvent(evt),
    });

    const walk = (node: unknown, pred: (n: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      const rec = node as Record<string, unknown>;
      if (pred(rec)) return rec;
      if (Array.isArray(rec.children)) {
        for (const ch of rec.children) {
          const hit = walk(ch, pred);
          if (hit) return hit;
        }
      }
      if (rec.content) {
        const hit = walk(rec.content, pred);
        if (hit) return hit;
      }
      if (rec.body) {
        const hit = walk(rec.body, pred);
        if (hit) return hit;
      }
      if (rec.first) {
        const hit = walk(rec.first, pred);
        if (hit) return hit;
      }
      if (rec.second) {
        const hit = walk(rec.second, pred);
        if (hit) return hit;
      }
      return null;
    };

    try {
      expect((await engine.init()).ok).toBe(true);
      expect((await engine.run()).ok).toBe(true);

      const parsed = validateUiJson(harness.schema());
      if (!parsed.ok) throw new Error(parsed.error);
      const completeBtn = walk(parsed.schema.root, (n) => n.type === "button" && n.label === "Hoàn thành phiên");
      if (!completeBtn || typeof completeBtn.id !== "string") throw new Error("missing complete button");

      const res = await engine.dispatchEvent({ type: "click", nodeId: completeBtn.id, seq: 1 });
      expect(res.error).toBeUndefined();
      expect(res.ok).toBe(true);
      expect(harness.schema()).toContain("1 phiên hôm nay");
      expect(harness.dataFiles.get("focus-sessions.json")).toContain("Hoàn thành mục tiêu hôm nay");
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("enforces limits.timeoutMs in Autolang via execution timeout", async () => {
    const harness = createHarness();
    const manifest = parseManifest({
      id: "atl-timeout",
      name: "ATL Timeout",
      version: "1.0.0",
      author: { name: "Test" },
      engine: "autolang",
      permissions: { ui: true, notifications: false },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 50_000_000, timeoutMs: 100 },
      ui: { width: 400, height: 300, minWidth: 300, minHeight: 200 },
    });
    const engine = new AutolangEngineAdapter({
      instanceId: "test-atl-timeout",
      manifest,
      source: "while (true) {}",
      host: harness.host,
      setEvent: () => undefined,
    });

    try {
      const init = await engine.init();
      expect(init.ok).toBe(true);
      const res = await engine.run();
      expect(res.ok).toBe(false);
      expect(res.error?.message).toContain("100ms");
    } finally {
      engine.destroy();
    }
  }, 30_000);
});
