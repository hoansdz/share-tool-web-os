import { afterEach, describe, expect, it } from "vitest";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { WorkerToShell } from "@/runtime/contracts/messages";
import type { ToolEvent } from "@/runtime/contracts/ui";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { AutolangEngineAdapter } from "./AutolangEngineAdapter";

const SOURCE = `@import("ui/navigation") @import("ui/overlay") class KeepApp extends Application {
    var saved: Int = rememberSaveable("saved", 0)
    var plain: Int = 0
    var builds: Int = 0
    var text: String = rememberSaveable("text", "")
    var log: String = ""
    var hog: String = ""
    constructor() { super() }
    @override
    fun onEvent(type: String, nodeId: String, value: String) { this.log = this.log + "E" }
    @override
    fun onTimer(id: String) { this.log = this.log + "T:" + id }
    @override
    fun onClose() { this.saved = 99 }
    @override
    fun onBuild(): Widget {
        this.builds = this.builds + 1
        val rows: Widget[] = []
        for (i in 0..<3) {
            rows.add(Button("Row", id = "row" + i.toString(), onClick = { -> this.log = this.log + "R" + i.toString() }))
        }
        return Column([
            Text("saved=" + this.saved.toString() + " plain=" + this.plain.toString() + " builds=" + this.builds.toString() + " text=" + this.text + " log=" + this.log + "."),
            Button("Add", id = "add", onClick = { ->
                this.saved = this.saved + 1
                this.plain = this.plain + 1
            }),
            Button("Quiet", id = "quiet", onClick = { ->
                this.saved = this.saved + 1
                OsUi.skipRender()
            }),
            Button("Boom", id = "boom", onClick = { ->
                this.saved = 50
                throw Exception("boom")
            }),
            Button("Loop", id = "loop", onClick = { -> while (true) { this.plain = this.plain + 1 } }),
            Button("Churn", id = "churn", onClick = { ->
                val big = "x" * 4096
                var i = 0
                while (i < 3000) {
                    val s = big + i.toString()
                    i = i + 1
                }
                this.plain = this.plain + 1
            }),
            Button("Grow", id = "grow", onClick = { ->
                this.hog = ("x" + this.saved.toString()) * 1000000
                this.saved = this.saved + 1
            }),
            Input("Text", this.text, id = "text", onChange = { v: String -> this.text = v }),
            Tabs([Tab("one", "One"), Tab("two", "Two")], "one", Text("body"), id = "tabs", onSelect = { v: String -> this.log = this.log + "S:" + v }, onClose = { v: String -> this.log = this.log + "C:" + v }),
            ContextMenu(Text("target"), [MenuItem("Del", id = "del", onSelect = { v: String -> this.log = this.log + "M:" + v })]),
            MenuBar([MenuDefinition("m", "File", [MenuItem("New", id = "new", onSelect = { v: String -> this.log = this.log + "N:" + v })])], id = "file"),
            Button("D1", id = "dup", onClick = { -> this.log = this.log + "1" }),
            Button("D2", id = "dup", onClick = { -> this.log = this.log + "2" }),
            Column(rows)
        ])
    }
}`;

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function open(keepAlive: boolean | undefined) {
  const template = PROJECT_TEMPLATES.find((item) => item.id === "blank-app")!;
  const base = parseManifest(buildProjectManifest({
    id: "keep-app", name: "Keep", engine: "autolang", entry: "main.atl", ui: template.ui,
  } as Parameters<typeof buildProjectManifest>[0]));
  const manifest = parseManifest({
    ...base,
    ...(keepAlive === undefined ? {} : { keepAlive }),
    limits: { ...base.limits, maxMemoryBytes: 32 * 1024 * 1024, maxOpcodeCount: 1_000_000 },
  });
  const messages: WorkerToShell[] = [];
  const host = new WorkerHostAPI({ instanceId: "keep", userId: "u1", manifest, post: (m) => messages.push(m) });
  await host.init();
  const engine = new AutolangEngineAdapter({
    instanceId: "keep", manifest, modules: {}, host, setEvent: (event) => host.setEvent(event), source: SOURCE,
  });
  cleanup = async () => {
    engine.destroy();
    await host.shutdown();
  };
  expect((await engine.init()).error?.message ?? "").toBe("");
  expect((await engine.run()).error?.message ?? "").toBe("");
  let seq = 0;
  const send = (type: string, nodeId = "", value = "") =>
    engine.dispatchEvent({ type, nodeId, value, seq: ++seq } as ToolEvent);
  const shown = () => {
    const last = messages.findLast((m) => m.kind === "ui.render");
    return /saved=[^"]*?\./.exec(last?.kind === "ui.render" ? (last.schemaJson ?? "") : "")?.[0] ?? "";
  };
  return { send, shown };
}

describe("manifest keepAlive", () => {
  it("runs the whole program again for every event when it is off", async () => {
    const app = await open(undefined);
    await app.send("click", "add");
    await app.send("click", "add");
    expect(app.shown()).toBe("saved=2 plain=1 builds=2 text= log=E.");
  });

  it("keeps the app object, calls the callback directly and builds once per event", async () => {
    const app = await open(true);
    expect(app.shown()).toBe("saved=0 plain=0 builds=1 text= log=.");
    await app.send("click", "add");
    await app.send("click", "add");
    await app.send("change", "text", "hi");
    expect(app.shown()).toBe("saved=2 plain=2 builds=4 text=hi log=EEE.");
  });

  it("reaches callbacks in loops, tabs and menus, and lifecycle methods", async () => {
    const app = await open(true);
    await app.send("click", "row1");
    await app.send("click", "two", "two");
    await app.send("click", "tabs:close", "one");
    await app.send("contextmenu", "del");
    await app.send("click", "file", "new");
    await app.send("click", "dup");
    await app.send("timer", "tick");
    await app.send("click", "nobody");
    expect(app.shown()).toMatch(/log=ER1ES:twoEC:oneEM:EN:newE12T:tickE\.$/);
  });

  it("keeps the last drawing when a callback calls OsUi.skipRender()", async () => {
    const app = await open(true);
    await app.send("click", "quiet");
    expect(app.shown()).toBe("saved=0 plain=0 builds=1 text= log=.");
    await app.send("click", "add");
    expect(app.shown()).toBe("saved=2 plain=1 builds=2 text= log=EE.");
    // The run after an error draws anyway, which is what clears the error in the window.
    await app.send("click", "boom");
    await app.send("click", "quiet");
    expect(app.shown()).toContain("saved=3 ");
  });

  it("ignores OsUi.skipRender() without keepAlive", async () => {
    const app = await open(undefined);
    await app.send("click", "quiet");
    expect(app.shown()).toContain("saved=1 ");
  });

  it("starts again from the saved values after a callback throws", async () => {
    const app = await open(true);
    await app.send("click", "add");
    const failed = await app.send("click", "boom");
    expect(failed.ok).toBe(false);
    expect(failed.error).toMatchObject({ message: "boom", file: "main.atl", line: 34 });
    // First event of the new run: its callback must work too, and the half-done change is gone.
    expect((await app.send("click", "add")).ok).toBe(true);
    expect(app.shown()).toBe("saved=2 plain=1 builds=2 text= log=E.");
  });

  it("limits each event on its own and recovers after the limit", async () => {
    const app = await open(true);
    await app.send("click", "add");
    const stopped = await app.send("click", "loop");
    expect(stopped.error?.message).toContain("Instruction limit exceeded");
    expect((await app.send("click", "file", "new")).ok).toBe(true);
    expect(app.shown()).toBe("saved=1 plain=0 builds=2 text= log=EN:new.");
  });

  it("frees what earlier events dropped", async () => {
    const app = await open(true);
    for (let i = 0; i < 8; i++) expect((await app.send("click", "churn")).error?.message ?? "").toBe("");
    const last = await app.send("click", "add");
    expect(app.shown()).toContain("plain=9");
    expect(last.memoryBytes).toBeLessThan(24 * 1024 * 1024);
  });

  it("keeps reassigned field memory bounded below half the limit", async () => {
    const app = await open(true);
    const memory: number[] = [];
    for (let i = 0; i < 60; i++) {
      const result = await app.send("click", "grow");
      expect(result.error?.message ?? "").toBe("");
      memory.push(result.memoryBytes);
    }
    expect(app.shown()).toContain("saved=60 ");
    const restarted = memory.some((bytes, i) => i > 0 && bytes < memory[i - 1]);
    expect(restarted || memory[memory.length - 1] < 16 * 1024 * 1024).toBe(true);
  });

  it("saves on close", async () => {
    const app = await open(true);
    expect((await app.send("close")).ok).toBe(true);
    await app.send("click", "loop"); // ends the kept program, so the next event reads the saved values
    await app.send("click", "nobody");
    expect(app.shown()).toContain("saved=99 plain=0");
  });
});
