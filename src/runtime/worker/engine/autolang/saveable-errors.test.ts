import { expect, it } from "vitest";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";
import { parseManifest } from "@/runtime/contracts/manifest";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { AutolangEngineAdapter } from "./AutolangEngineAdapter";

const manifest = parseManifest(buildProjectManifest({
  id: "save-app", name: "Save", engine: "autolang", entry: "main.atl", ui: PROJECT_TEMPLATES[0]!.ui,
} as Parameters<typeof buildProjectManifest>[0]));

const app = (field: string, click = "") => `class SaveApp extends Application {
    ${field}
    constructor() { super() }
    @override
    fun onBuild(): Widget { return Button("x", id = "b", onClick = {
        ${click}
    }) }
}`;

async function engineFor(source: string) {
  const host = new WorkerHostAPI({ instanceId: "save", userId: "u1", manifest, post: () => undefined });
  await host.init();
  const engine = new AutolangEngineAdapter({
    instanceId: "save", manifest, source, modules: {}, host, setEvent: (event) => host.setEvent(event),
  });
  return { host, engine, close: async () => { engine.destroy(); await host.shutdown(); } };
}

it.each([
  ["split over lines", 'var a: String = rememberSaveable(\n        "a", "x")', 2],
  ["declared with val", 'val a: String = rememberSaveable("a", "x")', 2],
  ["with an invalid key", 'var a: String = rememberSaveable("a b", "x")', 2],
  ["with a repeated key", 'var a: Int = rememberSaveable("a", 1)\n    var b: Int = rememberSaveable("a", 1)', 3],
])("explains a rememberSaveable field %s at its own line", async (_name, field, line) => {
  const { engine, close } = await engineFor(app(field));
  try {
    const error = (await engine.init()).error;
    expect(error).toMatchObject({ kind: "compile", line });
    expect(error?.message).toContain("rememberSaveable phải nằm trên một dòng");
  } finally {
    await close();
  }
  const [first] = await checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files: { "main.atl": app(field) } });
  expect(first).toMatchObject({ severity: "error", line });
  expect(first?.message).toContain("rememberSaveable phải nằm trên một dòng");
});

it("keeps the last saved value when an event fails halfway", async () => {
  const { host, engine, close } = await engineFor(app(
    'var a: Int = rememberSaveable("a", 1)',
    'this.a = 5\n        val list: Array<Int> = [1]\n        this.a = list[9]',
  ));
  try {
    expect((await engine.init()).ok).toBe(true);
    expect((await engine.run()).ok).toBe(true);
    const result = await engine.dispatchEvent({ type: "click", nodeId: "b", value: "", seq: 1 });
    expect(result.error?.message).toContain("out of range");
    expect(host.state.get("save:a")).toBe("1");
  } finally {
    await close();
  }
});

it("checks OsScheduler and OsCloud in Studio as the runtime does", async () => {
  const source = '@import("os/cloud")\n' + app("var a: Int = 1", 'OsCloud.writeText("a.txt", OsScheduler.list())');
  expect(await checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files: { "main.atl": source } })).toEqual([]);
  const { engine, close } = await engineFor(source);
  try {
    expect((await engine.init()).error?.message ?? "").toBe("");
  } finally {
    await close();
  }
});
