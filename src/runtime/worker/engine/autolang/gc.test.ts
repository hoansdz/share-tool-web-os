import { ACompiler } from "autolang-compiler";
import { expect, it } from "vitest";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";
import { discoverScheduleProject, executeScheduleLocally } from "@/runtime/autolang/scheduler";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { WorkerToShell } from "@/runtime/contracts/messages";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { AutolangEngineAdapter } from "./AutolangEngineAdapter";

const LIMIT = 32 * 1024 * 1024;

const NODE_CLASS = `class Node(var tag: String) {
    var next: Node? = null
}`;

/** Two objects that hold each other, dropped on every turn: far more than 32 MB in total. */
const CHURN = `val live = Node("live-a")
val other = Node("live-b")
live.next = other
other.next = live
val kept: Array<String> = []
val big = "x" * 4096
var i = 0
while (i < 12000) {
    val a = Node(big + i.toString())
    val b = Node(big + i.toString())
    a.next = b
    b.next = a
    if (i % 1000 == 0) { kept.add("k" + i.toString()) }
    i = i + 1
}
val back = live.next?.next?.tag ?? "lost"
val result = back + "," + other.tag + "," + kept.size().toString() + "," + kept[11]`;

const EXPECTED = "live-a,live-b,12,k11000";

it("runs out of memory on circular objects without the collector", async () => {
  const compiler = await ACompiler.create({ limits: { maxOpcodeCount: 5_000_000, maxMemoryBytes: LIMIT } });
  try {
    expect(await compiler.compile("main.atl", `${NODE_CLASS}\n${CHURN}`)).toBe(true);
    await compiler.run();
    expect(compiler.hasException()).toBe(true);
    expect(JSON.stringify(compiler.getException())).toContain("Memory limit exceeded");
  } finally {
    compiler.dispose();
  }
});

it("lets a schedule run drop circular objects and keep live data", async () => {
  const project = discoverScheduleProject({
    "main.atl": "",
    "schedule/job.atl": `${NODE_CLASS}\n${CHURN}\nsetOutput(result = result)`,
    "schedule/job.manifest.json": JSON.stringify({ version: 1, output: { result: { type: "String" } } }),
  });
  const run = await executeScheduleLocally(project.schedules[0], { input: {}, taskName: "gc" });
  expect(run.error).toBeUndefined();
  expect(run.output).toEqual({ result: EXPECTED });
});

it("lets an app drop circular objects and still handle events afterwards", async () => {
  const template = PROJECT_TEMPLATES.find((item) => item.id === "blank-app")!;
  const base = parseManifest(buildProjectManifest({
    id: "gc-app", name: "Gc", engine: "autolang", entry: "main.atl", ui: template.ui,
  } as Parameters<typeof buildProjectManifest>[0]));
  const manifest = { ...base, limits: { ...base.limits, maxMemoryBytes: LIMIT, maxOpcodeCount: 5_000_000 } };
  const messages: WorkerToShell[] = [];
  const host = new WorkerHostAPI({ instanceId: "gc", userId: "u1", manifest, post: (message) => messages.push(message) });
  await host.init();
  const engine = new AutolangEngineAdapter({
    instanceId: "gc", manifest, modules: {}, host, setEvent: (event) => host.setEvent(event),
    source: `${NODE_CLASS}
class GcApp extends Application {
    var out: String = rememberSaveable("out", "none")
    constructor() { super() }
    @override
    fun onBuild(): Widget {
        return Column([Text(this.out), Button("Go", id = "go", onClick = { ->
            ${CHURN}
            this.out = this.out + ";" + result
        })])
    }
}`,
  });
  try {
    expect((await engine.init()).error?.message ?? "").toBe("");
    expect((await engine.run()).error?.message ?? "").toBe("");
    // The second click proves the widgets and callbacks survived the first collections.
    for (const seq of [1, 2]) {
      expect((await engine.dispatchEvent({ type: "click", nodeId: "go", value: "", seq })).error?.message ?? "").toBe("");
    }
    const last = messages.findLast((message) => message.kind === "ui.render");
    expect(last?.kind === "ui.render" ? last.schemaJson : "").toContain(`none;${EXPECTED};${EXPECTED}`);
  } finally {
    engine.destroy();
    await host.shutdown();
  }
});
