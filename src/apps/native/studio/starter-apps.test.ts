import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeFilesHash, listAppRegistryEntries } from "@/apps/app-registry";
import { removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { parseManifest } from "@/runtime/contracts/manifest";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { buildProjectManifest, PROJECT_TEMPLATES, RELEASED_STARTER_HASHES } from "./templates";

type Node = { id?: string; value?: unknown; children?: Node[] };

function findNode(node: unknown, id: string): Node | null {
  if (!node || typeof node !== "object") return null;
  if ((node as Node).id === id) return node as Node;
  for (const child of Object.values(node)) {
    const hit = Array.isArray(child)
      ? child.map((item) => findNode(item, id)).find(Boolean)
      : findNode(child, id);
    if (hit) return hit;
  }
  return null;
}

/** Runs a starter app through the real engine and keeps its latest screen. */
async function startApp(templateId: string) {
  const template = PROJECT_TEMPLATES.find((item) => item.id === templateId)!;
  const manifest = parseManifest(buildProjectManifest({
    id: template.id,
    name: template.name,
    engine: template.engine,
    entry: template.entry,
    ui: template.ui,
  } as Parameters<typeof buildProjectManifest>[0]));
  const host = new WorkerHostAPI({ instanceId: templateId, userId: "u1", manifest, post: () => undefined });
  await host.init();
  let schema: unknown = null;
  host.ui.render = (json) => { schema = JSON.parse(json); };
  host.ui.renderSchema = (next) => { schema = next; };
  const engine = new AutolangEngineAdapter({
    instanceId: templateId, manifest, source: template.files[template.entry], modules: {},
    host, setEvent: (event) => host.setEvent(event),
  });
  expect(await engine.init()).toMatchObject({ ok: true });
  expect(await engine.run()).toMatchObject({ ok: true });
  const send = async (type: "change" | "click" | "shortcut", nodeId: string, value = "") => {
    expect(await engine.dispatchEvent({ type, nodeId, value, seq: 0 })).toMatchObject({ ok: true });
  };
  return {
    send,
    value: (id: string) => findNode(schema, id)?.value,
    screen: () => JSON.stringify(schema),
    stop: async () => {
      engine.destroy();
      await host.shutdown();
    },
  };
}

let app: Awaited<ReturnType<typeof startApp>> | null = null;

async function stopApp() {
  await app?.stop();
  app = null;
}

describe("starter app update", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await removeCustomApp("calculator");
  });

  it("still offers the update for an untouched copy whose install record lost its hash", async () => {
    const template = PROJECT_TEMPLATES.find((item) => item.id === "calculator")!;
    const old = "class App extends Application {}";
    vi.spyOn(RELEASED_STARTER_HASHES.calculator, "includes").mockImplementation(
      (hash) => hash === computeFilesHash({ [template.entry]: old }),
    );
    const manifest = buildProjectManifest({ ...template, version: "1.0.0", authorName: template.author });
    const entry = async () => (await listAppRegistryEntries()).find((item) => item.id === "calculator");

    await saveCustomApp(manifest, old, {}, { replace: true });
    expect(await entry()).toMatchObject({ modified: false, updateAvailable: true });

    await saveCustomApp(manifest, old + "\n// sửa", {}, { replace: true });
    expect(await entry()).toMatchObject({ modified: true });
  });
});

describe("calculator template", () => {
  beforeEach(async () => { app = await startApp("calculator"); }, 30_000);
  afterEach(stopApp);

  const type = (value: string) => app!.send("change", "calc.expr", value);
  const shown = () => String(app!.value("calc.expr") ?? "");
  const evaluate = async (expression: string) => {
    await type(expression);
    await app!.send("shortcut", "calc.eval", "Enter");
    return shown();
  };

  it.each([
    ["9999999999999+1", "10000000000000"],
    ["0.1+0.2", "0.3"],
    ["2+3*4", "14"],
    ["9007199254740991+0", "9007199254740991"],
    ["1234567890*10", "12345678900"],
    ["1/3", "0.3333333333"],
    ["1/3*3", "1"],
    ["0-1/3", "-0.3333333333"],
    ["123456.123456789+0", "123456.123456789"],
    ["1.99999999999999-1", "1"],
    ["2000000000.5+1", "2000000001.5"],
    ["10^20", "100000000000000000000"],
    ["0.000001*1", "0.000001"],
  ])("evaluates %s", async (expression, expected) => {
    expect(await evaluate(expression)).toBe(expected);
  });

  it("keeps the initial 0 out of the text field", async () => {
    expect(shown()).toBe("");
    await type("70");
    expect(shown()).toBe("70");
    expect(await evaluate("2-2")).toBe("");
  });

  // Every event rebuilds the app object, so plain fields lose what was typed.
  it("keeps the converter inputs while other fields are edited", async () => {
    await app!.send("shortcut", "calc.mode.conv", "Alt+3");
    await app!.send("change", "conv.group", "Khối lượng");
    await app!.send("change", "conv.input", "5000");
    await app!.send("change", "conv.from", "g");
    await app!.send("change", "conv.to", "kg");
    expect(app!.screen()).toContain("5000 g = 5 kg");
  });
});

describe("focus clock template", () => {
  beforeEach(async () => { app = await startApp("focus-clock"); }, 30_000);
  afterEach(stopApp);

  it("stays on the settings tab and keeps every edited duration", async () => {
    await app!.send("click", "tab.settings");
    await app!.send("change", "cfg.focus", "1");
    await app!.send("change", "cfg.focus", "10");
    await app!.send("change", "cfg.short", "7");
    expect([app!.value("cfg.focus"), app!.value("cfg.short")]).toEqual(["10", "7"]);
    await app!.send("click", "tab.timer");
    expect(app!.screen()).toContain("10:00");
  });
});
