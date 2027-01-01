import { afterEach, describe, expect, it } from "vitest";
import { parseManifest } from "../contracts/manifest";
import { AutolangEngineAdapter } from "../worker/engine/autolang/AutolangEngineAdapter";
import { WorkerHostAPI } from "../worker/host/WorkerHostAPI";
import { createOsApi } from "./os-api";

const manifest = parseManifest({
  id: "data-safety",
  name: "Data Safety",
  version: "1.0.0",
  author: { name: "Test" },
  engine: "autolang",
  entry: "main.atl",
});

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function makeHost() {
  const host = new WorkerHostAPI({ instanceId: "data-safety", userId: "u1", manifest, post: () => undefined });
  await host.init();
  cleanups.push(() => host.shutdown());
  return host;
}

async function makeApp(host: WorkerHostAPI, body: string, imports = "") {
  let schema = "";
  host.ui.render = (json) => { schema = json; };
  host.ui.renderSchema = (next) => { schema = JSON.stringify(next); };
  const engine = new AutolangEngineAdapter({
    instanceId: "data-safety",
    manifest,
    source: `${imports}
class SafetyApp extends Application {
    var log: String = rememberSaveable("log", "")
    constructor() { super() }
    ${body}
}
`,
    host,
    setEvent: (evt) => host.setEvent(evt),
  });
  cleanups.push(() => engine.destroy());
  expect((await engine.init()).error).toBeUndefined();
  return { engine, result: await engine.run(), schema: () => schema };
}

const SHOW_LOG = `@override
    fun onBuild(): Widget { return Text("log=" + this.log + ".") }`;

describe("OsDb keeps what it cannot read", () => {
  it("copies a damaged collection before the next save replaces it", async () => {
    const host = await makeHost();
    const api = createOsApi(host);
    api.db.put("notes", "n1", { title: "One" });
    const path = "db/notes.json";
    expect(host.data.exists(path)).toBe(1);
    host.data.writeText(path, '[{"id":"n1",');

    expect(createOsApi(host).db.list("notes")).toEqual([]);
    expect(host.data.exists(`${path}.unreadable`)).toBe(0);
    api.db.put("notes", "n2", { title: "Two" });
    expect(host.data.readText(`${path}.unreadable`)).toBe('[{"id":"n1",');
    expect(api.db.list("notes").map((record) => record.id)).toEqual(["n2"]);

    // The next healthy save leaves the copy alone.
    api.db.put("notes", "n3", { title: "Three" });
    expect(host.data.readText(`${path}.unreadable`)).toBe('[{"id":"n1",');
  });

  it("does not save when the copy cannot be written", async () => {
    const host = await makeHost();
    const api = createOsApi(host);
    api.db.put("notes", "n1", 1);
    const path = "db/notes.json";
    expect(host.data.exists(path)).toBe(1);
    host.data.writeText(path, "broken");
    const write = host.data.writeText.bind(host.data);
    host.data.writeText = (target, text) => {
      if (target.endsWith(".unreadable")) throw new Error("full");
      write(target, text);
    };
    expect(() => api.db.put("notes", "n2", 2)).toThrow();
    expect(host.data.readText(path)).toBe("broken");
  });

  it("refuses to patch a value that is not an object, and sorts by stored fields", async () => {
    const api = createOsApi(await makeHost());
    api.db.put("items", "list", [1, 2]);
    expect(() => api.db.update("items", "list", { a: 1 })).toThrow(/put/);
    expect(api.db.get("items", "list")?.value).toEqual([1, 2]);

    api.db.put("books", "a", { title: "Zebra", pages: 9 });
    api.db.put("books", "b", { title: "Apple", pages: 120 });
    api.db.put("books", "c", {});
    const ids = (sortBy: string, sortDir: "asc" | "desc") =>
      api.db.query("books", { sortBy, sortDir }).items.map((record) => record.id);
    expect(ids("title", "asc")).toEqual(["b", "a", "c"]);
    expect(ids("pages", "asc")).toEqual(["a", "b", "c"]);
    expect(ids("pages", "desc")).toEqual(["b", "a", "c"]);
    expect(ids("id", "desc")).toEqual(["c", "b", "a"]);
  });
});

describe("OsPreferences keeps other settings", () => {
  const SET = `@override
    fun onCreate() { OsPreferences.setString("lang", "vi") }
    ${SHOW_LOG}`;

  it("adds to the settings already saved", async () => {
    const host = await makeHost();
    host.data.writeText("preferences.json", '{"size":14}');
    const { result } = await makeApp(host, SET);
    expect(result.ok).toBe(true);
    expect(JSON.parse(host.data.readText("preferences.json"))).toEqual({ size: 14, lang: "vi" });
  });

  it("copies a damaged file first", async () => {
    const host = await makeHost();
    host.data.writeText("preferences.json", '{"size":');
    const { result } = await makeApp(host, SET);
    expect(result.ok).toBe(true);
    expect(host.data.readText("preferences.json.unreadable")).toBe('{"size":');
    expect(JSON.parse(host.data.readText("preferences.json"))).toEqual({ lang: "vi" });
  });

  it("fails instead of erasing everything when the read fails", async () => {
    const host = await makeHost();
    host.data.writeText("preferences.json", '{"size":14}');
    const read = host.data.readText.bind(host.data);
    host.data.readText = () => { throw new Error("disk"); };
    const { result } = await makeApp(host, SET);
    expect(result.ok).toBe(false);
    expect(read("preferences.json")).toBe('{"size":14}');
  });
});

describe("SDK answers that say when there is nothing", () => {
  it("returns null instead of a value that looks real", async () => {
    const host = await makeHost();
    const { result, schema } = await makeApp(
      host,
      `@override
    fun onCreate() {
        if (OsDb.getOrNull("items", "none") == null) { this.log = this.log + "1" }
        if (OsDb.updateOrNull("items", "none", "{}") == null) { this.log = this.log + "2" }
        OsDb.put("items", "a", "{\\"n\\":1}")
        if (OsDb.getOrNull("items", "a") != null) { this.log = this.log + "3" }
        if (OsTime.addDaysOrNull("hôm qua", 1) == null) { this.log = this.log + "4" }
        if (OsTime.diffDaysOrNull("hôm qua") == null) { this.log = this.log + "5" }
        val next = OsTime.addDaysOrNull("2026-12-31 08:00", 1)
        if (next != null) { this.log = this.log + next }
    }
    ${SHOW_LOG}`,
      '@import("os/db")',
    );
    expect(result.error).toBeUndefined();
    expect(schema()).toContain("log=123452027-01-01");
  });

  it("readJsonOrThrow throws on damaged text and leaves the file alone", async () => {
    const host = await makeHost();
    host.data.writeText("scores.json", "[1,");
    const { result, schema } = await makeApp(
      host,
      `@override
    fun onCreate() {
        this.log = OsData.readJsonOrThrow<Int>("missing.json", 7).toString()
        try {
            OsData.readJsonListOrThrow<Int>("scores.json")
            this.log = this.log + "read"
        } catch (e) {
            this.log = this.log + "threw"
        }
    }
    ${SHOW_LOG}`,
    );
    expect(result.error).toBeUndefined();
    expect(schema()).toContain("log=7threw.");
    expect(host.data.readText("scores.json")).toBe("[1,");
  });
});

describe("dialog results", () => {
  it("reach onDialogResult with the request id and the answer", async () => {
    const host = await makeHost();
    const { engine, schema } = await makeApp(
      host,
      `@override
    fun onDialogResult(id: String, result: String) { this.log = this.log + id + "=" + result }
    ${SHOW_LOG}`,
    );
    const answered = await engine.dispatchEvent({ type: "dialogresult", nodeId: "ask", value: "1", seq: 1 });
    expect(answered.ok).toBe(true);
    expect(schema()).toContain("log=ask=1.");
  });
});
