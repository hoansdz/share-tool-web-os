import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ACompiler } from "autolang-compiler";
import { describe, expect, it } from "vitest";
import type { HostAPI } from "../../../contracts/host-api";
import { validateUiJson, type UINode, type UISchema } from "../../../contracts/ui";
import { prepareAutolangEntrySource } from "./AutolangEngineAdapter";
import { registerAutolangModules } from "./framework/resolver";
import { createOsSdkMethods } from "../../../api/os-sdk";

type Event = { type: string; node: string; value: string } | null;

/**
 * A fake `HostAPI` behind the real TypeScript os_sdk. This exercises the
 * shipped JS implementations (including `host.json.escape`) instead of
 * re-implementing the natives in the test.
 */
function createHarness(terminal?: HostAPI["terminal"]) {
  let event: Event = null;
  let schemaJson = "";
  const state = new Map<string, string>();
  const files = new Map<string, string>();
  const open = new Map<number, { path: string; buffer: string; dirty: boolean }>();
  let nextFd = 1;

  let clipboardText = "";
  const schedules: Array<{ id: string; title: string; actionType?: string; targetUrl?: string; payloadJson?: string }> = [];
  const runNowIds: string[] = [];
  const host: HostAPI = {
    terminal,
    notify: () => undefined,
    log: () => undefined,
    app: { launchFile: () => "" },
    ui: {
      render(json: string) {
        schemaJson = json;
      },
      hasEvent: () => (event ? 1 : 0),
      eventType: () => event?.type ?? "",
      eventNode: () => event?.node ?? "",
      eventValue: () => event?.value ?? "",
    },
    state: {
      get: (key: string) => state.get(key) ?? "",
      set: (key: string, value: string) => {
        state.set(key, value);
      },
      remove: (key: string) => {
        state.delete(key);
      },
      clear: () => state.clear(),
    },
    data: {
      exists: (path: string) => (files.has(`__data/${path}`) ? 1 : 0),
      list: () => "[]",
      remove: (path: string) => (files.delete(`__data/${path}`) ? 1 : 0),
      readText: (path: string) => files.get(`__data/${path}`) ?? "",
      writeText: (path: string, data: string) => {
        files.set(`__data/${path}`, data);
      },
      mkdir: () => 1,
      stat: () => "",
    },
    fs: {
      open(path: string) {
        const fd = nextFd++;
        open.set(fd, { path, buffer: files.get(path) ?? "", dirty: false });
        return fd;
      },
      read: (fd: number) => open.get(fd)?.buffer ?? "",
      write: (fd: number, data: string) => {
        const handle = open.get(fd);
        if (!handle) throw new Error(`bad fd ${fd}`);
        handle.buffer = data;
        handle.dirty = true;
      },
      flush: (fd: number) => {
        const handle = open.get(fd);
        if (!handle) throw new Error(`bad fd ${fd}`);
        files.set(handle.path, handle.buffer);
        handle.dirty = false;
      },
      close: (fd: number) => {
        open.delete(fd);
      },
      exists: (path: string) => (files.has(path) ? 1 : 0),
      list: () => "[]",
      remove: (path: string) => (files.delete(path) ? 1 : 0),
      readText: (path: string) => {
        const content = files.get(path);
        if (content === undefined) throw new Error(`no such file: ${path}`);
        return content;
      },
      writeText: (path: string, data: string) => {
        files.set(path, data);
      },
      mkdir: () => 1,
      stat: (path: string) => (files.has(path) ? JSON.stringify({ path, kind: "file" }) : ""),
    },
    env: { profileJson: () => '{"platform":"WebOS"}' },
    clipboard: {
      get: () => clipboardText,
      set: (value: string) => {
        clipboardText = value;
      },
    },
    net: { fetchJson: () => '{"ok":true,"status":200}' },
    json: { escape: (value: string) => JSON.stringify(value).slice(1, -1) },
    schedule: {
      set: (id, title, _triggerAtMs, _repeatMinutes, _message, options) => {
        schedules.push({
          id,
          title,
          actionType: options?.actionType,
          targetUrl: options?.targetUrl,
          payloadJson: options?.payloadJson,
        });
      },
      cancel: () => undefined,
      runNow: (id) => {
        runNowIds.push(id);
      },
      listJson: () => JSON.stringify(schedules),
    },
  };

  return {
    methods: createOsSdkMethods(host),
    schedules,
    runNowIds,
    dispatch(next: Event) {
      event = next;
    },
    validated(): UISchema {
      const result = validateUiJson(schemaJson);
      if (!result.ok) throw new Error(result.error);
      return result.schema;
    },
  };
}

async function compileSource(source: string, harness: ReturnType<typeof createHarness>) {
  const compiler = await ACompiler.create({
    limits: { maxOpcodeCount: 2_000_000, maxMemoryBytes: 16 * 1024 * 1024 },
    libraries: { file: { enabled: false }, http: { enabled: false } },
  });
  const errors: string[] = [];
  compiler.setOnError((message: string) => errors.push(message));
  registerAutolangModules(compiler, harness.methods);

  const compiled = await compiler.compile("main.atl", prepareAutolangEntrySource(source));
  if (!compiled) throw new Error(`compile failed: ${errors.join("\n")}`);
  return compiler;
}

async function compileApp(file: string, harness: ReturnType<typeof createHarness>) {
  return compileSource(readFileSync(resolve(process.cwd(), file), "utf8"), harness);
}

function collect(node: UINode, out: UINode[] = []): UINode[] {
  out.push(node);
  if (node.type === "row" || node.type === "column" || node.type === "card") {
    for (const child of node.children) collect(child, out);
  }
  if (node.type === "tabs") collect(node.content, out);
  return out;
}

describe("os_sdk ui library", () => {
  it("compiles and validates the Note app, including escaped values", async () => {
    const harness = createHarness();
    const compiler = await compileApp("public/apps/note/main.atl", harness);
    try {
      expect(await compiler.run()).toBe(true);

      const initial = collect(harness.validated().root);
      const editor = initial.find((node) => node.type === "textarea");
      if (!editor || editor.type !== "textarea") throw new Error("missing textarea");
      expect(editor.label).toBe("Nội dung ghi chú");

      const tricky = 'Anh "A" \\ đường dẫn C:\\tmp\nDòng 2';
      harness.dispatch({ type: "change", node: editor.id, value: tricky });
      expect(await compiler.run()).toBe(true);

      const afterTyping = collect(harness.validated().root);
      const typedEditor = afterTyping.find((node) => node.type === "textarea");
      expect(typedEditor && typedEditor.type === "textarea" ? typedEditor.value : "").toBe(tricky);

      const status = afterTyping.find((node) => node.type === "stat" && node.label === "Buffer");
      expect(status && status.type === "stat" ? status.value : "").toBe("Chưa flush");
    } finally {
      compiler.dispose();
    }
  }, 30_000);

  it("compiles the Mock API Tester and switches tabs + renders the response", async () => {
    const harness = createHarness();
    const compiler = await compileApp("public/apps/mock-api-tester/main.atl", harness);
    try {
      expect(await compiler.run()).toBe(true);

      const first = harness.validated();
      expect(first.root.type).toBe("column");
      const nodes1 = collect(first.root);
      expect(nodes1.some((node) => node.type === "tabs")).toBe(true);
      const sendBtn = nodes1.find((node) => node.type === "button" && node.label === "Gửi request");
      if (!sendBtn || sendBtn.type !== "button") throw new Error("missing send button");

      harness.dispatch({ type: "click", node: sendBtn.id, value: "" });
      expect(await compiler.run()).toBe(true);

      const afterSend = collect(harness.validated().root);
      const code = afterSend.find((node) => node.type === "code");
      expect(code && code.type === "code" ? code.value : "").toBe('{"ok":true,"status":200}');
    } finally {
      compiler.dispose();
    }
  }, 30_000);

  it("compiles every standardized widget declaration with its defaults", async () => {
    const harness = createHarness();
    const source = String.raw`
@import("ui/navigation")
@import("ui/data")
@import("ui/media")

val tricky = "Anh \"A\" \\ duong dan C:\\tmp"

Render(Column([
    Title("T"),
    Image(src = "https://cdn.example.com/photo.webp", alt = "Cover", fit = ImageFit.COVER, modifier = Modifier(height = 180, rounded = 12)),
    Title("H", level = 2),
    Text("B"),
    Muted("M"),
    Row([Badge("b")]),
    Row([Badge("tight")], gap = 2),
    Row([Badge("tight")], 2),
    Column([Divider()]),
    Column([Text("x")], gap = 4),
    Card("Card", [Code("y")]),
    Card("Card", subtitle = "Sub", children = [Progress(0.5)]),
    Panel([Text("p")]),
    Button("Save"),
    Input("Q", "v"),
    TextArea("L", tricky, rows = 4, placeholder = "ph"),
    Select("S", "a", ["a", "b"]),
    Checkbox("C", true),
    Collapsible("More", [Text("in")], defaultOpen = false),
    Stat("Buffer", "ok"),
    Alert(Tone.WARN, "T", "m"),
    Items(["a", "b"]),
    ProgressPercent(25),
    Tabs([Tab("t1", "One")], "t1", Column([Text("in")])),
    Table("Cap", ["A"], [Cells(["1", "2"])])
]))
`;
    const compiler = await compileSource(source, harness);
    try {
      expect(await compiler.run()).toBe(true);
      const nodes = collect(harness.validated().root);
      expect(nodes.find((node) => node.type === "image")).toMatchObject({
        src: "https://cdn.example.com/photo.webp", alt: "Cover", fit: "cover", modifier: { height: 180, rounded: 12 },
      });
      const editor = nodes.find((node) => node.type === "textarea");
      expect(editor && editor.type === "textarea" ? editor.value : "").toBe(
        'Anh "A" \\ duong dan C:\\tmp',
      );
      const checkbox = nodes.find((node) => node.type === "checkbox");
      expect(checkbox && checkbox.type === "checkbox" ? checkbox.checked : false).toBe(true);
      const collapsible = nodes.find((node) => node.type === "collapsible");
      expect(collapsible && collapsible.type === "collapsible" ? collapsible.defaultOpen : true).toBe(false);
      const table = nodes.find((node) => node.type === "table");
      expect(table && table.type === "table" ? table.rows : []).toEqual([["1", "2"]]);
      const progress = nodes
        .filter((node) => node.type === "progress")
        .map((node) => (node.type === "progress" ? node.value : -1));
      expect(progress).toEqual([0.5, 0.25]);
    } finally {
      compiler.dispose();
    }
  }, 30_000);

  it("answers OsUi.clicked and OsUi.changed for the current event", async () => {
    const harness = createHarness();
    const source = String.raw`
var state = "idle"
if (OsUi.clicked("save")) {
    state = "clicked"
}
if (OsUi.changed("editor")) {
    state = "changed:" + OsUi.value()
}
Render(Column([Text(state)]))
`;
    const compiler = await compileSource(source, harness);
    const readText = () => {
      const node = collect(harness.validated().root).find((item) => item.type === "text");
      return node && node.type === "text" ? node.value : "";
    };
    try {
      expect(await compiler.run()).toBe(true);
      expect(readText()).toBe("idle");

      harness.dispatch({ type: "click", node: "save", value: "" });
      expect(await compiler.run()).toBe(true);
      expect(readText()).toBe("clicked");

      harness.dispatch({ type: "change", node: "editor", value: "hello" });
      expect(await compiler.run()).toBe(true);
      expect(readText()).toBe("changed:hello");

      harness.dispatch({ type: "click", node: "other", value: "" });
      expect(await compiler.run()).toBe(true);
      expect(readText()).toBe("idle");
    } finally {
      compiler.dispose();
    }
  }, 30_000);

  it("rejects removed legacy flat os_*, ui_* and string-tone overloads", async () => {
    for (const badSource of [
      `fun main() { os_state_set("k", "v") }`,
      `fun main() { Render(Column([ui_button("b", "Go")])) }`,
      `fun main() { Render(Column([Button("Go", {}, "ghost")])) }`,
      `fun main() { Render(Column([Alert("warn", "T", "m")])) }`,
      `fun main() { Render(Column([Checkbox("C", 1)])) }`,
    ]) {
      const compiler = await ACompiler.create({
        libraries: { file: { enabled: false }, http: { enabled: false } },
      });
      const errors: string[] = [];
      compiler.setOnError((msg: string) => errors.push(msg));
      registerAutolangModules(compiler, createHarness().methods);
      const ok = await compiler.compile("main.atl", badSource);
      compiler.dispose();
      expect(ok).toBe(false);
      expect(errors.length).toBeGreaterThan(0);
    }
  }, 30_000);

  it("applies Modifier to the node it is attached to", async () => {
    const harness = createHarness();
    const source = String.raw`
Render(Column([
    Row([
        Text("padded", Modifier(padding = 12)),
        Button(
            id = "save",
            label = "Save",
            modifier = Modifier(fill = 1, width = 120, rounded = 999, align = "center")
        )
    ], gap = 4, modifier = Modifier(padding = 8))
]))
`;
    const compiler = await compileSource(source, harness);
    try {
      expect(await compiler.run()).toBe(true);
      const nodes = collect(harness.validated().root);

      expect(nodes.find((node) => node.type === "row")?.modifier).toEqual({ padding: 8 });
      expect(nodes.find((node) => node.type === "text")?.modifier).toEqual({ padding: 12 });
      expect(nodes.find((node) => node.type === "button")?.modifier).toEqual({
        fill: 1,
        width: 120,
        rounded: 999,
        align: "center",
      });
    } finally {
      compiler.dispose();
    }
  }, 30_000);
});

it("restores opt-in fields across compiler restarts and styles text", async () => {
  const harness = createHarness();
  const source = `
class App extends Application {
    var count = rememberSaveable("count", 0)
    var label: String = rememberSaveable("label", "Hi")
    var show: Boolean = rememberSaveable("show", true)
    var opacity: Double = rememberSaveable("opacity", 0.5)
    constructor() { super() }
    fun onCreate() {
        this.count = this.count + 1
    }
    fun onBuild(): Widget {
        if (!this.show) { return Text("hidden") }
        return Text(this.label + this.count.toString(), Modifier(background = "#112233", textAlign = "center", fillMaxWidth = true, opacity = this.opacity))
    }
}
`;
  for (const value of ["Hi1", "Hi2"]) {
    const compiler = await compileSource(source, harness);
    try {
      expect(await compiler.run()).toBe(true);
      expect(harness.validated().root).toMatchObject({
        value, modifier: { background: "#112233", textAlign: "center", fillMaxWidth: true, opacity: 0.5 },
      });
    } finally {
      compiler.dispose();
    }
  }
}, 30000);

it("persists callback changes after the second render pass", async () => {
  const harness = createHarness();
  const source = `class App extends Application {
    var count = rememberSaveable("count", 0)
    constructor() { super() }
    fun onBuild(): Widget {
        return Button(id = "add", label = this.count.toString(), onClick = {
            this.count = this.count + 1
        })
    }
}`;
  const compiler = await compileSource(source, harness);
  try {
    expect(await compiler.run()).toBe(true);
    harness.dispatch({ type: "click", node: "add", value: "" });
    expect(await compiler.run()).toBe(true);
    expect(harness.validated().root).toMatchObject({ label: "1" });
  } finally {
    compiler.dispose();
  }
  harness.dispatch(null);
  const reopened = await compileSource(source, harness);
  try {
    expect(await reopened.run()).toBe(true);
    expect(harness.validated().root).toMatchObject({ label: "1" });
  } finally {
    reopened.dispose();
  }
}, 30000);

it("runs AutoLang terminal commands with arguments, input and interrupts", async () => {
  const output: unknown[] = [];
  const harness = createHarness({ command: "hello", args: ["Jane"], emit: (op) => { output.push(op); } });
  const compiler = await compileSource(`@import("app/terminal")
class Cli extends TerminalApplication {
    constructor() { super() }
    fun onStart() {
        val argv = args()
        print(command())
        println(argv[0])
        prompt("Name?")
    }
    fun onInput(value: String) {
        println(value)
        exit(0)
    }
    fun onInterrupt() { exit(130) }
}`, harness);
  try {
    expect(await compiler.run()).toBe(true);
    harness.dispatch({ type: "change", node: "input", value: "Hi" });
    expect(await compiler.run()).toBe(true);
    harness.dispatch({ type: "change", node: "interrupt", value: "" });
    expect(await compiler.run()).toBe(true);
    expect(output).toEqual([
      { op: "print", text: "hello" }, { op: "println", text: "Jane" }, { op: "prompt", text: "Name?" },
      { op: "println", text: "Hi" }, { op: "exit", value: 0 }, { op: "exit", value: 130 },
    ]);
  } finally { compiler.dispose(); }
}, 30000);

it("exposes standardized static Os* API with typed DTOs, Bool, and try/catch", async () => {
  const harness = createHarness();
  const compiler = await compileSource(`@import("std/json")
@import("os/fs")
@import("os/editor")
class NoteDto(var id: String, var title: String)

class StaticOsApiApp extends Application {
    var logLine: String = ""
    constructor() { super() }
    @override
    fun onCreate() {
        OsFs.writeText("Documents/hello.md", "# Title\\nBody words")
        val entries = OsFs.list("Documents")
        val hit = OsFs.stat("Documents/hello.md")
        val miss = OsFs.stat("Documents/missing.md")
        val stats = OsText.stats(OsFs.readText("Documents/hello.md"))
        var minErr: String = "ok"
        try {
            OsFormat.minifyJson("{bad json")
        } catch (e) {
            minErr = "caught"
        }
        val items = <NoteDto>[NoteDto("1", "Alpha")]
        val encoded: String = Json.encodeToString(items)
        OsData.writeText("notes.json", encoded)
        val restored = Json.decodeArrayFromString<NoteDto>(OsData.readText("notes.json"))
        val hitPath = hit?.path ?? ""
        val missPath = miss?.path ?? "none"
        val firstTitle = restored[0].title
        val base = OsPath.basename(hitPath)
        Os.notify("Static OK", Tone.WARN)
        this.logLine = hitPath + "|" + missPath + "|" + stats.words.toString() + "|" + minErr + "|" + firstTitle + "|" + entries.size().toString() + "|" + base
        OsState.set("line", this.logLine)
    }
    @override
    fun onBuild(): Widget {
        return Text(OsState.get("line"))
    }
}`, harness);
  try {
    expect(await compiler.run()).toBe(true);
    expect(harness.validated().root).toMatchObject({
      value: "Documents/hello.md|none|4|caught|Alpha|0|hello.md",
    });
  } finally {
    compiler.dispose();
  }
}, 30000);

it("supports Widget and OS enums across builders", async () => {
  const harness = createHarness();
  const compiler = await compileSource(`@import("ui/data")
@import("ui/media")
@import("os/fs")
class EnumUiApp extends Application {
    constructor() { super() }
    @override
    fun onBuild(): Widget {
        return Column([
            Button(label = "Ghost", tone = ButtonTone.GHOST, onClick = {}),
            Badge(label = "Canh bao", tone = Tone.WARN),
            Stat(label = "Loi", value = "2", tone = Tone.ERROR),
            Alert(tone = Tone.INFO, title = "Xong", message = "Thanh cong"),
            Split(
                first = Tree(nodes = [TreeNode("d1", "Documents", [], TreeNodeKind.DIR, false, "dir")]),
                second = Image(src = "https://cdn.example.com/a.png", alt = "Demo", fit = ImageFit.COVER),
                ratio = 30,
                direction = SplitDirection.VERTICAL
            ),
            FilePicker(id = "fp", label = "Chon", value = "", mode = FilePickerMode.DIR),
            FilePicker(id = "save", label = "Save", value = OsState.get("target"), mode = FilePickerMode.SAVE,
                onChange = { path -> OsState.set("target", path) })
        ])
    }
}`, harness);
  try {
    expect(await compiler.run()).toBe(true);
    const json = JSON.stringify(harness.validated().root);
    expect(json).toContain('"tone":"ghost"');
    expect(json).toContain('"tone":"warn"');
    expect(json).toContain('"tone":"error"');
    expect(json).toContain('"tone":"info"');
    expect(json).toContain('"kind":"dir"');
    expect(json).toContain('"fit":"cover"');
    expect(json).toContain('"direction":"vertical"');
    expect(json).toContain('"mode":"dir"');
    expect(json).toContain('"mode":"save"');
    harness.dispatch({ type: "change", node: "save", value: "Documents/a.txt" });
    expect(await compiler.run()).toBe(true);
    expect(JSON.stringify(harness.validated().root)).toContain("Documents/a.txt");
  } finally {
    compiler.dispose();
  }
}, 30000);

it("compiles and runs TaskAction and OsSchedule.enqueue/runNow/listJson", async () => {
  const harness = createHarness();
  const compiler = await compileSource(`@import("os/schedule")
class ScheduleQueueApp extends Application {
    var snapshot: String = ""
    constructor() { super() }
    @override
    fun onCreate() {
        val ok1 = OsSchedule.enqueue("job-1", "Thong bao", "2026-12-30 09:00", 0, "Noi dung")
        val ok2 = OsSchedule.enqueue(
            "job-2",
            "Webhook Edge",
            "2026-12-30 10:00",
            60,
            "Chay dong bo",
            TaskAction.WEBHOOK,
            "https://hooks.example.com/run",
            "{\\"source\\":\\"note\\"}"
        )
        val ran = OsSchedule.runNow("job-2")
        val listed = OsSchedule.listJson()
        this.snapshot = ok1.toString() + "|" + ok2.toString() + "|" + ran.toString() + "|" + listed
    }
    @override
    fun onBuild(): Widget {
        return Text(this.snapshot)
    }
}`, harness);
  try {
    expect(await compiler.run()).toBe(true);
    expect(harness.schedules.length).toBe(2);
    expect(harness.schedules[0]).toMatchObject({ id: "job-1", actionType: "notify" });
    expect(harness.schedules[1]).toMatchObject({
      id: "job-2",
      actionType: "webhook",
      targetUrl: "https://hooks.example.com/run",
    });
    expect(harness.runNowIds).toEqual(["job-2"]);
    expect(JSON.stringify(harness.validated().root)).toContain("true|true|true|");
  } finally {
    compiler.dispose();
  }
}, 30000);
