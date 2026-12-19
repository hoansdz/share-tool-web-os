import { describe, expect, it } from "vitest";
import { parseManifest } from "../contracts/manifest";
import type { WorkerToShell } from "../contracts/messages";
import { requestCloseApp } from "../shell/app-host-manager";
import { useSystemDialogStore } from "@/store/dialog-store";
import { useShellStore } from "@/store/shell-store";
import { AutolangEngineAdapter } from "./engine/autolang/AutolangEngineAdapter";
import { QuickJSEngineAdapter } from "./engine/quickjs/QuickJSEngineAdapter";
import { WorkerHostAPI } from "./host/WorkerHostAPI";

function makeManifest(
  engine: "autolang" | "quickjs",
  fsPaths: string[] = ["Documents/**"],
) {
  return parseManifest({
    id: `lifecycle-${engine}`,
    name: "Lifecycle App",
    version: "1.0.0",
    author: { name: "Test" },
    engine,
    entry: engine === "autolang" ? "main.atl" : "main.js",
    permissions: {
      ui: true,
      notifications: true,
      fs: { read: true, write: true, paths: fsPaths },
    },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
    ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
  });
}

describe("Application lifecycle hooks & expanded rememberSaveable", () => {
  it("dispatches onOpenFile, onFocus, onBlur, onFileChanged and onClose in Autolang without rendering on close", async () => {
    const manifest = makeManifest("autolang");
    const messages: WorkerToShell[] = [];
    const host = new WorkerHostAPI({
      instanceId: "lc-atl",
      userId: "u1",
      manifest,
      post: (msg) => messages.push(msg),
    });
    await host.init();

    const source = `
@import("os/fs")

class LifecycleApp extends Application {
    var trail: String[] = rememberSaveable("trail", [])
    var currentFile: String = rememberSaveable("file", "")

    constructor() {
        super()
    }

    @override
    fun onCreate() {
        this.trail.add("create")
    }

    @override
    fun onOpenFile(path: String) {
        this.currentFile = path
        this.trail.add("open:" + path)
    }

    @override
    fun onFocus() {
        this.trail.add("focus")
    }

    @override
    fun onBlur() {
        this.trail.add("blur")
    }

    @override
    fun onFileChanged(path: String) {
        this.trail.add("changed:" + path)
    }

    @override
    fun onClose() {
        this.trail.add("close")
        OsFs.writeText("Documents/closed.txt", "saved-on-close")
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Text("file:" + this.currentFile),
            Text("trail:" + this.trail.joinToString(","))
        ])
    }
}
`;

    const engine = new AutolangEngineAdapter({
      instanceId: "lc-atl",
      manifest,
      source,
      host,
      setEvent: (evt) => host.setEvent(evt),
    });

    try {
      expect((await engine.init()).error).toBeUndefined();
      expect((await engine.run()).ok).toBe(true);
      expect((await engine.dispatchEvent({ type: "openfile", nodeId: "window", value: "Documents/a.txt", seq: 1 })).ok).toBe(true);
      expect((await engine.dispatchEvent({ type: "focus", nodeId: "window", value: "", seq: 2 })).ok).toBe(true);
      expect((await engine.dispatchEvent({ type: "filechanged", nodeId: "fs", value: "Documents/a.txt", seq: 3 })).ok).toBe(true);
      expect((await engine.dispatchEvent({ type: "blur", nodeId: "window", value: "", seq: 4 })).ok).toBe(true);

      const rendersBeforeClose = messages.filter((m) => m.kind === "ui.render").length;
      const lastRender = [...messages].reverse().find((m) => m.kind === "ui.render");
      const schemaText = lastRender && lastRender.kind === "ui.render" ? lastRender.schemaJson : "";
      expect(schemaText).toContain("file:Documents/a.txt");
      expect(schemaText).toContain("trail:create,open:Documents/a.txt,focus,changed:Documents/a.txt,blur");

      expect((await engine.dispatchEvent({ type: "close", nodeId: "window", value: "", seq: 5 })).ok).toBe(true);
      const rendersAfterClose = messages.filter((m) => m.kind === "ui.render").length;
      expect(rendersAfterClose).toBe(rendersBeforeClose);
      expect(host.fs.readText("Documents/closed.txt")).toBe("saved-on-close");
      expect(host.state.get("save:trail")).toContain('"close"');
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("persists rememberSaveable Bool, String[], Int[], JSON object and Array<Class> across Autolang restarts", async () => {
    const manifest = makeManifest("autolang");
    const sharedState = new Map<string, string>();
    const makeHost = () => {
      const host = new WorkerHostAPI({
        instanceId: "saveable-atl",
        userId: "u1",
        manifest,
        post: () => undefined,
      });
      host.state.get = (k) => sharedState.get(k) ?? "";
      host.state.set = (k, v) => void sharedState.set(k, v);
      host.state.remove = (k) => void sharedState.delete(k);
      host.state.clear = () => sharedState.clear();
      return host;
    };

    const source = `
class Prefs(var theme: String, var fontSize: Int)
class Todo(var id: String, var done: Bool)

class SaveableApp extends Application {
    var flag: Bool = rememberSaveable("flag", false)
    var tags: String[] = rememberSaveable("tags", ["init"])
    var nums: Int[] = rememberSaveable("nums", [1, 2])
    var prefs: Prefs = rememberSaveable("prefs", Prefs("light", 12))
    var todos: Array<Todo> = rememberSaveable("todos", [])

    constructor() {
        super()
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Button("Mutate", onClick = {
                this.flag = true
                this.tags.add("webos")
                this.nums.add(9)
                this.prefs = Prefs("dark", 16)
                this.todos = [Todo("t1", true)]
            }),
            Text("state:" + this.flag.toString() + "|" + this.tags.joinToString(",") + "|" + this.nums.size().toString() + "|" + this.prefs.theme + ":" + this.prefs.fontSize.toString() + "|" + this.todos.size().toString())
        ])
    }
}
`;

    let lastSchema = "";
    const host1 = makeHost();
    await host1.init();
    host1.ui.render = (json) => { lastSchema = json; };
    host1.ui.renderSchema = (schema) => { lastSchema = JSON.stringify(schema); };
    const engine1 = new AutolangEngineAdapter({
      instanceId: "saveable-atl-1",
      manifest,
      source,
      host: host1,
      setEvent: (evt) => host1.setEvent(evt),
    });
    try {
      expect((await engine1.init()).error).toBeUndefined();
      expect((await engine1.run()).ok).toBe(true);
      expect(lastSchema).toContain("state:false|init|2|light:12|0");
      expect((await engine1.dispatchEvent({ type: "click", nodeId: "__w_0", seq: 1 })).ok).toBe(true);
      expect(lastSchema).toContain("state:true|init,webos|3|dark:16|1");
    } finally {
      engine1.destroy();
    }

    // Restart with fresh engine and host sharing persisted state
    const host2 = makeHost();
    await host2.init();
    host2.ui.render = (json) => { lastSchema = json; };
    host2.ui.renderSchema = (schema) => { lastSchema = JSON.stringify(schema); };
    const engine2 = new AutolangEngineAdapter({
      instanceId: "saveable-atl-2",
      manifest,
      source,
      host: host2,
      setEvent: (evt) => host2.setEvent(evt),
    });
    try {
      expect((await engine2.init()).error).toBeUndefined();
      const res2 = await engine2.run();
      expect(res2.error).toBeUndefined();
      expect(res2.ok).toBe(true);
      expect(lastSchema).toContain("state:true|init,webos|3|dark:16|1");
    } finally {
      engine2.destroy();
    }
  }, 30_000);

  it("dispatches lifecycle hooks and persists class-field rememberSaveable in QuickJS", async () => {
    const manifest = makeManifest("quickjs");
    const sharedState = new Map<string, string>();
    const makeHost = (onRender: (json: string) => void) => {
      const host = new WorkerHostAPI({
        instanceId: "lc-js",
        userId: "u1",
        manifest,
        post: (msg) => {
          if (msg.kind === "ui.render") onRender(msg.schemaJson);
        },
      });
      host.state.get = (k) => sharedState.get(k) ?? "";
      host.state.set = (k, v) => void sharedState.set(k, v);
      return host;
    };

    const source = `
      class App extends Application {
        prefs = rememberSaveable("prefs", { theme: "light", count: 0 });
        events = rememberSaveable("events", []);

        onCreate() {
          this.events.push("create");
        }
        onOpenFile(path) {
          this.events.push("open:" + path);
        }
        onFocus() {
          this.events.push("focus");
        }
        onBlur() {
          this.events.push("blur");
        }
        onFileChanged(path) {
          this.events.push("changed:" + path);
        }
        onClose() {
          this.prefs.theme = "dark";
          this.prefs.count += 1;
          this.events.push("close");
        }
        onBuild() {
          return Column([
            Text(this.prefs.theme + ":" + this.prefs.count + "|" + this.events.join(",")),
          ]);
        }
      }
    `;

    let schema1 = "";
    const host1 = makeHost((json) => { schema1 = json; });
    await host1.init();
    const engine1 = new QuickJSEngineAdapter({
      instanceId: "lc-js-1",
      manifest,
      source,
      host: host1,
      setEvent: (evt) => host1.setEvent(evt),
    });

    let rendersBeforeClose = 0;
    try {
      expect((await engine1.init()).ok).toBe(true);
      expect((await engine1.run()).ok).toBe(true);
      expect((await engine1.dispatchEvent({ type: "openfile", nodeId: "window", value: "Documents/x.js", seq: 1 })).ok).toBe(true);
      expect((await engine1.dispatchEvent({ type: "focus", nodeId: "window", value: "", seq: 2 })).ok).toBe(true);
      expect((await engine1.dispatchEvent({ type: "filechanged", nodeId: "fs", value: "Documents/x.js", seq: 3 })).ok).toBe(true);
      expect((await engine1.dispatchEvent({ type: "blur", nodeId: "window", value: "", seq: 4 })).ok).toBe(true);
      expect(schema1).toContain("light:0|create,open:Documents/x.js,focus,changed:Documents/x.js,blur");

      const prevSchema = schema1;
      schema1 = "";
      expect((await engine1.dispatchEvent({ type: "close", nodeId: "window", value: "", seq: 5 })).ok).toBe(true);
      expect(schema1).toBe("");
      rendersBeforeClose = prevSchema.length;
    } finally {
      engine1.destroy();
    }
    expect(rendersBeforeClose).toBeGreaterThan(0);

    // Restart: persisted prefs & events should survive
    let schema2 = "";
    const host2 = makeHost((json) => { schema2 = json; });
    await host2.init();
    const engine2 = new QuickJSEngineAdapter({
      instanceId: "lc-js-2",
      manifest,
      source,
      host: host2,
      setEvent: (evt) => host2.setEvent(evt),
    });
    try {
      expect((await engine2.init()).ok).toBe(true);
      expect((await engine2.run()).ok).toBe(true);
      expect(schema2).toContain("dark:1|create,open:Documents/x.js,focus,changed:Documents/x.js,blur,close,create");
    } finally {
      engine2.destroy();
    }
  }, 30_000);

  it("filters readable paths via WorkerHostAPI.canReadPath and confirms before closing dirty windows", async () => {
    const manifest = makeManifest("autolang", ["Documents/**"]);
    const host = new WorkerHostAPI({
      instanceId: "perm-1",
      userId: "u1",
      manifest,
      post: () => undefined,
    });
    await host.init();
    expect(host.canReadPath("Documents/note.md")).toBe(true);
    expect(host.canReadPath("Apps/secret/main.atl")).toBe(false);

    const shell = useShellStore.getState();
    shell.registerApp(manifest);
    shell.openWindow({
      instanceId: "win-clean",
      appId: manifest.id,
      rect: { x: 10, y: 10, width: 400, height: 300 },
    });
    shell.openWindow({
      instanceId: "win-dirty",
      appId: manifest.id,
      rect: { x: 20, y: 20, width: 400, height: 300 },
    });
    shell.setWindowMeta("win-dirty", { title: "Nháp chưa lưu", dirty: true });

    // Clean window closes immediately without confirmation
    requestCloseApp("win-clean");
    expect(useShellStore.getState().windows["win-clean"]).toBeUndefined();

    // Dirty window enqueues a confirm dialog instead of closing immediately
    requestCloseApp("win-dirty");
    expect(useShellStore.getState().windows["win-dirty"]).toBeDefined();
    const dlg = useSystemDialogStore.getState().queue.find((d) => d.instanceId === "win-dirty");
    expect(dlg).toBeDefined();
    expect(dlg?.mode).toBe("confirm");

    // Cancelling keeps window open
    useSystemDialogStore.getState().dismiss("win-dirty", dlg!.requestId);
    dlg?.onResolve?.("0");
    expect(useShellStore.getState().windows["win-dirty"]).toBeDefined();

    // Accepting closes window
    dlg?.onResolve?.("1");
    expect(useShellStore.getState().windows["win-dirty"]).toBeUndefined();
  });
});
