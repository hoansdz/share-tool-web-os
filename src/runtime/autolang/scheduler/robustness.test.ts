import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deployProjectSchedules } from "@/apps/native/studio/scheduler/deploy-service";
import {
  discoverScheduleProject,
  executeScheduleLocally,
  generateServerSdkForSchedule,
  parseObjectJsonSchema,
  validateScheduleBoundaries,
} from "./index";
import { extractImportsWithPositions } from "./manifest/boundaries";
import { parseJsonAst } from "./manifest/json-ast";
import { SchedulerHttpTransport } from "./transport/http-transport";
import { subscribeSchedulerEvents } from "./transport/sse-client";

function schedule(source: string, manifest: Record<string, unknown>) {
  const discovery = discoverScheduleProject({
    "main.atl": "",
    "schedule/job.atl": source,
    "schedule/job.manifest.json": JSON.stringify({ version: 1, ...manifest }),
  });
  expect(discovery.errors).toEqual([]);
  return discovery.schedules[0];
}

const run = (source: string, manifest: Record<string, unknown>, input: Record<string, unknown> = {}) =>
  executeScheduleLocally(schedule(source, manifest), { taskName: "t", input });

afterEach(() => vi.unstubAllGlobals());

describe("Generated SDK on the real compiler", () => {
  it("lets optional input and output fields be left out", async () => {
    const res = await run(
      `val i = getInput()\nsetOutput(seen = if (i.note == null) "none" else "some")`,
      {
        input: { note: { type: "String", required: false } },
        output: { seen: { type: "String" }, extra: { type: "Int", required: false } },
      },
      { note: null },
    );
    expect(res.error).toBeUndefined();
    expect(res.output).toEqual({ seen: "none" });
  });

  it("builds nested object defaults in constructor order, nullable or not", async () => {
    const box = {
      type: "object",
      properties: {
        label: { type: "string", default: "x" },
        size: { type: "integer" },
        hint: { type: "string" },
      },
      required: ["size"],
      additionalProperties: false,
      default: { label: "L", size: 7 },
    };
    const res = await run(`setOutput()`, {
      input: { type: "object", properties: {} },
      output: { type: "object", properties: { a: box, b: { ...box, type: ["object", "null"] } } },
    });
    expect(res.error).toBeUndefined();
    expect(res.output).toEqual({ a: { label: "L", size: 7 }, b: { label: "L", size: 7 } });
  });

  it("keeps special characters and extreme numbers in defaults", async () => {
    const text = "a${b} $c $5 $$ \"q\" \\n\n\t\u0001\u2028é😀$";
    const res = await run(`setOutput()`, {
      output: {
        text: { type: "String", default: text },
        list: { type: "String[]", default: ["$x", "y"] },
        big: { type: "Double", default: 1e21 },
        tiny: { type: "Double", default: 1.5e-7 },
        whole: { type: "Double", default: -3 },
        grid: { type: "Int[][]", default: [[1], [2, 3]] },
      },
    });
    expect(res.error).toBeUndefined();
    expect(res.output).toEqual({ text, list: ["$x", "y"], big: 1e21, tiny: 1.5e-7, whole: -3, grid: [[1], [2, 3]] });
  });

  it("round-trips nested objects, nulls and precise numbers through the generated classes", async () => {
    const line = { type: "object", properties: { name: { type: "string" }, price: { type: "number" }, note: { type: "string" } }, required: ["name", "price"] };
    const shape = { type: "object", properties: { head: line, lines: { type: "array", items: line } }, required: ["head", "lines"] };
    const input = {
      head: { name: 'a"\\\n\u0001é😀', price: 1.23456789012345 },
      lines: [{ name: "b", price: 1.5e-7, note: "n" }, { name: "c", price: 1234567890123.5 }],
    };
    const res = await run(`val all: Json = getInput()\nsetOutput(all)`, { input: shape, output: shape }, input);
    expect(res.error).toBeUndefined();
    expect(res.output).toMatchObject(input);
  });

  it("hands the input of a schedule without a manifest to the script's own @json class", async () => {
    const source = `@json
class In(val id: String, val count: Int, val note: String?)
@json
class Out(val label: String, val total: Int)
val inp: In = getInput()
setOutput(Out(if (inp.note == null) inp.id else "noted", inp.count * 2))`;
    const entry = discoverScheduleProject({ "main.atl": "", "schedule/job.atl": source }).schedules[0];
    const ok = await executeScheduleLocally(entry, { taskName: "t", input: { id: "a", count: 21 } });
    expect(ok.error).toBeUndefined();
    expect(ok.output).toEqual({ label: "a", total: 42 });
    const missing = await executeScheduleLocally(entry, { taskName: "t", input: { id: "a" } });
    expect(missing.status).toBe("FAILED");
    expect(missing.error).toContain("count");
  });

  it("reports a script that never returns as TIMEOUT", async () => {
    const res = await run(`var i = 0\nwhile (true) { i = i + 1 }`, { execution: { timeoutSeconds: 1 } });
    // The instruction limit may end the loop first on a fast machine.
    if (/instruction limit/i.test(res.error ?? "")) return;
    expect(res).toMatchObject({ status: "TIMEOUT" });
  }, 15000);

  it("matches the SDK that the Go executor tests run", () => {
    const dir = resolve(process.cwd(), "server/internal/worker/testdata");
    const read = (name: string) => readFileSync(resolve(dir, name), "utf8").replace(/\r\n/g, "\n");
    const entry = schedule(read("typed_job.atl"), JSON.parse(read("typed_job.manifest.json")));
    expect(generateServerSdkForSchedule(entry).source).toBe(read("typed_job.sdk.atl"));
  });
});

describe("Schema and manifest checks", () => {
  it("rejects Autolang keywords as field and schedule names", () => {
    const parsed = parseObjectJsonSchema(
      { type: "object", properties: { in: { type: "string" }, Int: { type: "string" }, inner: { type: "string" } } },
      "X",
    );
    expect(parsed.errors.map((e) => [e.code, e.field])).toEqual([["SCH003", "in"], ["SCH003", "Int"]]);
    expect(discoverScheduleProject({ "schedule/import.atl": "" }).errors.length).toBeGreaterThan(0);
  });

  it("checks the fields of an object default", () => {
    const { errors } = parseObjectJsonSchema(
      {
        type: "object",
        properties: {
          o: { type: "object", properties: { n: { type: "integer" } }, required: ["n"], additionalProperties: false, default: { m: 1 } },
        },
      },
      "X",
    );
    expect(errors.map((e) => e.path)).toEqual(["schema.o.n", "schema.o.m"]);
  });

  it("gives colliding nested classes different names", () => {
    const obj = (name: string) => ({ type: "object", properties: { [name]: { type: "string" } } });
    const { model } = parseObjectJsonSchema(
      { type: "object", properties: { a: { type: "object", properties: { b: obj("x") } }, a_B: obj("y") } },
      "R",
    );
    const names = model!.nestedClasses.map((c) => c.className);
    expect(new Set(names).size).toBe(names.length);
  });

  it("treats a bare object type as a schema without parameters", () => {
    expect(schedule("", { input: { type: "object" } }).manifest?.input).toEqual({ type: "object" });
  });

  it("rejects unicode escapes that are not four hex digits", () => {
    expect(parseJsonAst('"\\u1g2h"').errors).toHaveLength(1);
    expect(parseJsonAst('"\\u00e9"').errors).toHaveLength(0);
  });
});

describe("Boundary positions", () => {
  it("counts columns after an emoji like the editor does", () => {
    const [diag] = validateScheduleBoundaries(
      discoverScheduleProject({ "main.atl": `val a = "😀😀"\nval b = "😀" + OsTask.getId()` }),
    );
    expect([diag.line, diag.column]).toEqual([2, `val b = "😀" + `.length + 1]);
  });

  it("is not thrown off by a quote character literal", () => {
    expect(extractImportsWithPositions(`val q = '"'\n@import("shared/a")`).map((i) => i.normalized)).toEqual(["shared/a"]);
  });
});

describe("Transport", () => {
  it("sends the generated SDK with every typed schedule", async () => {
    let body: { schedules: Array<{ name: string; manifest?: { serverSdk?: string } }> } | undefined;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ id: "d1", version: 3, status: "active" }));
    });
    const res = await deployProjectSchedules({
      projectId: "p",
      files: {
        "schedule/typed.atl": "",
        "schedule/typed.manifest.json": JSON.stringify({
          version: 1,
          input: { id: { type: "String" } },
          test: { input: { id: "a" } },
        }),
        "schedule/plain.atl": "",
      },
    });
    expect(res).toMatchObject({ ok: true, version: 3 });
    const byName = Object.fromEntries(body!.schedules.map((s) => [s.name, s]));
    expect(byName.typed.manifest?.serverSdk).toContain("fun getInput(): __Scheduler_typed_Input");
    expect(byName.plain.manifest?.serverSdk ?? "").not.toContain("__Scheduler_plain_Input");
  });

  it("does not deploy a schedule whose trial input is missing or wrong", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const deploy = (test?: unknown) =>
      deployProjectSchedules({
        projectId: "p",
        files: {
          "schedule/typed.atl": "",
          "schedule/typed.manifest.json": JSON.stringify({ version: 1, input: { id: { type: "String" } }, test }),
        },
      });
    expect((await deploy()).diagnostics).toMatchObject([
      { code: "SCH013", file: "schedule/typed.manifest.json", message: expect.stringContaining("cần dữ liệu chạy thử") },
    ]);
    expect((await deploy({ input: { id: 5 } })).diagnostics[0].message).toContain("không khớp input");
    expect((await deploy({ id: "a" })).diagnostics[0]).toMatchObject({ code: "SCH012", severity: "error" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("ships demo and app schedules that are ready to deploy", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ id: "d1", version: 1 })));
    for (const dir of ["scheduler-demo", "public/apps/uptime-monitor"]) {
      const files = Object.fromEntries(
        readdirSync(dir, { recursive: true, encoding: "utf8" })
          .filter((f) => /\.(atl|json)$/.test(f))
          .map((f) => [f.replace(/\\/g, "/"), readFileSync(join(dir, f), "utf8")]),
      );
      const res = await deployProjectSchedules({ projectId: "p", files });
      expect(res.ok, JSON.stringify(res.diagnostics)).toBe(true);
    }
  });

  it("calls the global fetch unbound and reports HTML error pages by status", async () => {
    vi.stubGlobal("fetch", function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 }));
    });
    await expect(new SchedulerHttpTransport({ baseUrl: "/x" }).getStorageUsage()).rejects.toThrow("HTTP 502");
  });

  it("polls only while the event stream is down and catches up afterwards", () => {
    vi.useFakeTimers();
    try {
      let es!: FakeSource;
      class FakeSource {
        onopen: () => void = () => {};
        onerror: (ev: unknown) => void = () => {};
        listeners: Record<string, (ev: unknown) => void> = {};
        constructor() { es = this; }
        addEventListener(type: string, fn: (ev: unknown) => void) { this.listeners[type] = fn; }
        close() {}
      }
      vi.stubGlobal("EventSource", FakeSource);
      const onEvent = vi.fn();
      const poll = vi.fn();
      const stop = subscribeSchedulerEvents({ onEvent, onPollFallback: poll, pollIntervalMs: 2000 });
      es.onopen();
      const serverError = { data: '{"runId":"r"}' };
      es.listeners.error(serverError);
      es.onerror(serverError);
      vi.advanceTimersByTime(5000);
      expect(onEvent).toHaveBeenCalledWith({ runId: "r", type: "error" });
      expect(poll).not.toHaveBeenCalled();

      es.listeners.error({});
      es.onerror({});
      vi.advanceTimersByTime(2000);
      expect(poll).toHaveBeenCalledTimes(1);
      es.onopen();
      expect(poll).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(10000);
      expect(poll).toHaveBeenCalledTimes(2);
      expect(onEvent).toHaveBeenCalledTimes(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
