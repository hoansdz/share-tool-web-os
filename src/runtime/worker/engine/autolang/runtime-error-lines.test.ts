import { expect, it } from "vitest";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";
import { parseManifest } from "@/runtime/contracts/manifest";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { AutolangEngineAdapter } from "./AutolangEngineAdapter";

const template = PROJECT_TEMPLATES.find((item) => item.id === "blank-app")!;
const manifest = parseManifest(buildProjectManifest({
  id: "crash-app", name: "Crash", engine: "autolang", entry: "main.atl", ui: template.ui,
} as Parameters<typeof buildProjectManifest>[0]));

async function crash(source: string) {
  const host = new WorkerHostAPI({ instanceId: "crash", userId: "u1", manifest, post: () => undefined });
  await host.init();
  const engine = new AutolangEngineAdapter({
    instanceId: "crash", manifest, source, modules: {}, host, setEvent: (event) => host.setEvent(event),
  });
  try {
    expect((await engine.init()).error?.message ?? "").toBe("");
    return (await engine.run()).error?.exception;
  } finally {
    engine.destroy();
    await host.shutdown();
  }
}

const body = (field: string) => `class Crate {
    var n: Int = 0
    constructor(n: Int) { this.n = n }
}
class CrashApp extends Application {
    ${field}
    constructor() { super() }
    @override
    fun onCreate() {
        val list: Array<Int> = [1, 2]
        OsState.set("x", list[9].toString())
    }
    @override
    fun onBuild(): Widget { return Text("ok") }
}`;

it("reports only frames that exist in the author's file", async () => {
  const exception = await crash(body("var a: Int = 1"));
  const lines = exception?.stackTrace?.filter((frame) => !frame.native).map((frame) => [frame.functionName, frame.line]);
  expect(lines).toEqual([["CrashApp.onCreate", 11]]);
});

it("keeps line numbers when the JSON import is added for a saved object", async () => {
  const exception = await crash(body('var crate: Crate = rememberSaveable("crate", Crate(1))'));
  expect(exception?.stackTrace?.find((frame) => frame.functionName === "CrashApp.onCreate")?.line).toBe(11);
});
