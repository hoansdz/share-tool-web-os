import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeFilesHash, listAppRegistryEntries } from "@/apps/app-registry";
import { removeCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { parseManifest } from "@/runtime/contracts/manifest";
import { dbList, dbPut } from "@/runtime/api/os-api";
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
async function startApp(templateId: string, setup?: (host: WorkerHostAPI) => void) {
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
  setup?.(host);
  let schema: unknown = null;
  host.ui.render = (json) => { schema = JSON.parse(json); };
  host.ui.renderSchema = (next) => { schema = next; };
  const engine = new AutolangEngineAdapter({
    instanceId: templateId, manifest, source: template.files[template.entry],
    modules: Object.fromEntries(Object.entries(template.files).filter(([path]) => path !== template.entry)),
    host, setEvent: (event) => host.setEvent(event),
  });
  expect(await engine.init()).toMatchObject({ ok: true });
  expect(await engine.run()).toMatchObject({ ok: true });
  const send = async (type: "change" | "click" | "shortcut", nodeId: string, value = "") => {
    expect(await engine.dispatchEvent({ type, nodeId, value, seq: 0 })).toMatchObject({ ok: true });
  };
  return {
    host,
    send,
    reopen: async () => { expect(await engine.run()).toMatchObject({ ok: true }); },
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

  it("opens on the clock after being closed on the settings tab", async () => {
    await app!.send("click", "tab.settings");
    expect(app!.value("cfg.focus")).toBeDefined();
    await app!.reopen();
    expect(app!.value("cfg.focus")).toBeUndefined();
    expect(app!.screen()).toContain("25:00");
    // Other tabs are still remembered.
    await app!.send("click", "tab.history");
    await app!.reopen();
    expect(app!.screen()).toContain("focus.history.search");
  });
});

// OsDb wraps each value in { id, value, ... }; both apps used to read the
// fields one level too high, so everything saved earlier was gone on reopen.
describe("saved history", () => {
  afterEach(stopApp);

  it("shows calculations from earlier sessions with their own time", async () => {
    app = await startApp("calculator", (host) => {
      for (let i = 0; i < 12; i++) {
        dbPut(host, "calc_history", `c-${i}`, {
          id: `c-${i}`, expr: `${i}+100`, result: String(i + 100), mode: "Cơ bản",
          at: `2026-01-${10 + i} 08:00`, timestampMs: 1_767_000_000_000 + i * 86_400_000,
        });
      }
      // Rebuilt by the old version from a row that is still there.
      dbPut(host, "calc_history", "mig-0", {
        id: "mig-0", expr: "3+100", result: "103", mode: "Cơ bản",
        at: "2026-12-23 03:25", timestampMs: 1_797_971_110_264,
      });
    });
    await app.send("shortcut", "calc.mode.hist", "Alt+5");
    const screen = app.screen();
    expect(screen).toContain("Tìm thấy 12 phép tính");
    expect(screen).toContain("2026-01-10 08:00");
    expect(screen).not.toContain("2026-12-23 03:25");
    expect(screen.indexOf("11+100")).toBeLessThan(screen.indexOf("10+100"));
  }, 30_000);

  it("drops the oldest calculation instead of growing past the limit", async () => {
    app = await startApp("calculator", (host) => {
      for (let i = 0; i < 200; i++) {
        dbPut(host, "calc_history", `c-${i}`, {
          id: `c-${i}`, expr: `${i}+1`, result: String(i + 1), mode: "Cơ bản", at: "x", timestampMs: 1_000 + i,
        });
      }
    });
    await app.send("change", "calc.expr", "2*21");
    await app.send("shortcut", "calc.eval", "Enter");
    const saved = dbList<{ expr: string }>(app.host, "calc_history").map((row) => row.value.expr);
    expect(saved).toHaveLength(200);
    expect(saved).toContain("2*21");
    expect(saved).not.toContain("0+1");
  }, 30_000);

  it("shows focus sessions from earlier runs", async () => {
    app = await startApp("focus-clock", (host) => {
      for (const [i, task] of ["Viết báo cáo", "Đọc sách"].entries()) {
        dbPut(host, "focus_sessions", `fs-${i}`, {
          id: `fs-${i}`, task, mode: "Tập trung", modeKey: "focus", durationMinutes: 25,
          at: `2026-01-1${i} 08:00`, timestampMs: 1_768_000_000_000 + i * 86_400_000, completedAuto: true,
        });
      }
    });
    await app.send("click", "tab.history");
    const screen = app.screen();
    expect(screen).toContain("Viết báo cáo");
    expect(screen.indexOf("Đọc sách")).toBeLessThan(screen.indexOf("Viết báo cáo"));
  }, 30_000);
});

// The app used to copy every record into OsDb before writing its own file, so
// one OsDb limit (32 KB a record, 2000 records) stopped the real save.
describe("note template saving", () => {
  afterEach(stopApp);

  it("saves a note longer than one OsDb record", async () => {
    const long = "Nội dung dài. ".repeat(4_000);
    app = await startApp("note", (host) => {
      host.data.writeText("notes.json", JSON.stringify([
        { id: "n_1", title: "Dài", category: "Công việc", pinned: false, content: long, updatedAt: "2026-01-01 08:00" },
      ]));
      host.state.set("seeded", "1");
      host.state.set("note.selected", "n_1");
    });
    await app.send("change", "note.title.n_1", "Tên mới");
    const saved = JSON.parse(app.host.data.readText("notes.json")) as Array<{ title: string; content: string }>;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ title: "Tên mới", content: long });
  }, 60_000);

  it("keeps saved notes when only the first-run flag is missing", async () => {
    app = await startApp("note", (host) => {
      host.data.writeText("notes.json", JSON.stringify([
        { id: "n_9", title: "Ghi chú thật", category: "Công việc", pinned: false, content: "abc", updatedAt: "2026-01-01 08:00" },
      ]));
    });
    expect(app.host.data.readText("notes.json")).toContain("Ghi chú thật");
    expect(app.host.data.exists("schedules-v2.json")).toBe(0);
  }, 60_000);

  it("keeps a copy of a notes file it cannot read", async () => {
    app = await startApp("note", (host) => {
      host.data.writeText("notes.json", "[{hỏng");
      host.state.set("seeded", "1");
    });
    expect(app.host.data.readText("notes.json.unreadable")).toBe("[{hỏng");
  }, 60_000);

  it("removes the old OsDb copies", async () => {
    app = await startApp("note", (host) => {
      host.data.writeText("notes.json", "[]");
      dbPut(host, "note_notes", "n_1", { id: "n_1" });
    });
    expect(dbList(app.host, "note_notes")).toHaveLength(0);
  }, 60_000);
});

describe("Notepad++ template", () => {
  afterEach(stopApp);

  const tab = (path: string, text: string, saved: string) =>
    ({ id: "tab_1", path, title: "a.txt", text, saved, lang: "auto" });
  const start = (tabs: unknown[], files: Record<string, string>) => startApp("notepad-pro", (host) => {
    for (const [path, text] of Object.entries(files)) host.fs.writeText(path, text);
    host.data.writeText("npp_tabs.json", JSON.stringify(tabs));
    host.state.set("npp.activeTabId", "tab_1");
  });
  const tabs = () => JSON.parse(app!.host.data.readText("npp_tabs.json")) as { id: string; path: string; text: string }[];

  it("saves unsaved text when its tab is closed", async () => {
    app = await start([tab("Documents/a.txt", "mới", "cũ")], { "Documents/a.txt": "cũ" });
    const tabsId = app.screen().match(/"type":"tabs","id":"([^"]+)"/)![1];
    await app.send("click", `${tabsId}:close`, "tab_1");
    expect(tabs()).toHaveLength(0);
    expect(app.host.fs.readText("Documents/a.txt")).toBe("mới");
  }, 60_000);

  it("shows the newest file in a tab without edits", async () => {
    app = await start([tab("Documents/a.txt", "cũ", "cũ")], { "Documents/a.txt": "bản mới" });
    expect(tabs()[0].text).toBe("bản mới");
  }, 60_000);

  it("does not replace an existing file through Save as", async () => {
    app = await start([tab("Documents/a.txt", "a", "a")], { "Documents/a.txt": "a", "Documents/b.txt": "b" });
    const button = (label: string) => app!.screen().match(new RegExp(`"type":"button","id":"([^"]+)","label":"${label}"`))![1];
    await app.send("click", button("Lưu thành"));
    const input = app.screen().match(/"type":"input","id":"([^"]+)","label":"Đường dẫn trong ~\/"/)![1];
    await app.send("change", input, "Documents/b.txt");
    await app.send("click", button("Lưu tệp"));
    expect(app.host.fs.readText("Documents/b.txt")).toBe("b");
    expect(tabs()[0].path).toBe("Documents/a.txt");
  }, 60_000);
});
