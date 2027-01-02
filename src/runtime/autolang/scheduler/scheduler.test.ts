import { describe, expect, it } from "vitest";
import {
  buildProjectSchedules,
  discoverScheduleProject,
  executeScheduleLocally,
  generateClientSdk,
  generateServerSdkForSchedule,
  parseObjectJsonSchema,
  parseScheduleManifest,
  validateAndApplyDefaults,
  validateScheduleBoundaries,
} from "./index";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import {
  createDefaultScheduleManifest,
  createDefaultScheduleScript,
  getSchedulerCompletions,
  resolveScheduleDefinition,
} from "@/apps/native/studio/scheduler";

const ABC_MANIFEST = JSON.stringify({
  version: 1,
  description: "Process background data",
  input: {
    type: "object",
    properties: {
      name: { type: "string", minLength: 1 },
      limit: { type: "integer", minimum: 1, maximum: 1000, default: 100 },
      language: { type: "string", enum: ["vi", "en"], default: "vi" },
    },
    required: ["name"],
    additionalProperties: false,
  },
  output: {
    type: "object",
    properties: {
      success: { type: "boolean" },
      message: { type: "string" },
      count: { type: "integer" },
    },
    required: ["success", "message", "count"],
    additionalProperties: false,
  },
  execution: {
    maxTasks: 10,
    maxConcurrent: 2,
    timeoutSeconds: 30,
    onDuplicate: "reject",
    onBusy: "queue",
    retry: 2,
  },
  permissions: ["network", "storage"],
});

const ABC_SCRIPT = `
val input = getInput()
OsTask.log("Processing " + input.name)
OsTask.setMessage("Working")
OsTask.setProgress(50)
setOutput(
    success = true,
    message = "Completed " + input.name,
    count = input.limit
)
`;

const VALID_CLIENT_APP = `
class DemoApp extends Application {
    constructor() {
        super()
    }
    @override
    fun onBuild(): Widget {
        return Column([
            Title("Scheduler Demo"),
            Button(label = "Run", onClick = {
                val task = Scheduler.abc(name = "WebOS", taskName = "task-01")
                    .every(3600)
                    .autoDelete(false)
                    .maxAge(60)
                    .start { result ->
                        Os.notify(result.message)
                    }
                Os.notify(task.id)
            })
        ])
    }
}
`;

describe("Phase 1: Schedule Discovery, Manifest & Schema Validation", () => {
  it("keeps legacy projects without schedule/ passing", async () => {
    const res = await buildProjectSchedules({
      "main.atl": `class App extends Application { constructor() { super() } @override fun onBuild(): Widget { return Text("ok") } }`,
    });
    expect(res.ok).toBe(true);
    expect(res.discovery.schedules).toHaveLength(0);
    expect(res.diagnostics).toHaveLength(0);
  });

  it("discovers valid schedule entries and shared modules", () => {
    const discovery = discoverScheduleProject({
      "main.atl": VALID_CLIENT_APP,
      "shared/utils.atl": "fun add(a: Int, b: Int): Int { return a + b }",
      "schedule/abc.atl": ABC_SCRIPT,
      "schedule/abc.manifest.json": ABC_MANIFEST,
    });
    expect(discovery.errors).toHaveLength(0);
    expect(discovery.schedules).toHaveLength(1);
    expect(discovery.schedules[0].name).toBe("abc");
    expect(Object.keys(discovery.sharedModules)).toEqual(["shared/utils"]);
  });

  it("fails on invalid JSON manifest", () => {
    const discovery = discoverScheduleProject({
      "schedule/abc.atl": ABC_SCRIPT,
      "schedule/abc.manifest.json": "{bad json",
    });
    expect(discovery.errors.length).toBeGreaterThan(0);
  });

  it("fails on orphan manifest without .atl script", () => {
    const discovery = discoverScheduleProject({
      "schedule/orphan.manifest.json": ABC_MANIFEST,
    });
    expect(discovery.errors.some((e) => e.file === "schedule/orphan.manifest.json")).toBe(true);
  });

  it("rejects reserved taskName field in root input schema", () => {
    const parsed = parseScheduleManifest({
      version: 1,
      input: {
        type: "object",
        properties: {
          taskName: { type: "string" },
        },
      },
    });
    expect(parsed.errors.some((e) => e.includes("taskName"))).toBe(true);
  });

  it("rejects unsupported JSON Schema keywords", () => {
    const parsed = parseObjectJsonSchema(
      {
        type: "object",
        properties: {
          x: { type: "string", pattern: "^[a-z]+$" } as Record<string, unknown>,
        },
      },
      "__Test",
    );
    expect(parsed.errors.some((e) => e.message.includes("pattern"))).toBe(true);
  });

  it("distinguishes missing field (applies default) vs explicit null and handles nested objects", () => {
    const schema = {
      type: "object",
      properties: {
        name: { type: "string", minLength: 1 },
        limit: { type: "integer", default: 100 },
        meta: {
          type: "object",
          properties: {
            retries: { type: "integer", default: 3 },
          },
        },
      },
      required: ["name"],
      additionalProperties: false,
    };

    const okRes = validateAndApplyDefaults(schema, { name: "Hoan", meta: {} });
    expect(okRes.ok).toBe(true);
    expect(okRes.value.limit).toBe(100);
    expect((okRes.value.meta as Record<string, unknown>).retries).toBe(3);

    const nullRes = validateAndApplyDefaults(schema, { name: "Hoan", limit: null });
    expect(nullRes.ok).toBe(false);
  });
});

describe("Phase 2: Import Boundary & SDK Separation", () => {
  it("fails when schedule imports UI module directly or transitively", () => {
    const discovery = discoverScheduleProject({
      "shared/bad.atl": `@import("ui/navigation")\nfun x(): Int { return 1 }`,
      "schedule/abc.atl": `@import("shared/bad")\nval i = getInput()`,
    });
    const diags = validateScheduleBoundaries(discovery);
    expect(diags.some((d) => d.target === "shared")).toBe(true);
    expect(diags.some((d) => d.target === "schedule")).toBe(true);
  });

  it("fails when UI calls OsTask or imports schedule/*", () => {
    const discovery = discoverScheduleProject({
      "main.atl": `@import("schedule/abc")\nOsTask.log("hi")`,
      "schedule/abc.atl": ABC_SCRIPT,
    });
    const diags = validateScheduleBoundaries(discovery);
    expect(diags.some((d) => d.file === "main.atl" && d.message.includes("schedule/abc"))).toBe(true);
    expect(diags.some((d) => d.file === "main.atl" && d.message.includes("OsTask"))).toBe(true);
  });

  it("fails at compile time when schedule script uses Widget", async () => {
    const res = await buildProjectSchedules({
      "schedule/bad.atl": `val w = Text("nope")`,
    });
    expect(res.ok).toBe(false);
    expect(res.scheduleResults[0].ok).toBe(false);
  });
});

describe("Phase 3 & 4: Schema Codegen, Compiler Checks & Studio Integration", () => {
  it("generates typed Client and Server SDKs and compiles cleanly", async () => {
    const files = {
      "main.atl": VALID_CLIENT_APP,
      "schedule/abc.atl": ABC_SCRIPT,
      "schedule/abc.manifest.json": ABC_MANIFEST,
    };
    const build = await buildProjectSchedules(files);
    expect(build.ok).toBe(true);
    expect(build.clientSdk.source).toContain("class __Scheduler_abc_Input");
    expect(build.clientSdk.source).toContain("static fun abc(");
    expect(build.clientSdk.source).toContain("static fun getAbc(");

    const diags = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files,
    });
    expect(diags.filter((d) => d.severity === "error")).toHaveLength(0);
  });

  it("reports compile error when UI calls nonexistent schedule", async () => {
    const diags = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files: {
        "main.atl": `
class DemoApp extends Application {
    constructor() { super() }
    @override fun onBuild(): Widget {
        val t = Scheduler.doesNotExist(taskName = "x")
        return Text(t.id)
    }
}`,
        "schedule/abc.atl": ABC_SCRIPT,
        "schedule/abc.manifest.json": ABC_MANIFEST,
      },
    });
    expect(diags.some((d) => d.severity === "error")).toBe(true);
  });

  it("reports compile error when UI passes wrong type or misses required field", async () => {
    const wrongType = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files: {
        "main.atl": `
class DemoApp extends Application {
    constructor() { super() }
    @override fun onBuild(): Widget {
        val t = Scheduler.abc(taskName = "x", name = 123)
        return Text(t.id)
    }
}`,
        "schedule/abc.atl": ABC_SCRIPT,
        "schedule/abc.manifest.json": ABC_MANIFEST,
      },
    });
    expect(wrongType.some((d) => d.severity === "error")).toBe(true);

    const missingReq = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files: {
        "main.atl": `
class DemoApp extends Application {
    constructor() { super() }
    @override fun onBuild(): Widget {
        val t = Scheduler.abc(taskName = "x")
        return Text(t.id)
    }
}`,
        "schedule/abc.atl": ABC_SCRIPT,
        "schedule/abc.manifest.json": ABC_MANIFEST,
      },
    });
    expect(missingReq.some((d) => d.severity === "error")).toBe(true);
  }, 15_000);

  it("reports compile error when server reads nonexistent field or passes invalid setOutput type", async () => {
    const badField = await buildProjectSchedules({
      "schedule/abc.atl": `val x = getInput().missingField`,
      "schedule/abc.manifest.json": ABC_MANIFEST,
    });
    expect(badField.ok).toBe(false);

    const badOutput = await buildProjectSchedules({
      "schedule/abc.atl": `setOutput(success = "not-bool", message = "ok", count = 1)`,
      "schedule/abc.manifest.json": ABC_MANIFEST,
    });
    expect(badOutput.ok).toBe(false);
  });

  it("provides target-aware autocomplete, definition lookup, and templates for Studio", () => {
    const files = {
      "main.atl": VALID_CLIENT_APP,
      "schedule/abc.atl": createDefaultScheduleScript("abc"),
      "schedule/abc.manifest.json": JSON.stringify(createDefaultScheduleManifest("abc")),
    };
    const clientItems = getSchedulerCompletions(files, "main.atl", "Scheduler.");
    expect(clientItems.some((i) => i.label === "abc")).toBe(true);
    expect(clientItems.some((i) => i.label === "getAbc")).toBe(true);
    expect(clientItems.some((i) => i.label.startsWith("__Scheduler"))).toBe(false);

    const paramItems = getSchedulerCompletions(files, "main.atl", "Scheduler.abc(");
    expect(paramItems.some((i) => i.label === "name")).toBe(true);
    expect(paramItems.some((i) => i.label === "taskName")).toBe(true);

    const builderItems = getSchedulerCompletions(files, "main.atl", 'Scheduler.abc("webos").');
    expect(builderItems.some((i) => i.label === "start")).toBe(true);
    expect(builderItems.some((i) => i.label === "last")).toBe(true);
    expect(builderItems.some((i) => i.label === "lastOrStart")).toBe(true);
    expect(builderItems.some((i) => i.label === "every")).toBe(true);
    expect(builderItems.some((i) => i.label === "cron")).toBe(true);
    expect(builderItems.some((i) => i.label === "autoDelete")).toBe(true);
    expect(builderItems.some((i) => i.label === "maxAge")).toBe(true);

    const callbackItems = getSchedulerCompletions(
      files,
      "main.atl",
      'Scheduler.abc("webos").start { result -> result.',
    );
    expect(callbackItems.map((i) => i.label)).toEqual(["success", "message", "count"]);

    const serverItems = getSchedulerCompletions(files, "schedule/abc.atl", "getInput().");
    expect(serverItems.map((i) => i.label)).toEqual(["name", "limit", "language"]);

    const inputVarItems = getSchedulerCompletions(files, "schedule/abc.atl", "input.");
    expect(inputVarItems.map((i) => i.label)).toEqual(["name", "limit", "language"]);

    const def = resolveScheduleDefinition(files, "getAbc");
    expect(def).toEqual({ file: "schedule/abc.atl", line: 1 });
  });

  it("supports shorthand manifest format and valid falsy defaults (false, 0, empty string)", async () => {
    const manifest = JSON.stringify({
      version: 1,
      input: {
        url: { type: "String" },
        limit: { type: "Int", default: 0 },
        enabled: { type: "Bool", default: false },
        prefix: { type: "String", default: "" },
      },
      output: {
        title: { type: "String" },
        ok: { type: "Bool" },
      },
      execution: {
        maxTasks: 10,
        maxConcurrent: 2,
        timeoutSeconds: 60,
        onBusy: "queue",
        retry: 1,
      },
      result: {
        enabled: true,
        retentionDays: 7,
      },
    });
    const parsed = parseScheduleManifest(manifest, "crawl");
    expect(parsed.diagnostics).toHaveLength(0);
    expect(parsed.manifest?.result).toEqual({ enabled: true, retentionDays: 7 });

    const build = await buildProjectSchedules({
      "schedule/crawl.atl": `val i = getInput()\nsetOutput(title = i.url + i.prefix, ok = !i.enabled)`,
      "schedule/crawl.manifest.json": manifest,
    });
    expect(build.ok).toBe(true);
    expect(build.clientSdk.source).toContain('limit: Int = 0');
    expect(build.clientSdk.source).toContain('enabled: Bool = false');
    expect(build.clientSdk.source).toContain('prefix: String = ""');
    expect(build.clientSdk.source).toContain('taskName: String = "none"');
  });

  it("reports SCH001-SCH012 manifest diagnostics with line and column", () => {
    // SCH001: required after default
    const sch001 = parseScheduleManifest(
      `{\n  "version": 1,\n  "input": {\n    "limit": { "type": "Int", "default": 100 },\n    "url": { "type": "String" }\n  }\n}`,
      "abc",
    );
    expect(sch001.diagnostics.some((d) => d.code === "SCH001" && d.line === 5)).toBe(true);

    // SCH002: default wrong type
    const sch002 = parseScheduleManifest(
      `{ "version": 1, "input": { "limit": { "type": "Int", "default": "abc" } } }`,
      "abc",
    );
    expect(sch002.diagnostics.some((d) => d.code === "SCH002")).toBe(true);

    // SCH003: invalid identifier
    const sch003 = parseScheduleManifest(
      `{ "version": 1, "input": { "bad-name": { "type": "String" } } }`,
      "abc",
    );
    expect(sch003.diagnostics.some((d) => d.code === "SCH003")).toBe(true);

    // SCH004: reserved name
    const sch004 = parseScheduleManifest(
      `{ "version": 1, "input": { "taskName": { "type": "String" } } }`,
      "abc",
    );
    expect(sch004.diagnostics.some((d) => d.code === "SCH004")).toBe(true);

    // SCH005: out of bounds
    const sch005 = parseScheduleManifest(
      `{ "version": 1, "input": { "limit": { "type": "Int", "minimum": 1, "default": 0 } } }`,
      "abc",
    );
    expect(sch005.diagnostics.some((d) => d.code === "SCH005")).toBe(true);

    // SCH006: not in enum
    const sch006 = parseScheduleManifest(
      `{ "version": 1, "input": { "lang": { "type": "String", "enum": ["vi", "en"], "default": "fr" } } }`,
      "abc",
    );
    expect(sch006.diagnostics.some((d) => d.code === "SCH006")).toBe(true);

    // SCH007: unsupported type
    const sch007 = parseScheduleManifest(
      `{ "version": 1, "input": { "x": { "type": "Decimal" } } }`,
      "abc",
    );
    expect(sch007.diagnostics.some((d) => d.code === "SCH007")).toBe(true);

    // SCH008: required field missing in properties (standard JSON Schema)
    const sch008 = parseScheduleManifest(
      `{ "version": 1, "input": { "type": "object", "properties": {}, "required": ["url"] } }`,
      "abc",
    );
    expect(sch008.diagnostics.some((d) => d.code === "SCH008")).toBe(true);

    // SCH009: conflicting parameter declaration
    const sch009 = parseScheduleManifest(
      `{ "version": 1, "input": { "limit": { "type": "Int", "required": true, "default": 1 } } }`,
      "abc",
    );
    expect(sch009.diagnostics.some((d) => d.code === "SCH009")).toBe(true);

    // SCH010: duplicate JSON property
    const sch010 = parseScheduleManifest(
      `{\n  "version": 1,\n  "input": {\n    "url": { "type": "String" },\n    "url": { "type": "String" }\n  }\n}`,
      "abc",
    );
    expect(sch010.diagnostics.some((d) => d.code === "SCH010" && d.line === 5)).toBe(true);

    // SCH011: orphan manifest
    const disc = discoverScheduleProject({
      "schedule/orphan.manifest.json": `{ "version": 1 }`,
    });
    expect(disc.errors.some((d) => d.code === "SCH011")).toBe(true);

    // SCH012: invalid execution/result config
    const sch012 = parseScheduleManifest(
      `{ "version": 1, "execution": { "maxTasks": 0 }, "result": { "retentionDays": 30 } }`,
      "abc",
    );
    expect(sch012.diagnostics.filter((d) => d.code === "SCH012").length).toBeGreaterThanOrEqual(2);
  });

  it("reads export and rejects values the server cannot honour", () => {
    const parse = (body: string) => parseScheduleManifest(`{ "version": 1, ${body} }`, "save");
    expect(parse(`"export": {}`).manifest?.export).toEqual({ rateLimitPerMinute: 30 });
    expect(parse(`"export": { "rateLimitPerMinute": 5 }`).manifest?.export).toEqual({
      rateLimitPerMinute: 5,
    });
    expect(parse(`"description": "Private"`).manifest).not.toHaveProperty("export");
    for (const bad of [
      `"export": true`,
      `"export": null`,
      `"export": []`,
      `"export": { "rateLimitPerMinute": 0 }`,
      `"export": { "rateLimitPerMinute": 121 }`,
      `"export": { "rateLimitPerMinute": "5" }`,
      `"export": {}, "result": { "enabled": false }`,
    ]) {
      const parsed = parse(bad);
      expect(parsed.manifest, bad).toBeUndefined();
      expect(parsed.diagnostics.map((d) => d.code), bad).toEqual(["SCH012"]);
    }
  });

  it("compiles builder without premature execution and supports positional + named calls", async () => {
    const diags = await checkAutolangSyntaxAndTypes({
      entryFile: "main.atl",
      files: {
        "main.atl": `
class DemoApp extends Application {
    constructor() { super() }
    @override fun onBuild(): Widget {
        val b = Scheduler.abc("WebOS", limit = 500)
        b.cron("0 8 * * *").start()
        Scheduler.abc(name = "News", taskName = "daily").last { r -> Os.notify(r.message) }
        Scheduler.abc(name = "News", taskName = "daily").lastOrStart { r -> Os.notify(r.message) }
        return Text("ok")
    }
}`,
        "schedule/abc.atl": ABC_SCRIPT,
        "schedule/abc.manifest.json": ABC_MANIFEST,
      },
    });
    expect(diags.filter((d) => d.severity === "error")).toHaveLength(0);
  });

  it("generates untyped fallback when manifest is omitted", () => {
    const discovery = discoverScheduleProject({
      "schedule/backup.atl": `setOutput(getInput())`,
    });
    const client = generateClientSdk(discovery.schedules);
    const server = generateServerSdkForSchedule(discovery.schedules[0]);
    expect(client.source).toContain('data: String = "{}"');
    expect(server.source).toContain("fun getInput(): Json");
    expect(server.source).toContain("fun setOutput(data: String): Void");
  });
});

describe("Phase 5: Local Schedule Executor (End-to-End)", () => {
  it("runs a typed Schedule locally with defaults, logs, progress, checkpoint, and validated output", async () => {
    const discovery = discoverScheduleProject({
      "schedule/abc.atl": ABC_SCRIPT,
      "schedule/abc.manifest.json": ABC_MANIFEST,
    });
    const result = await executeScheduleLocally(discovery.schedules[0], {
      taskName: "customer-01",
      input: { name: "Ngoc Hoan" },
    });
    expect(result.status).toBe("COMPLETED");
    expect(result.progress).toBe(50);
    expect(result.message).toBe("Working");
    expect(result.logs.some((l) => l.message.includes("Processing Ngoc Hoan"))).toBe(true);
    expect(result.output).toEqual({
      success: true,
      message: "Completed Ngoc Hoan",
      count: 100,
    });
  });

  it("returns CANCELLED when aborted before run", async () => {
    const discovery = discoverScheduleProject({
      "schedule/abc.atl": ABC_SCRIPT,
      "schedule/abc.manifest.json": ABC_MANIFEST,
    });
    const ac = new AbortController();
    ac.abort();
    const result = await executeScheduleLocally(discovery.schedules[0], {
      taskName: "cancelled-01",
      input: { name: "Alice" },
      signal: ac.signal,
    });
    expect(result.status).toBe("CANCELLED");
  });
});
