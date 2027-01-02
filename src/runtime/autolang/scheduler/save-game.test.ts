import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACompiler } from "autolang-compiler";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import { buildProjectSchedules } from "@/runtime/autolang/scheduler";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { HostAPI } from "@/runtime/contracts/host-api";
import { validateUiJson } from "@/runtime/contracts/ui";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { AsyncRequests } from "@/runtime/worker/host/async-requests";
import { generateServerSdkForSchedule } from "./codegen";
import { OS_TASK_SERVER_SDK_SOURCE, createServerTaskNativeMethods } from "./sdk/server/os-task";
import { OS_CLOUD_SDK_SOURCE, createCloudNativeBindings } from "./sdk/shared/os-cloud";

const ROOT = resolve(process.cwd(), "public/apps/save-game");
const CODE = "abcd1234efgh5678";
const PATH = `saves/space-run/${CODE}.json`;

function loadFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of readdirSync(ROOT, { recursive: true }) as string[]) {
    const full = resolve(ROOT, name);
    if (statSync(full).isFile() && /\.(atl|json)$/.test(name) && !name.endsWith(".webos-project.json")) {
      files[relative(ROOT, full).replace(/\\/g, "/")] = readFileSync(full, "utf8");
    }
  }
  return files;
}

/** Same answers as the server: only files exist, `list` gives the direct children. */
function cloudOf(store: Map<string, string>) {
  return {
    readText: (p: string) => {
      const text = store.get(p);
      if (text === undefined) throw new Error("FILE_NOT_FOUND: " + p);
      return text;
    },
    writeText: (p: string, text: string) => { store.set(p, text); return true; },
    exists: (p: string) => store.has(p),
    delete: (p: string) => store.delete(p),
    list: (dir: string) => {
      const children = new Map<string, Record<string, unknown>>();
      for (const [key, text] of store) {
        if (!key.startsWith(`${dir}/`)) continue;
        const [name, ...rest] = key.slice(dir.length + 1).split("/");
        const isDir = rest.length > 0;
        children.set(name, { name, path: `${dir}/${name}`, isDir, size: isDir ? 0 : text.length, updatedAt: isDir ? "" : "2027-01-02T03:04:05.123Z" });
      }
      return JSON.stringify([...children.values()]);
    },
  } as unknown as HostAPI["cloud"];
}

type Output = { status: string; version: number; data: string; savedAt: number; message: string };

async function call(store: Map<string, string>, input: Record<string, unknown>): Promise<Output> {
  const files = loadFiles();
  const build = await buildProjectSchedules(files);
  const entry = build.discovery.schedules.find((s) => s.name === "syncSave")!;
  const compiler = await ACompiler.create({
    limits: { maxOpcodeCount: 5_000_000, maxMemoryBytes: 64 * 1024 * 1024, enableGC: true },
    libraries: { file: { enabled: false }, http: { enabled: false } },
  });
  const errors: string[] = [];
  compiler.setOnError((err: string) => errors.push(err));
  compiler.setOnWarning(null);
  let output = "";
  compiler.registerBuiltInLibrary("os_task_sdk", OS_TASK_SERVER_SDK_SOURCE, { autoImport: true }, createServerTaskNativeMethods({
    getId: () => "t", getName: () => "t", getRunId: () => "r", log: () => undefined,
    setMessage: () => undefined, setProgress: () => undefined, isCancelled: () => false, fail: () => undefined,
    getCheckpoint: () => "", setCheckpoint: () => undefined,
    // The server fills in the defaults of the manifest.
    getInputJson: () => JSON.stringify({ game: "space-run", code: CODE, version: 0, data: "", ...input }),
    setOutputJson: (json) => { output = json; },
  }));
  compiler.registerBuiltInLibrary("__scheduler_server_syncSave", generateServerSdkForSchedule(entry).source, { autoImport: true });
  compiler.registerBuiltInLibrary("os_cloud_sdk", OS_CLOUD_SDK_SOURCE, { autoImport: true }, createCloudNativeBindings(cloudOf(store)));
  compiler.registerBuiltInLibrary("shared/saves", files["shared/saves.atl"], { autoImport: false });
  try {
    const compiled = await compiler.compile(entry.sourcePath, entry.source);
    expect(compiled && !compiler.hasCompilerError(), errors.join("\n")).toBe(true);
    await compiler.run();
    expect(compiler.hasException() ? compiler.getException()?.message : "").toBe("");
  } finally {
    compiler.dispose();
  }
  return JSON.parse(output) as Output;
}

describe("Lưu game: syncSave", () => {
  it("builds without errors and can be opened as an API link", async () => {
    const files = loadFiles();
    const build = await buildProjectSchedules(files);
    expect(build.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(build.discovery.schedules.map((s) => s.name)).toEqual(["syncSave"]);
    const schedule = JSON.parse(files["schedule/syncSave.manifest.json"]);
    expect(schedule.export).toEqual({ rateLimitPerMinute: 30 });
    // Two runs at once could both pass the version check.
    expect(schedule.execution.maxConcurrent).toBe(1);
    const diagnostics = await checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files });
    expect(diagnostics.filter((d) => d.severity !== "info")).toEqual([]);
  }, 30000);

  it("saves, loads back with the code typed another way, and saves again", async () => {
    const store = new Map<string, string>();
    const first = await call(store, { action: "save", data: '{"level":3,"name":"Bé \\"Na\\""}' });
    expect(first).toMatchObject({ status: "saved", version: 1, data: "" });
    expect(first.savedAt).toBeGreaterThan(1_700_000_000_000);
    expect([...store.keys()]).toEqual([PATH]);
    expect(await call(store, { action: "load", code: "ABCD-1234-EFGH-5678" }))
      .toMatchObject({ status: "loaded", version: 1, data: '{"level":3,"name":"Bé \\"Na\\""}', savedAt: first.savedAt });
    expect(await call(store, { action: "save", version: 1, data: "b" })).toMatchObject({ status: "saved", version: 2 });
  }, 30000);

  it("keeps the newer save when a game sends an old version", async () => {
    const store = new Map<string, string>();
    await call(store, { action: "save", data: "a" });
    await call(store, { action: "save", version: 1, data: "b" });
    for (const version of [0, 1, 5]) {
      expect(await call(store, { action: "save", version, data: "old" })).toMatchObject({ status: "conflict", version: 2, data: "b" });
    }
    // The answer was lost and the game sends the same save again.
    expect(await call(store, { action: "save", version: 1, data: "b" })).toMatchObject({ status: "saved", version: 2 });
    expect(JSON.parse(store.get(PATH)!)).toMatchObject({ version: 2, data: "b" });
  }, 60000);

  it("answers without writing when there is nothing to load or the request is wrong", async () => {
    const store = new Map<string, string>();
    expect(await call(store, { action: "load" })).toMatchObject({ status: "not_found", version: 0, data: "" });
    const wrong = [
      { action: "xoa" }, { action: "save" }, { action: "save", data: "a", version: -1 }, { action: "save", data: "x".repeat(60001) },
      { action: "save", data: "a", code: "ngan" }, { action: "save", data: "a", code: "../../../../secrets" },
      { action: "save", data: "a", game: "../khac" }, { action: "save", data: "a", game: "" }, { action: "save", data: "a", game: "Space" },
    ];
    for (const input of wrong) {
      const result = await call(store, input);
      expect(result.status, JSON.stringify(input).slice(0, 80)).toBe("invalid");
      expect(result.message).not.toBe("");
    }
    expect(store.size).toBe(0);
  }, 90000);

  it("stops new players when a game is full but still saves for the old ones", async () => {
    const store = new Map<string, string>();
    for (let i = 0; i < 1000; i += 1) store.set(`saves/space-run/player${String(i).padStart(10, "0")}.json`, '{"version":1,"savedAt":1,"data":"a"}');
    expect(await call(store, { action: "save", data: "a" })).toMatchObject({ status: "full" });
    expect(await call(store, { action: "save", code: "player0000000007", version: 1, data: "b" })).toMatchObject({ status: "saved", version: 2 });
    const games = new Map<string, string>();
    for (let i = 0; i < 20; i += 1) games.set(`saves/game-${i}/${CODE}.json`, "{}");
    expect(await call(games, { action: "save", data: "a" })).toMatchObject({ status: "full" });
  }, 60000);
});

type Node = Record<string, unknown>;

function find(node: unknown, match: (n: Node) => boolean): Node | null {
  if (!node || typeof node !== "object") return null;
  if (!Array.isArray(node) && match(node as Node)) return node as Node;
  for (const value of Object.values(node)) {
    const hit = find(value, match);
    if (hit) return hit;
  }
  return null;
}

async function openApp(store: Map<string, string>, cloud = cloudOf(store)) {
  const files = loadFiles();
  const manifest = parseManifest(JSON.parse(files["manifest.json"]), "save-game");
  let rendered = "";
  // Loading states count too: the shell rejects the whole app on one invalid frame.
  const invalid: string[] = [];
  let current: { type: string; nodeId: string; value: string } | null = null;
  let seq = 0;
  let clipboard = "";
  const state = new Map<string, string>();
  const pending = new Set<Promise<void>>();
  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T,>(work: () => Promise<T>) => {
    const next = chain.then(work);
    chain = next.catch(() => undefined);
    return next;
  };
  const requests = new AsyncRequests((deliver) => {
    const job = queue(async () => {
      await deliver(async (nodeId) => {
        await adapter.dispatchEvent({ seq: ++seq, type: "asyncresult", nodeId, value: "" });
      });
    });
    pending.add(job);
    void job.finally(() => pending.delete(job));
  });
  const host = {
    notify: () => undefined, log: () => undefined,
    clipboard: { get: () => clipboard, set: (t: string) => { clipboard = t; }, clear: () => undefined, hasText: () => false },
    ui: {
      render: (json: string) => {
        rendered = json;
        const valid = validateUiJson(json);
        if (!valid.ok) invalid.push(JSON.stringify(valid));
      },
      hasEvent: () => (current ? 1 : 0),
      eventType: () => current?.type ?? "", eventNode: () => current?.nodeId ?? "", eventValue: () => current?.value ?? "",
    },
    state: {
      has: (k: string) => state.has(k), keys: () => [...state.keys()], get: (k: string) => state.get(k) ?? "",
      set: (k: string, v: string) => void state.set(k, v), remove: (k: string) => void state.delete(k), clear: () => state.clear(),
    },
    data: { exists: () => 0, readText: () => "", writeText: () => undefined, remove: () => 0, mkdir: () => 1, list: () => "[]", stat: () => "", usage: () => 0, clear: () => undefined },
    env: { profileJson: () => "{}" },
    json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
    cloud, async: requests,
  } as unknown as HostAPI;
  const modules = Object.fromEntries(Object.entries(files).filter(([k]) => k !== "manifest.json" && k !== manifest.entry));
  const adapter: AutolangEngineAdapter = new AutolangEngineAdapter({
    instanceId: "save-game-test", manifest, source: files[manifest.entry], modules, host,
    setEvent: (ev) => { current = ev ? { type: ev.type, nodeId: ev.nodeId ?? "", value: ev.value ?? "" } : null; },
  });
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
      await chain;
      await Promise.allSettled([...pending]);
    }
    expect(invalid).toEqual([]);
  };
  expect((await adapter.init()).error).toBeUndefined();
  expect((await queue(() => adapter.run())).error).toBeUndefined();
  const first = rendered;
  await settle();
  const send = async (type: "click" | "change", nodeId: string, value = "") => {
    expect((await queue(() => adapter.dispatchEvent({ seq: ++seq, type, nodeId, value }))).error).toBeUndefined();
    await settle();
  };
  return {
    first, text: () => rendered, node: (match: (n: Node) => boolean) => find(JSON.parse(rendered), match),
    click: (id: string) => send("click", id), type: (id: string, value: string) => send("change", id, value),
    clipboard: () => clipboard,
    close: async () => { await requests.shutdown(); adapter.destroy(); },
  };
}

describe("Lưu game: screen", () => {
  it("opens a game, finds a save by its code, shows it and deletes it only after a confirmation", async () => {
    const store = new Map([
      [PATH, '{"version":4,"savedAt":1798859045000,"data":"{\\"level\\":9}"}'],
      ["saves/space-run/zzzz1234efgh5678.json", '{"version":1,"savedAt":1,"data":"a"}'],
    ]);
    const app = await openApp(store);
    try {
      expect(app.first).toContain("skeleton");
      await app.click("save-game.game.space-run");
      expect(app.text()).toContain("2 bản lưu");
      await app.type("save-game.search", "ABCD-1234");
      expect(app.text()).toContain("1 bản lưu");
      await app.click(`save-game.save.${CODE}`);
      expect(app.node((n) => n.type === "modal" && n.title === "Bản lưu")?.open).toBe(true);
      expect(app.text()).toContain("ABCD-1234-EFGH-5678");
      await app.click("save-game.copy");
      expect(app.clipboard()).toBe('{"level":9}');
      await app.click("save-game.delete");
      expect(store.has(PATH)).toBe(true);
      await app.click("save-game.delete.confirm");
      expect([...store.keys()]).toEqual(["saves/space-run/zzzz1234efgh5678.json"]);
      expect(app.node((n) => n.type === "modal" && n.title === "Bản lưu")?.open).toBe(false);
      expect(app.node((n) => n.id === `save-game.save.${CODE}`)).toBeNull();
    } finally {
      await app.close();
    }
  }, 60000);

  it("explains how to connect when empty, and shows a load error instead of an empty list", async () => {
    const empty = await openApp(new Map());
    try {
      expect(empty.text()).toContain("Chưa có game nào");
      await empty.click("save-game.guide.empty");
      expect(empty.node((n) => n.type === "modal" && n.title === "Kết nối game")?.open).toBe(true);
    } finally {
      await empty.close();
    }
    const broken = await openApp(new Map(), { list: () => { throw new Error("mất mạng"); } } as unknown as HostAPI["cloud"]);
    try {
      expect(broken.text()).toContain("Không tải được danh sách");
      expect(broken.text()).not.toContain("Chưa có game nào");
    } finally {
      await broken.close();
    }
  }, 60000);
});
