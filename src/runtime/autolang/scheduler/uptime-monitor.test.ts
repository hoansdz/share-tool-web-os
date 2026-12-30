import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACompiler } from "autolang-compiler";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import { parseProjectBundle } from "@/apps/native/studio/studio-project-bundle";
import { buildProjectSchedules } from "@/runtime/autolang/scheduler";
import { generateServerSdkForSchedule } from "./codegen";
import { OS_CACHE_SERVER_SDK_SOURCE } from "./sdk/server/os-cache";
import { OS_HTTP_SERVER_SDK_SOURCE } from "./sdk/server/os-http";
import { OS_TASK_SERVER_SDK_SOURCE, createServerTaskNativeMethods } from "./sdk/server/os-task";
import { OS_CLOUD_SDK_SOURCE, createCloudNativeBindings } from "./sdk/shared/os-cloud";
import { OS_NOTIFY_SDK_SOURCE } from "./sdk/shared/os-notify";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { HostAPI } from "@/runtime/contracts/host-api";
import { validateUiJson, validateUiSchema } from "@/runtime/contracts/ui";
import { applyUIPatch, diffUISchema } from "@/runtime/contracts/ui-patch";
import { AutolangEngineAdapter } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { AsyncRequests } from "@/runtime/worker/host/async-requests";

function loadUptimeMonitorFiles(): Record<string, string> {
  const root = resolve(process.cwd(), "public/apps/uptime-monitor");
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (name.endsWith(".atl") || name.endsWith(".json")) {
        files[relative(root, full).replace(/\\/g, "/")] = readFileSync(full, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

// Written by versions before the history policy existed.
const OLD_SETTINGS = {
  notifyOnDegraded: true, cooldownMinutes: 5, rawRetentionDays: 7, hourlyRetentionDays: 30, dailyRetentionDays: 365,
  incidentRetentionDays: 90, healthEndpointUrl: "https://example.com/health", lastCleanupAt: 0,
};

async function runCheckMonitor(
  cloud: Map<string, string>,
  statusCodes: number[],
  options: {
    runId?: string;
    durationMs?: number;
    slowThresholdMs?: number;
    expectedText?: string;
    method?: string;
    bodyText?: string;
    truncated?: boolean;
    errorType?: string;
    error?: string;
    nowMs?: number;
    getTextResponses?: Array<Record<string, unknown>>;
    failWritePath?: string;
  } = {},
) {
  const files = loadUptimeMonitorFiles();
  const build = await buildProjectSchedules(files);
  const entry = build.discovery.schedules.find((s) => s.name === "checkMonitor")!;
  const compiler = await ACompiler.create({
    limits: { maxOpcodeCount: 5_000_000, maxMemoryBytes: 64 * 1024 * 1024, enableGC: true },
    libraries: { file: { enabled: false }, http: { enabled: false } },
  });
  const errors: string[] = [];
  compiler.setOnError((err: string) => errors.push(err));
  compiler.setOnWarning(null);
  let requests = 0;
  let getTextCalls = 0;
  let httpRequestCalls = 0;
  let output = "";
  const notifications: string[] = [];
  const notifyCalls: Array<{ title: string; body: string; key: string }> = [];
  const natives = createServerTaskNativeMethods({
    getId: () => "task-1", getName: () => "uptime-m1", getRunId: () => options.runId ?? "run-new", log: () => undefined,
    setMessage: () => undefined, setProgress: () => undefined, isCancelled: () => false, fail: () => undefined,
    getCheckpoint: () => "", setCheckpoint: () => undefined,
    getInputJson: () => JSON.stringify({
      monitorId: "m1", url: "https://example.com", method: options.method ?? "GET", timeoutSeconds: 10, retryCount: 2,
      expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: options.slowThresholdMs ?? 3000, monitorName: "API",
      testOnly: false, expectedText: options.expectedText ?? "",
    }),
    setOutputJson: (json) => { output = json; },
  });
  if (options.nowMs !== undefined) {
    natives.__task_now_ms = () => options.nowMs!;
  }
  const bridge = {
    readText: (p: string) => {
      const text = cloud.get(p);
      if (text === undefined) throw new Error("FILE_NOT_FOUND: " + p);
      return text;
    },
    writeText: (p: string, text: string) => {
      if (options.failWritePath && p === options.failWritePath) throw new Error("WRITE_FAILED");
      cloud.set(p, text);
      return true;
    },
    exists: (p: string) => cloud.has(p),
  } as unknown as HostAPI["cloud"];
  compiler.registerBuiltInLibrary("os_task_sdk", OS_TASK_SERVER_SDK_SOURCE, { autoImport: true }, natives);
  compiler.registerBuiltInLibrary("__scheduler_server_checkMonitor", generateServerSdkForSchedule(entry).source, { autoImport: true });
  compiler.registerBuiltInLibrary("os_cloud_sdk", OS_CLOUD_SDK_SOURCE, { autoImport: true }, createCloudNativeBindings(bridge));
  compiler.registerBuiltInLibrary("os_cache_sdk", OS_CACHE_SERVER_SDK_SOURCE, { autoImport: true }, {
    __cache_set: () => true, __cache_get: () => "", __cache_has: () => false, __cache_remove: () => true,
    __cache_clear: () => true, __cache_keys: () => "[]", __cache_ttl: () => 0, __cache_get_usage: () => 0,
    __cache_get_quota: () => 0,
  });
  compiler.registerBuiltInLibrary("os_http_sdk", OS_HTTP_SERVER_SDK_SOURCE, { autoImport: true }, {
    __http_get_text: () => {
      getTextCalls += 1;
      requests += 1;
      if (options.getTextResponses && options.getTextResponses.length > 0) {
        const resp = options.getTextResponses[Math.min(getTextCalls - 1, options.getTextResponses.length - 1)];
        return JSON.stringify(resp);
      }
      const statusCode = statusCodes[Math.min(requests - 1, statusCodes.length - 1)];
      return JSON.stringify({
        ok: statusCode < 400 && !options.errorType,
        statusCode,
        statusText: "",
        durationMs: options.durationMs ?? 40,
        finalUrl: "",
        contentType: "text/html",
        errorType: options.errorType ?? "",
        error: options.error ?? "",
        body: options.bodyText ?? "",
        truncated: options.truncated ?? false,
      });
    },
    __http_request: () => {
      httpRequestCalls += 1;
      const statusCode = statusCodes[Math.min(requests, statusCodes.length - 1)];
      requests += 1;
      return JSON.stringify({
        ok: statusCode < 400, statusCode, statusText: "", durationMs: options.durationMs ?? 40, finalUrl: "", contentType: "", errorType: "", error: "",
      });
    },
  });
  compiler.registerBuiltInLibrary("os/notify", OS_NOTIFY_SDK_SOURCE, { autoImport: false }, {
    __notify_send: (title: unknown, body: unknown, key: unknown) => {
      notifications.push(String(title));
      notifyCalls.push({ title: String(title), body: String(body ?? ""), key: String(key ?? "") });
      return true;
    },
  });
  for (const path of ["shared/models", "shared/formatting", "shared/statistics", "shared/alerts", "shared/report", "schedule/libs/HttpChecker", "schedule/libs/IncidentManager"]) {
    compiler.registerBuiltInLibrary(path, files[`${path}.atl`], { autoImport: false });
  }
  try {
    const compiled = await compiler.compile(entry.sourcePath, entry.source);
    expect(compiled && !compiler.hasCompilerError(), errors.join("\n")).toBe(true);
    await compiler.run();
    expect(compiler.hasException() ? compiler.getException()?.message : "").toBe("");
  } finally {
    compiler.dispose();
  }
  return { requests, getTextCalls, httpRequestCalls, output: JSON.parse(output), notifications, notifyCalls };
}

async function runWeeklyReport(
  cloud: Map<string, string>,
  options: { mode?: string; nowMs?: number; runId?: string; schedule?: string; listFails?: boolean } = {},
) {
  const files = loadUptimeMonitorFiles();
  const build = await buildProjectSchedules(files);
  const entry = build.discovery.schedules.find((s) => s.name === (options.schedule ?? "weeklyReport"))!;
  const compiler = await ACompiler.create({
    limits: { maxOpcodeCount: 5_000_000, maxMemoryBytes: 64 * 1024 * 1024, enableGC: true },
    libraries: { file: { enabled: false }, http: { enabled: false } },
  });
  const errors: string[] = [];
  compiler.setOnError((err: string) => errors.push(err));
  compiler.setOnWarning(null);
  let output = "";
  const notifyCalls: Array<{ title: string; body: string; key: string }> = [];
  const natives = createServerTaskNativeMethods({
    getId: () => "task-wr", getName: () => "weekly", getRunId: () => options.runId ?? "wr-run-1", log: () => undefined,
    setMessage: () => undefined, setProgress: () => undefined, isCancelled: () => false, fail: () => undefined,
    getCheckpoint: () => "", setCheckpoint: () => undefined,
    getInputJson: () => JSON.stringify(
      options.schedule === "cleanupHistory" ? { retentionDays: 7, incidentRetentionDays: 90 } : { mode: options.mode ?? "weekly" },
    ),
    setOutputJson: (json) => { output = json; },
  });
  if (options.nowMs !== undefined) {
    natives.__task_now_ms = () => options.nowMs!;
  }
  const bridge = {
    readText: (p: string) => {
      const text = cloud.get(p);
      if (text === undefined) throw new Error("FILE_NOT_FOUND: " + p);
      return text;
    },
    writeText: (p: string, text: string) => { cloud.set(p, text); return true; },
    // Like the real server: false for folders, and list returns objects.
    exists: (p: string) => cloud.has(p),
    list: (dir: string) => {
      if (options.listFails) throw new Error("STORAGE_UNAVAILABLE");
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      const entries: Array<Record<string, unknown>> = [];
      for (const k of cloud.keys()) {
        if (k.startsWith(prefix)) {
          entries.push({ name: k.slice(prefix.length), path: k, isDir: false, size: cloud.get(k)!.length, updatedAt: "" });
        }
      }
      return JSON.stringify(entries);
    },
  } as unknown as HostAPI["cloud"];
  compiler.registerBuiltInLibrary("os_task_sdk", OS_TASK_SERVER_SDK_SOURCE, { autoImport: true }, natives);
  compiler.registerBuiltInLibrary(`__scheduler_server_${entry.name}`, generateServerSdkForSchedule(entry).source, { autoImport: true });
  compiler.registerBuiltInLibrary("os_cloud_sdk", OS_CLOUD_SDK_SOURCE, { autoImport: true }, createCloudNativeBindings(bridge));
  compiler.registerBuiltInLibrary("os/notify", OS_NOTIFY_SDK_SOURCE, { autoImport: false }, {
    __notify_send: (title: unknown, body: unknown, key: unknown) => {
      notifyCalls.push({ title: String(title), body: String(body ?? ""), key: String(key ?? "") });
      return true;
    },
  });
  for (const path of ["shared/models", "shared/report"]) {
    compiler.registerBuiltInLibrary(path, files[`${path}.atl`], { autoImport: false });
  }
  try {
    const compiled = await compiler.compile(entry.sourcePath, entry.source);
    expect(compiled && !compiler.hasCompilerError(), errors.join("\n")).toBe(true);
    await compiler.run();
    expect(compiler.hasException() ? compiler.getException()?.message : "").toBe("");
  } finally {
    compiler.dispose();
  }
  return { output: JSON.parse(output), notifyCalls };
}

describe("checkMonitor schedule history policy", () => {
  const CHECKS = "uptime/checks/m1.json";
  const POLICY = "uptime/settings.json";
  const stored = (count: number) => JSON.stringify(Array.from({ length: count }, (_, i) => ({
    monitorId: "m1", runId: `run-${i}`, timestamp: 1000 + i, status: "UP", httpStatus: 200, durationMs: 50,
    attempts: 1, errorType: "", errorMessage: "",
  })));
  const runIds = (cloud: Map<string, string>) =>
    (JSON.parse(cloud.get(CHECKS)!) as Array<{ runId: string }>).map((row) => row.runId);

  it.each([
    ["no policy file", undefined, 500, 500],
    ["an unreadable policy", "{hỏng", 500, 500],
    ["a limit of 50", '{"saveChecks":true,"maxChecks":50}', 500, 50],
    ["the largest limit", '{"saveChecks":true,"maxChecks":1000}', 1000, 1000],
  ])("keeps the newest checks with %s", async (_name, policy, before, after) => {
    const cloud = new Map([[CHECKS, stored(before)]]);
    if (policy) cloud.set(POLICY, policy);
    await runCheckMonitor(cloud, [200]);
    const ids = runIds(cloud);
    expect(ids).toHaveLength(after);
    expect(ids.at(-1)).toBe("run-new");
    expect(ids[0]).toBe(`run-${before + 1 - after}`);
  }, 30000);

  it("still retries, opens an incident and notifies when checks are not saved", async () => {
    const cloud = new Map([[CHECKS, stored(3)], [POLICY, '{"saveChecks":false,"maxChecks":500}']]);
    const run = await runCheckMonitor(cloud, [500]);
    expect(run.requests).toBe(3);
    expect(run.output.status).toBe("DOWN");
    expect(run.notifications).toHaveLength(1);
    expect(JSON.parse(cloud.get("uptime/incidents.json")!)).toHaveLength(1);
    expect(cloud.has("uptime/status/m1.json")).toBe(true);
    expect(runIds(cloud)).toEqual(["run-0", "run-1", "run-2"]);
  }, 30000);

  it("stops retrying once an attempt succeeds", async () => {
    const run = await runCheckMonitor(new Map(), [500, 200]);
    expect(run.requests).toBe(2);
    expect(run.output).toMatchObject({ status: "UP", attempts: 2 });
    expect(run.notifications).toEqual([]);
  }, 30000);

  describe("server alert rules", () => {
    const INCIDENTS = "uptime/incidents.json";
    const STATUS = "uptime/status/m1.json";
    const policyJson = (opts: {
      notifyDown?: boolean;
      notifyRecovery?: boolean;
      alertAfterFailures?: number;
      notifyOnDegraded?: boolean;
      remindMinutes?: number;
    }) => JSON.stringify({
      saveChecks: true,
      maxChecks: 500,
      notifyOnDegraded: opts.notifyOnDegraded ?? false,
      remindMinutes: opts.remindMinutes ?? 0,
      alerts: [{
        monitorId: "m1",
        notifyDown: opts.notifyDown ?? true,
        notifyRecovery: opts.notifyRecovery ?? true,
        alertAfterFailures: opts.alertAfterFailures ?? 1,
      }],
    });

    it("threshold 2: opens incident on 1st DOWN without push, pushes on 2nd keeping first startedAt", async () => {
      const cloud = new Map([[POLICY, policyJson({ alertAfterFailures: 2 })]]);
      const first = await runCheckMonitor(cloud, [500], { runId: "r1" });
      expect(first.notifications).toEqual([]);
      const afterFirst = JSON.parse(cloud.get(INCIDENTS)!);
      expect(afterFirst).toHaveLength(1);
      expect(afterFirst[0]).toMatchObject({ status: "OPEN", failureCount: 1, notifiedAt: 0 });
      const firstStartedAt = afterFirst[0].startedAt;

      const second = await runCheckMonitor(cloud, [500], { runId: "r2" });
      expect(second.notifications).toEqual(["API ngừng hoạt động"]);
      const afterSecond = JSON.parse(cloud.get(INCIDENTS)!);
      expect(afterSecond).toHaveLength(1);
      expect(afterSecond[0]).toMatchObject({ status: "OPEN", failureCount: 2, startedAt: firstStartedAt });
      expect(afterSecond[0].notifiedAt).toBeGreaterThan(0);
    }, 30000);

    it("threshold not reached then UP sends no recovery push", async () => {
      const cloud = new Map([[POLICY, policyJson({ alertAfterFailures: 2 })]]);
      await runCheckMonitor(cloud, [500], { runId: "r1" });
      const recovered = await runCheckMonitor(cloud, [200], { runId: "r2" });
      expect(recovered.notifications).toEqual([]);
      expect(JSON.parse(cloud.get(INCIDENTS)!)[0].status).toBe("RESOLVED");
    }, 30000);

    it("notifyDown off sends no down push and no reminder", async () => {
      const now = Date.now();
      const cloud = new Map([
        [POLICY, policyJson({ notifyDown: false, remindMinutes: 30 })],
        [INCIDENTS, JSON.stringify([{
          id: "inc-1", monitorId: "m1", monitorName: "API", startedAt: now - 3600_000,
          resolvedAt: 0, failureCount: 2, reason: "HTTP_ERROR", status: "OPEN", notifiedAt: now - 3600_000,
        }])],
      ]);
      const res = await runCheckMonitor(cloud, [500], { runId: "r1" });
      expect(res.notifications).toEqual([]);
    }, 30000);

    it("notifyRecovery off sends no recovery push", async () => {
      const now = Date.now();
      const cloud = new Map([
        [POLICY, policyJson({ notifyRecovery: false })],
        [INCIDENTS, JSON.stringify([{
          id: "inc-1", monitorId: "m1", monitorName: "API", startedAt: now - 600_000,
          resolvedAt: 0, failureCount: 1, reason: "HTTP_ERROR", status: "OPEN", notifiedAt: now - 600_000,
        }])],
      ]);
      const res = await runCheckMonitor(cloud, [200], { runId: "r1" });
      expect(res.notifications).toEqual([]);
      expect(JSON.parse(cloud.get(INCIDENTS)!)[0].status).toBe("RESOLVED");
    }, 30000);

    it("sends reminder after interval and not before, and includes timestamp in key", async () => {
      const now = Date.now();
      const tooSoon = new Map([
        [POLICY, policyJson({ remindMinutes: 30 })],
        [INCIDENTS, JSON.stringify([{
          id: "inc-1", monitorId: "m1", monitorName: "API", startedAt: now - 20 * 60_000,
          resolvedAt: 0, failureCount: 2, reason: "HTTP_ERROR", status: "OPEN", notifiedAt: now - 20 * 60_000,
        }])],
      ]);
      const r1 = await runCheckMonitor(tooSoon, [500], { runId: "r1" });
      expect(r1.notifications).toEqual([]);

      const due = new Map([
        [POLICY, policyJson({ remindMinutes: 30 })],
        [INCIDENTS, JSON.stringify([{
          id: "inc-1", monitorId: "m1", monitorName: "API", startedAt: now - 31 * 60_000,
          resolvedAt: 0, failureCount: 3, reason: "HTTP_ERROR", status: "OPEN", notifiedAt: now - 31 * 60_000,
        }])],
      ]);
      const r2 = await runCheckMonitor(due, [500], { runId: "r2" });
      expect(r2.notifyCalls).toHaveLength(1);
      expect(r2.notifyCalls[0].title).toBe("API vẫn đang lỗi");
      expect(r2.notifyCalls[0].body).toContain("Lý do:");
      expect(r2.notifyCalls[0].key).toMatch(/^inc-1:remind:\d+$/);
      expect(JSON.parse(due.get(INCIDENTS)!)[0].notifiedAt).toBeGreaterThan(now - 60_000);
    }, 30000);

    it("sends no reminder when remindMinutes is 0", async () => {
      const now = Date.now();
      const cloud = new Map([
        [POLICY, policyJson({ remindMinutes: 0 })],
        [INCIDENTS, JSON.stringify([{
          id: "inc-1", monitorId: "m1", monitorName: "API", startedAt: now - 120 * 60_000,
          resolvedAt: 0, failureCount: 5, reason: "HTTP_ERROR", status: "OPEN", notifiedAt: now - 120 * 60_000,
        }])],
      ]);
      const res = await runCheckMonitor(cloud, [500], { runId: "r1" });
      expect(res.notifications).toEqual([]);
    }, 30000);

    it("sends DEGRADED once on entering when enabled, off by default, and not when resolving an incident", async () => {
      const offCloud = new Map([[STATUS, JSON.stringify({
        monitorId: "m1", runId: "prev", timestamp: 1, status: "UP", httpStatus: 200, durationMs: 50,
        attempts: 1, errorType: "", errorMessage: "",
      })]]);
      const offRes = await runCheckMonitor(offCloud, [200], { runId: "r0", durationMs: 5000, slowThresholdMs: 3000 });
      expect(offRes.notifications).toEqual([]);

      const onCloud = new Map([
        [POLICY, policyJson({ notifyOnDegraded: true })],
        [STATUS, JSON.stringify({
          monitorId: "m1", runId: "prev", timestamp: 1, status: "UP", httpStatus: 200, durationMs: 50,
          attempts: 1, errorType: "", errorMessage: "",
        })],
      ]);
      const entered = await runCheckMonitor(onCloud, [200], { runId: "r1", durationMs: 5000, slowThresholdMs: 3000 });
      expect(entered.notifyCalls).toHaveLength(1);
      expect(entered.notifyCalls[0].title).toBe("API phản hồi chậm");
      expect(entered.notifyCalls[0].body).toContain("5000 ms");
      expect(entered.notifyCalls[0].key).toMatch(/^slow-m1-\d+$/);

      const stayed = await runCheckMonitor(onCloud, [200], { runId: "r2", durationMs: 5200, slowThresholdMs: 3000 });
      expect(stayed.notifications).toEqual([]);

      const resolving = new Map([
        [POLICY, policyJson({ notifyOnDegraded: true })],
        [STATUS, JSON.stringify({
          monitorId: "m1", runId: "prev", timestamp: 1, status: "DOWN", httpStatus: 500, durationMs: 50,
          attempts: 1, errorType: "HTTP_ERROR", errorMessage: "",
        })],
        [INCIDENTS, JSON.stringify([{
          id: "inc-1", monitorId: "m1", monitorName: "API", startedAt: Date.now() - 60_000,
          resolvedAt: 0, failureCount: 1, reason: "HTTP_ERROR", status: "OPEN", notifiedAt: Date.now() - 60_000,
        }])],
      ]);
      const resResolve = await runCheckMonitor(resolving, [200], { runId: "r3", durationMs: 5000, slowThresholdMs: 3000 });
      expect(resResolve.notifications).toEqual(["API đã hoạt động lại"]);
    }, 30000);

    it("old incident without notifiedAt is not re-announced on DOWN but gets recovery push", async () => {
      const now = Date.now();
      const cloud = new Map([
        [POLICY, policyJson({ remindMinutes: 0 })],
        [INCIDENTS, JSON.stringify([{
          id: "inc-old", monitorId: "m1", monitorName: "API", startedAt: now - 60_000,
          resolvedAt: 0, failureCount: 1, reason: "HTTP_ERROR", status: "OPEN",
        }])],
      ]);
      const down = await runCheckMonitor(cloud, [500], { runId: "r1" });
      expect(down.notifications).toEqual([]);
      const up = await runCheckMonitor(cloud, [200], { runId: "r2" });
      expect(up.notifications).toEqual(["API đã hoạt động lại"]);
    }, 30000);
  });
});

describe("Uptime Monitor Autolang App", () => {
  it("has a valid WebOS manifest with cloud & UI permissions", () => {
    const files = loadUptimeMonitorFiles();
    const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
    expect(manifest.id).toBe("uptime-monitor");
    expect(manifest.engine).toBe("autolang");
    expect(manifest.permissions.cloud?.read).toBe(true);
    expect(manifest.permissions.cloud?.write).toBe(true);
    expect(manifest.supportsMobile).toBe(true);
  });

  it("discovers and compiles schedule entries and boundaries cleanly", async () => {
    const files = loadUptimeMonitorFiles();
    const build = await buildProjectSchedules(files);
    expect(build.discovery.schedules.map((s) => s.name).sort()).toEqual([
      "checkMonitor",
      "cleanupHistory",
      "weeklyReport",
    ]);
    if (!build.ok) {
      console.error("Schedule diagnostics:", JSON.stringify(build.diagnostics, null, 2));
    }
    expect(build.ok).toBe(true);
  });

  it("ships a valid App Studio project bundle with POSIX relative paths", () => {
    const bundlePath = resolve(process.cwd(), "public/apps/uptime-monitor/uptime-monitor.webos-project.json");
    const parsed = parseProjectBundle(readFileSync(bundlePath, "utf8"));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.bundle.manifest.author.id).toBe("a41439fe-3096-402b-873b-6c577daf454c");
      for (const relPath of Object.keys(parsed.bundle.files)) {
        expect(relPath).not.toContain("\\");
      }
    }
  });

  it("compiles client entry, shared modules, and schedule targets with zero errors and warnings", async () => {
    const files = loadUptimeMonitorFiles();
    const diagnostics = await checkAutolangSyntaxAndTypes({ entryFile: "main.atl", files });
    if (diagnostics.length > 0) {
      console.error("Compile diagnostics:", JSON.stringify(diagnostics, null, 2));
    }
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(diagnostics.filter((d) => d.severity === "warn")).toEqual([]);
  }, 30000);

  it("compiles and executes through the real runtime AutolangEngineAdapter and renders valid UI", async () => {
    const files = loadUptimeMonitorFiles();
    const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
    const source = files[manifest.entry];
    const modules: Record<string, string> = {};
    for (const [k, v] of Object.entries(files)) {
      if (k === "manifest.json" || k === manifest.entry) continue;
      modules[k] = v;
    }

    let renderedSchema = "";
    let currentEvent: { type: string; nodeId: string; value: string } | null = null;
    const state = new Map<string, string>();
    const data = new Map<string, string>();
    const host: HostAPI = {
      notify: () => undefined,
      log: () => undefined,
      app: { launchFile: () => "" },
      clipboard: { get: () => "", set: () => undefined, clear: () => undefined, hasText: () => false },
      ui: {
        render: (json: string) => { renderedSchema = json; },
        hasEvent: () => (currentEvent ? 1 : 0),
        eventType: () => currentEvent?.type ?? "",
        eventNode: () => currentEvent?.nodeId ?? "",
        eventValue: () => currentEvent?.value ?? "",
      },
      state: {
        has: (key) => state.has(key),
        keys: () => [...state.keys()],
        get: (k: string) => state.get(k) ?? "",
        set: (k: string, v: string) => { state.set(k, v); },
        remove: (k: string) => { state.delete(k); },
        clear: () => { state.clear(); },
      },
      data: {
        exists: (p: string) => (data.has(p) ? 1 : 0),
        readText: (p: string) => data.get(p) ?? "",
        writeText: (p: string, d: string) => { data.set(p, d); },
        remove: (p: string) => (data.delete(p) ? 1 : 0),
        mkdir: () => 1,
        list: () => "[]",
        stat: () => "",
        usage: () => 0,
        clear: () => { data.clear(); },
      },
      fs: {
        open: () => -1, read: () => "", write: () => 0, flush: () => 0, close: () => undefined,
        exists: () => 0, readText: () => "", writeText: () => undefined, remove: () => 0,
        mkdir: () => 0, list: () => "[]", stat: () => "",
      },
      net: { fetchJson: () => '{"status":403,"body":""}' },
      env: { profileJson: () => "{}" },
      json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
      scheduler: {
        invoke: () => "stub-id",
        execute: (_s, _op, name) => name || "none1",
        list: () => "[]",
        get: () => "",
        cancel: () => true,
        restart: () => true,
        delete: () => true,
        enable: () => true,
        disable: () => true,
        getLogs: () => "[]",
        getHistory: () => "[]",
        getOutput: () => "",
      },
      async: new AsyncRequests(() => undefined),
    };

    const adapter = new AutolangEngineAdapter({
      instanceId: "uptime-monitor-test",
      manifest,
      source,
      modules,
      host,
      setEvent: (ev) => {
        if (ev) {
          currentEvent = { type: ev.type, nodeId: ev.nodeId ?? "", value: ev.value ?? "" };
        } else {
          currentEvent = null;
        }
      },
    });
    try {
      const compiled = await adapter.init();
      if (!compiled.ok) {
        console.error("Runtime compile failed:", compiled.error);
      }
      expect(compiled.ok).toBe(true);

      const run = await adapter.run();
      if (!run.ok) {
        console.error("Runtime execution failed:", run.error);
      }
      expect(run.ok).toBe(true);
      expect(renderedSchema).not.toBe("");
      const validated = validateUiJson(renderedSchema);
      expect(validated.ok).toBe(true);
      let prevSchema = validated.ok ? validated.schema : null;

      // Exercise the editor through the same UI patches used by the shell.
      const findNode = (node: unknown, pred: (n: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
        if (!node || typeof node !== "object") return null;
        const rec = node as Record<string, unknown>;
        if (pred(rec)) return rec;
        for (const key of ["root", "body", "topBar", "bottomBar", "children", "footer"]) {
          const val = rec[key];
          if (Array.isArray(val)) {
            for (const item of val) {
              const hit = findNode(item, pred);
              if (hit) return hit;
            }
          } else if (val && typeof val === "object") {
            const hit = findNode(val, pred);
            if (hit) return hit;
          }
        }
        return null;
      };

      const checkPatch = (label: string) => {
        const nextVal = validateUiJson(renderedSchema);
        expect(nextVal.ok).toBe(true);
        if (prevSchema && nextVal.ok) {
          const patch = diffUISchema(prevSchema, nextVal.schema, { fullSizeBytes: renderedSchema.length });
          if (patch) {
            const applied = applyUIPatch(prevSchema, patch);
            const revalidated = validateUiSchema(applied);
            expect(revalidated.ok).toBe(true);
            prevSchema = revalidated.ok ? revalidated.schema : nextVal.schema;
            console.log(`[${label}] patch ops:`, JSON.stringify(patch.ops));
            return;
          }
          prevSchema = nextVal.schema;
          console.log(`[${label}] full replace`);
        }
      };

      const initial = JSON.parse(renderedSchema);
      const addBtn = findNode(initial, (n) => n.type === "button" && n.label === "Thêm Monitor");
      expect(addBtn).not.toBeNull();
      const afterOpen = await adapter.dispatchEvent({ seq: 1, type: "click", nodeId: String(addBtn!.id), value: "" });
      expect(afterOpen.ok).toBe(true);
      checkPatch("open");

      const modalAfterOpen = findNode(prevSchema, (n) => n.type === "modal");
      expect(modalAfterOpen?.open).toBe(true);
      expect(state.get("ui.editorOpen")).toBe("1");

      for (const value of ["A", "API"]) {
        const input = findNode(prevSchema, (n) => n.id === "form.name");
        expect(input).toBeTruthy();
        const result = await adapter.dispatchEvent({ seq: 2, type: "change", nodeId: String(input!.id), value });
        expect(result.ok).toBe(true);
        checkPatch("name");
        expect(findNode(prevSchema, (n) => n.type === "modal")?.open).toBe(true);
        expect(findNode(prevSchema, (n) => n.id === "form.name")?.value).toBe(value);
      }

      for (let click = 1; click <= 3; click += 1) {
        const cb = findNode(prevSchema, (n) => n.type === "checkbox" && n.label === "Bật giám sát");
        const modal = findNode(prevSchema, (n) => n.type === "modal");
        expect(modal?.open).toBe(true);
        expect(cb).not.toBeNull();
        const nextVal = cb!.checked ? "0" : "1";
        const res = await adapter.dispatchEvent({ seq: 2 + click, type: "change", nodeId: String(cb!.id), value: nextVal });
        expect(res.ok).toBe(true);
        checkPatch(`click-${click}`);
        const modalAfter = findNode(prevSchema, (n) => n.type === "modal");
        expect(modalAfter?.open).toBe(true);
      }
    } finally {
      await (host.async as AsyncRequests).shutdown();
      adapter.destroy();
    }
  }, 30000);

  it("reads stored data from older versions and keeps a copy of a file it cannot read", async () => {
    const files = loadUptimeMonitorFiles();
    const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
    const monitor = {
      id: "m1", name: "API cũ", url: "https://example.com", method: "GET", intervalSeconds: 60, timeoutSeconds: 10,
      retryCount: 1, expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: 1000, enabled: true,
      notifyDown: true, notifyRecovery: true, taskName: "t1", lastStatus: "UP", lastHttpStatus: 200, lastDurationMs: 5,
      lastCheckedAt: 1, lastError: "", consecutiveFailures: 0, createdAt: 1, updatedAt: 1,
    };
    const store = files["lib/store.atl"];
    const fileOf = (name: string) => new RegExp(`val ${name}[^=]*= "([^"]+)"`).exec(store)![1];
    const monitorsFile = fileOf("MONITORS_FILE");
    const incidentsFile = fileOf("INCIDENTS_FILE");
    const probe = `@import("lib/store")
fun main() {
    val items = loadMonitors()
    for (m in items) { OsData.writeText("out." + m.id, m.name + "|" + (m.syncStatus ?? "null")) }
    saveMonitors(items)
    OsData.writeText("incidents", loadIncidents().size().toString())
}
main()
`;
    const data = new Map<string, string>([
      [monitorsFile, JSON.stringify([monitor, { ...monitor, id: "m2", lastStatus: "PENDING_DELETE" }, { ...monitor, id: "m3", syncStatus: "SYNC_FAILED" }])],
      [incidentsFile, "[{hỏng"],
    ]);
    const host = {
      notify: () => undefined, log: () => undefined,
      data: {
        exists: (p: string) => (data.has(p) ? 1 : 0), readText: (p: string) => data.get(p) ?? "",
        writeText: (p: string, d: string) => void data.set(p, d), remove: (p: string) => (data.delete(p) ? 1 : 0),
        mkdir: () => 1, list: () => "[]", stat: () => "", usage: () => 0, clear: () => data.clear(),
      },
      json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
    } as unknown as HostAPI;
    const modules = Object.fromEntries(Object.entries(files).filter(([k]) => k !== "manifest.json" && k !== manifest.entry));
    const adapter = new AutolangEngineAdapter({
      instanceId: "uptime-store", manifest, source: probe, modules, host, setEvent: () => undefined,
    });
    try {
      expect((await adapter.init()).error).toBeUndefined();
      expect((await adapter.run()).error).toBeUndefined();
      expect(data.get("out.m1")).toBe("API cũ|SYNCED");
      expect(data.get("out.m2")).toBe("API cũ|PENDING_DELETE");
      expect(data.get("out.m3")).toBe("API cũ|SYNC_FAILED");
      expect(JSON.parse(data.get(monitorsFile)!)[0]).toEqual({ ...monitor, syncStatus: "SYNCED", alertAfterFailures: null, expectedText: null });
      expect(data.get("incidents")).toBe("0");
      expect(data.get(`${incidentsFile}.unreadable`)).toBe("[{hỏng");
    } finally {
      adapter.destroy();
    }
  }, 30000);

  describe("non-blocking async Scheduler flows", () => {
    const findNode = (node: unknown, pred: (n: Record<string, unknown>) => boolean): Record<string, unknown> | null => {
      if (!node || typeof node !== "object") return null;
      const rec = node as Record<string, unknown>;
      if (pred(rec)) return rec;
      for (const key of ["root", "body", "topBar", "bottomBar", "children", "footer", "navigation"]) {
        const val = rec[key];
        if (Array.isArray(val)) {
          for (const item of val) {
            const hit = findNode(item, pred);
            if (hit) return hit;
          }
        } else if (val && typeof val === "object") {
          const hit = findNode(val, pred);
          if (hit) return hit;
        }
      }
      return null;
    };

    async function createHarness(options: {
      initialMonitors?: Array<Record<string, unknown>>;
      listImpl?: (script: string) => string;
      getOutputImpl?: (script: string, taskName: string) => string;
      executeImpl?: (script: string, op: string, name: string) => string;
      deleteImpl?: (script: string, taskName: string) => boolean;
      cloudFiles?: Record<string, string>;
      initialHistory?: Array<Record<string, unknown>>;
      initialIncidents?: Array<Record<string, unknown>>;
      initialSettings?: Record<string, unknown>;
      holdList?: boolean;
      holdCheckOutput?: boolean;
    } = {}) {
      const files = loadUptimeMonitorFiles();
      const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
      const source = files[manifest.entry];
      const modules: Record<string, string> = {};
      for (const [k, v] of Object.entries(files)) {
        if (k === "manifest.json" || k === manifest.entry) continue;
        modules[k] = v;
      }

      let renderedSchema = "";
      let currentEvent: { type: string; nodeId: string; value: string } | null = null;
      const state = new Map<string, string>();
      const data = new Map<string, string>();
      if (options.initialMonitors) {
        data.set("monitors.json", JSON.stringify(options.initialMonitors));
      }

      if (options.initialHistory) data.set("history.json", JSON.stringify(options.initialHistory));
      if (options.initialIncidents) data.set("incidents.json", JSON.stringify(options.initialIncidents));

      if (options.initialSettings) data.set("settings.json", JSON.stringify(options.initialSettings));
      const cloudWrites = new Map<string, string>();
      const timers = new Set<string>();

      const syncCalls: string[] = [];
      const releaseLists: Array<() => void> = [];
      let releaseCheckOut: (() => void) | null = null;
      let chain: Promise<unknown> = Promise.resolve();
      const pendingDeliveries: Array<Promise<unknown>> = [];
      let seq = 0;

      const queueWork = <T,>(fn: () => Promise<T>): Promise<T> => {
        const next = chain.then(fn, fn);
        chain = next.catch(() => undefined);
        return next;
      };

      let adapterRef: AutolangEngineAdapter | null = null;

      const asyncRequests = new AsyncRequests((deliver) => {
        const p = queueWork(async () => {
          await deliver(async (id) => {
            currentEvent = { type: "asyncresult", nodeId: id, value: "" };
            if (adapterRef) {
              await adapterRef.dispatchEvent({ seq: ++seq, type: "asyncresult", nodeId: id, value: "" });
            }
          });
        });
        pendingDeliveries.push(p);
      });

      const host: HostAPI = {
        notify: () => undefined,
        log: () => undefined,
        app: { launchFile: () => "" },
        clipboard: { get: () => "", set: () => undefined, clear: () => undefined, hasText: () => false },
        ui: {
          render: (json: string) => { renderedSchema = json; },
          hasEvent: () => (currentEvent ? 1 : 0),
          eventType: () => currentEvent?.type ?? "",
          eventNode: () => currentEvent?.nodeId ?? "",
          eventValue: () => currentEvent?.value ?? "",
        },
        state: {
          has: (key) => state.has(key),
          keys: () => [...state.keys()],
          get: (k: string) => state.get(k) ?? "",
          set: (k: string, v: string) => { state.set(k, v); },
          remove: (k: string) => { state.delete(k); },
          clear: () => { state.clear(); },
        },
        data: {
          exists: (p: string) => (data.has(p) ? 1 : 0),
          readText: (p: string) => data.get(p) ?? "",
          writeText: (p: string, d: string) => { data.set(p, d); },
          remove: (p: string) => (data.delete(p) ? 1 : 0),
          mkdir: () => 1,
          list: () => "[]",
          stat: () => "",
          usage: () => 0,
          clear: () => { data.clear(); },
        },
        fs: {
          open: () => -1, read: () => "", write: () => 0, flush: () => 0, close: () => undefined,
          exists: () => 0, readText: () => "", writeText: () => undefined, remove: () => 0,
          mkdir: () => 0, list: () => "[]", stat: () => "",
        },
        net: { fetchJson: () => '{"status":403,"body":""}' },
        env: { profileJson: () => "{}" },
        json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
        scheduler: {
          invoke: () => { syncCalls.push("invoke"); return "stub-id"; },
          execute: (s, op, name) => {
            syncCalls.push(`execute:${s}:${op}:${name}`);
            return options.executeImpl ? options.executeImpl(s, op, name) : (name || "none1");
          },
          list: (s) => {
            syncCalls.push(`list:${s}`);
            if (options.holdList) {
              return new Promise<string>((resolve) => {
                releaseLists.push(() => resolve(options.listImpl ? options.listImpl(s) : "[]"));
              }) as unknown as string;
            }
            return options.listImpl ? options.listImpl(s) : "[]";
          },
          get: (s, name) => { syncCalls.push(`get:${s}:${name}`); return ""; },
          cancel: (s, name) => { syncCalls.push(`cancel:${s}:${name}`); return true; },
          restart: (s, name) => { syncCalls.push(`restart:${s}:${name}`); return true; },
          delete: (s, name) => {
            syncCalls.push(`delete:${s}:${name}`);
            return options.deleteImpl ? options.deleteImpl(s, name) : true;
          },
          enable: (s, name) => { syncCalls.push(`enable:${s}:${name}`); return true; },
          disable: (s, name) => { syncCalls.push(`disable:${s}:${name}`); return true; },
          getLogs: () => { syncCalls.push("getLogs"); return "[]"; },
          getHistory: () => { syncCalls.push("getHistory"); return "[]"; },
          getOutput: (s, name) => {
            syncCalls.push(`getOutput:${s}:${name}`);
            if (options.holdCheckOutput && name.startsWith("uptime-")) {
              return new Promise<string>((resolve) => {
                releaseCheckOut = () => resolve(options.getOutputImpl ? options.getOutputImpl(s, name) : "");
              }) as unknown as string;
            }
            return options.getOutputImpl ? options.getOutputImpl(s, name) : "";
          },
        },
        cloud: {
          readText: (path: string) => {
            const text = options.cloudFiles?.[path];
            if (text === undefined) throw new Error("FILE_NOT_FOUND: " + path);
            return text;
          },
          writeText: (path: string, text: string) => { cloudWrites.set(path, text); return true; },
        } as unknown as HostAPI["cloud"],
        async: asyncRequests,
        timer: {
          setTimeout: (id) => { timers.add(id); return true; },
          setInterval: () => true,
          cancel: (id) => { timers.delete(id); },
          cancelAll: () => { timers.clear(); },
        },
      };

      const adapter = new AutolangEngineAdapter({
        instanceId: "uptime-async-test",
        manifest,
        source,
        modules,
        host,
        setEvent: (ev) => {
          currentEvent = ev ? { type: ev.type, nodeId: ev.nodeId ?? "", value: ev.value ?? "" } : null;
        },
      });
      adapterRef = adapter;

      const init = await adapter.init();
      expect(init.ok).toBe(true);

      const drain = async (rounds = 6) => {
        for (let i = 0; i < rounds; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          await chain;
          await Promise.allSettled([...pendingDeliveries]);
        }
      };

      return {
        adapter,
        state,
        data,
        syncCalls,
        cloudWrites,
        timers,
        fireTimer: (id: string) => {
          timers.delete(id);
          return queueWork(() => adapter.dispatchEvent({ seq: ++seq, type: "timer", nodeId: id, value: "" }));
        },
        change: (nodeId: string, value: string) =>
          queueWork(() => adapter.dispatchEvent({ seq: ++seq, type: "change", nodeId, value })),
        schema: () => (renderedSchema ? JSON.parse(renderedSchema) : null),
        rawSchema: () => renderedSchema,
        run: () => queueWork(() => adapter.run()),
        click: (nodeId: string, value = "") =>
          queueWork(() => adapter.dispatchEvent({ seq: ++seq, type: "click", nodeId, value })),
        selectNav: (tabId: string) => {
          const parsed = renderedSchema ? JSON.parse(renderedSchema) : null;
          const nav = findNode(parsed, (n) => n.type === "adaptivescaffold");
          return queueWork(() => adapter.dispatchEvent({ seq: ++seq, type: "click", nodeId: String(nav?.id ?? ""), value: tabId }));
        },
        drain,
        releaseList: () => {
          while (releaseLists.length > 0) {
            releaseLists.shift()?.();
          }
        },
        releaseCheckOut: () => releaseCheckOut?.(),
        asyncRequests,
        destroy: async () => {
          await asyncRequests.shutdown();
          adapter.destroy();
        },
      };
    }

    it("does not call scheduler synchronously on constructor or tab click, and switches tab before listAsync answers", async () => {
      const h = await createHarness({ holdList: true });
      try {
        const res = await h.run();
        expect(res.ok).toBe(true);
        // Right after run(), listAsync has only been queued; no synchronous scheduler call occurred.
        expect(h.syncCalls).toEqual([]);
        expect(h.rawSchema()).toContain("Đang kết nối Scheduler");

        // Switch to Settings tab while sched:list is still pending.
        const tabRes = await h.selectNav("settings");
        expect(tabRes.ok).toBe(true);
        expect(h.rawSchema()).toContain("Cài đặt giám sát");
        // Wait until AsyncRequests invokes host.scheduler.list in a macrotask.
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(h.syncCalls).toEqual(["list:checkMonitor", "list:weeklyReport", "list:cleanupHistory"]);

        h.releaseList();
        await h.drain();
        expect(h.rawSchema()).toContain("Scheduler đã kết nối");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("opens on the overview after being closed on the settings tab", async () => {
      const h = await createHarness({});
      try {
        await h.run();
        await h.drain();
        await h.selectNav("settings");
        await h.drain();
        expect(h.rawSchema()).toContain("Cài đặt giám sát");
        await h.run();
        await h.drain();
        expect(h.rawSchema()).not.toContain("Cài đặt giám sát");
        expect(h.state.get("ui.activeTab")).toBe("overview");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("applies monitor outputs returned after async refresh", async () => {
      const monitor = {
        id: "m1",
        name: "API Prod",
        url: "https://example.com/health",
        method: "GET",
        intervalSeconds: 60,
        timeoutSeconds: 10,
        retryCount: 1,
        expectedStatusMin: 200,
        expectedStatusMax: 299,
        slowThresholdMs: 1000,
        enabled: true,
        notifyDown: true,
        notifyRecovery: true,
        taskName: "uptime-m1",
        lastStatus: "PENDING",
        lastHttpStatus: 0,
        lastDurationMs: 0,
        lastCheckedAt: 0,
        lastError: "",
        consecutiveFailures: 0,
        createdAt: 1,
        updatedAt: 1,
        syncStatus: "SYNCED",
      };
      const outPayload = JSON.stringify({
        monitorId: "m1",
        status: "UP",
        statusCode: 200,
        durationMs: 123,
        checkedAt: "2026-12-24T04:00:00Z",
        attempts: 1,
        errorType: "",
        error: "",
        runId: "run-1",
        checkedAtMs: Date.now(),
      });
      const h = await createHarness({
        initialMonitors: [monitor],
        listImpl: () => JSON.stringify([{ taskName: "uptime-m1" }]),
        getOutputImpl: () => outPayload,
      });
      try {
        await h.run();
        await h.drain();
        const savedMonitors = JSON.parse(h.data.get("monitors.json") ?? "[]");
        expect(savedMonitors).toHaveLength(1);
        expect(savedMonitors[0].lastStatus).toBe("UP");
        expect(savedMonitors[0].lastHttpStatus).toBe(200);
        expect(savedMonitors[0].lastDurationMs).toBe(123);
        const savedHistory = JSON.parse(h.data.get("history.json") ?? "[]");
        expect(savedHistory).toHaveLength(1);
        expect(savedHistory[0].runId).toBe("run-1");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("fills in checks and incidents the Scheduler recorded while the app was closed", async () => {
      const now = Date.now();
      const step = 600_000;
      const monitor = {
        id: "m1", name: "API", url: "https://example.com", method: "GET", intervalSeconds: 600, timeoutSeconds: 10,
        retryCount: 1, expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: 1000, enabled: true,
        notifyDown: true, notifyRecovery: true, taskName: "uptime-m1", lastStatus: "UP", lastHttpStatus: 200,
        lastDurationMs: 5, lastCheckedAt: 1, lastError: "", consecutiveFailures: 0, createdAt: 1, updatedAt: 1,
        syncStatus: "SYNCED",
      };
      const check = (monitorId: string, runId: string, timestamp: number, i = 0) => ({
        monitorId, runId, timestamp, status: "UP", httpStatus: 200, durationMs: 50 + ((i * 37) % 400),
        attempts: 1, errorType: "", errorMessage: "",
      });
      const server = Array.from({ length: 500 }, (_, i) => check("m1", `run-${i}`, now - (499 - i) * step, i));
      const incident = {
        id: "inc-server", monitorId: "m1", monitorName: "API", startedAt: now - 5 * step, resolvedAt: now - 4 * step,
        failureCount: 2, reason: "TIMEOUT", status: "RESOLVED",
      };
      const older = Array.from({ length: 1498 }, (_, i) => check("m1", `old-${i}`, now - (3000 - i) * step, i));
      const h = await createHarness({
        initialMonitors: [monitor],
        initialSettings: { ...OLD_SETTINGS, saveChecks: true, maxChecks: 1000 },
        initialHistory: [...older, server[100], check("other", "x-1", now - 50 * step - 1), server[499]],
        initialIncidents: [{ ...incident, id: "inc-local", resolvedAt: 0, status: "OPEN" }],
        listImpl: () => JSON.stringify([{ taskName: "uptime-m1" }]),
        getOutputImpl: () => JSON.stringify({
          monitorId: "m1", status: "UP", statusCode: 200, durationMs: 50, checkedAt: "x", attempts: 1,
          errorType: "", error: "", runId: "run-499", checkedAtMs: now,
        }),
        cloudFiles: {
          "uptime/checks/m1.json": JSON.stringify(server),
          "uptime/incidents.json": JSON.stringify([incident, { ...incident, id: "gone", monitorId: "deleted" }]),
        },
      });
      try {
        await h.run();
        await h.drain(12);
        const history = JSON.parse(h.data.get("history.json") ?? "[]") as Array<{ runId: string; timestamp: number }>;
        expect(history).toHaveLength(1001);
        expect(new Set(history.map((row) => row.runId)).size).toBe(1001);
        expect(history.map((row) => row.timestamp)).toEqual(history.map((row) => row.timestamp).sort((a, b) => a - b));
        expect(JSON.parse(h.data.get("incidents.json") ?? "[]")).toEqual([{ ...incident, notifiedAt: null }]);

        expect((await h.selectNav("history")).ok).toBe(true);
        // The detail page does the heaviest work: every statistic over a full local history.
        h.state.set("ui.activeTab", "monitors");
        h.state.set("ui.selectedMonitorId", "m1");
        const started = performance.now();
        const detail = await h.run();
        console.log("detail ms", Math.round(performance.now() - started));
        expect(detail.error).toBeUndefined();
        expect(h.rawSchema()).toContain("P95");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("saves the history policy for the Scheduler and applies it only after pressing Save", async () => {
      const rows = Array.from({ length: 120 }, (_, i) => ({
        monitorId: "m1", runId: `run-${i}`, timestamp: 1000 + i, status: "UP", httpStatus: 200, durationMs: 50,
        attempts: 1, errorType: "", errorMessage: "",
      }));
      const monitor = {
        id: "m1", name: "API", url: "https://example.com", method: "GET", intervalSeconds: 600, timeoutSeconds: 10,
        retryCount: 1, expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: 1000, enabled: true,
        notifyDown: true, notifyRecovery: true, taskName: "uptime-m1", lastStatus: "UP", lastHttpStatus: 200,
        lastDurationMs: 5, lastCheckedAt: 1, lastError: "", consecutiveFailures: 0, createdAt: 1, updatedAt: 1,
        syncStatus: "SYNCED",
      };
      let runId = "run-119";
      let checkedAtMs = 1119;
      const h = await createHarness({
        initialMonitors: [monitor], initialHistory: rows, initialSettings: OLD_SETTINGS,
        listImpl: () => JSON.stringify([{ taskName: "uptime-m1" }]),
        getOutputImpl: () => JSON.stringify({
          monitorId: "m1", status: "DOWN", statusCode: 500, durationMs: 50, checkedAt: "x", attempts: 2,
          errorType: "HTTP_ERROR", error: "lỗi", runId, checkedAtMs,
        }),
      });
      const history = () => JSON.parse(h.data.get("history.json")!) as Array<{ runId: string }>;
      const node = (pred: (n: Record<string, unknown>) => boolean) => findNode(h.schema(), pred);
      try {
        await h.run();
        await h.drain();
        await h.selectNav("settings");
        await h.drain();
        // Settings written before this option existed keep saving.
        expect(node((n) => n.id === "settings.saveChecks")?.checked).toBe(true);
        expect(node((n) => n.id === "settings.maxChecks")?.value).toBe("500 lượt");

        expect((await h.change("settings.maxChecks", "50 lượt")).ok).toBe(true);
        expect((await h.change("settings.saveChecks", "0")).ok).toBe(true);
        expect(history()).toHaveLength(120);

        const save = node((n) => n.type === "button" && n.label === "Lưu cài đặt");
        expect((await h.click(String(save!.id))).ok).toBe(true);
        await h.drain();
        expect(JSON.parse(h.cloudWrites.get("uptime/settings.json")!)).toEqual({
          saveChecks: false,
          maxChecks: 50,
          notifyOnDegraded: true,
          remindMinutes: 0,
          alerts: [{ monitorId: "m1", notifyDown: true, notifyRecovery: true, alertAfterFailures: 1 }],
        });
        expect(JSON.parse(h.data.get("settings.json")!)).toMatchObject({ notifyOnDegraded: true, saveChecks: false, maxChecks: 50, remindMinutes: 0 });
        expect(history().map((row) => row.runId)).toEqual(rows.slice(70).map((row) => row.runId));

        // A run seen several times counts once even though it is no longer in the history.
        runId = "run-new";
        checkedAtMs = 5000;
        for (let i = 0; i < 3; i += 1) {
          const refresh = node((n) => n.type === "button" && n.label === "Làm mới");
          await h.click(String(refresh!.id));
          await h.drain();
        }
        expect(history()).toHaveLength(50);
        const saved = JSON.parse(h.data.get("monitors.json")!)[0];
        expect(saved).toMatchObject({ lastStatus: "DOWN", consecutiveFailures: 1 });
        expect(JSON.parse(h.data.get("incidents.json")!)).toHaveLength(1);
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("checks a manual monitor only on request and waits until its result is ready", async () => {
      const monitor = {
        id: "m1", name: "API", url: "https://example.com", method: "GET", intervalSeconds: 600, timeoutSeconds: 10,
        retryCount: 1, expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: 1000, enabled: true,
        notifyDown: true, notifyRecovery: true, taskName: "uptime-m1", lastStatus: "UP", lastHttpStatus: 200,
        lastDurationMs: 5, lastCheckedAt: 1, lastError: "", consecutiveFailures: 0, createdAt: 1, updatedAt: 1,
        syncStatus: "SYNCED",
      };
      let ready = false;
      const h = await createHarness({
        initialMonitors: [monitor],
        executeImpl: () => "auto-1",
        deleteImpl: () => { throw new Error('FILE_NOT_FOUND: Không tìm thấy tác vụ "uptime-m1".'); },
        getOutputImpl: (_s, name) => name === "auto-1" && ready
          ? JSON.stringify({
              monitorId: "m1", status: "UP", statusCode: 200, durationMs: 42, checkedAt: "x", attempts: 1,
              errorType: "", error: "", runId: "run-manual", checkedAtMs: 5000,
            })
          : "",
      });
      const button = (label: string) => findNode(h.schema(), (n) => n.type === "button" && n.label === label);
      const press = async (label: string) => {
        expect((await h.click(String(button(label)!.id))).ok).toBe(true);
        await h.drain();
      };
      const stored = () => JSON.parse(h.data.get("monitors.json")!);
      try {
        await h.run();
        await h.drain();
        await press("Sửa");
        await h.change("form.interval", "Chỉ khi tôi bấm");
        expect(findNode(h.schema(), (n) => n.id === "form.enabled")).toBeNull();
        h.syncCalls.length = 0;
        const save = findNode(h.schema(), (n) => n.type === "button" && String(n.label).startsWith("Lưu"));
        await press(String(save!.label));
        // The recurring task is removed, and one that is already gone counts as removed.
        expect(h.syncCalls).toEqual(["delete:checkMonitor:uptime-m1"]);
        expect(stored()[0]).toMatchObject({ intervalSeconds: 0, enabled: true, syncStatus: "SYNCED" });
        expect(button("Tạm dừng")).toBeNull();

        h.syncCalls.length = 0;
        await press("Làm mới");
        expect(h.syncCalls).toEqual(["list:checkMonitor"]);

        await press("Kiểm tra ngay");
        expect(button("Kiểm tra ngay")?.loading).toBe(true);
        expect([...h.timers]).toEqual(["poll:check-out:m1"]);
        await h.fireTimer("poll:check-out:m1");
        await h.drain();
        expect(h.data.get("history.json") ?? "[]").not.toContain("run-manual");

        ready = true;
        await h.fireTimer("poll:check-out:m1");
        await h.drain();
        expect(h.data.get("history.json")).toContain("run-manual");
        expect(button("Kiểm tra ngay")?.loading).not.toBe(true);
        expect(h.timers.size).toBe(0);

        await press("Xóa");
        expect(stored()).toEqual([]);
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("does not resurrect a monitor deleted while a check is pending", async () => {
      const monitor = {
        id: "m1",
        name: "API Delete",
        url: "https://example.com/health",
        method: "GET",
        intervalSeconds: 60,
        timeoutSeconds: 10,
        retryCount: 1,
        expectedStatusMin: 200,
        expectedStatusMax: 299,
        slowThresholdMs: 1000,
        enabled: true,
        notifyDown: true,
        notifyRecovery: true,
        taskName: "uptime-m1",
        lastStatus: "PENDING",
        lastHttpStatus: 0,
        lastDurationMs: 0,
        lastCheckedAt: 0,
        lastError: "",
        consecutiveFailures: 0,
        createdAt: 1,
        updatedAt: 1,
        syncStatus: "SYNCED",
      };
      const outPayload = JSON.stringify({
        monitorId: "m1",
        status: "UP",
        statusCode: 200,
        durationMs: 88,
        checkedAt: "2026-12-24T04:01:00Z",
        attempts: 1,
        errorType: "",
        error: "",
        runId: "run-del",
        checkedAtMs: Date.now(),
      });
      const h = await createHarness({
        initialMonitors: [monitor],
        listImpl: () => JSON.stringify([{ taskName: "uptime-m1" }]),
        getOutputImpl: () => outPayload,
        holdCheckOutput: true,
      });
      try {
        await h.run();
        await h.drain(2);
        const deleteBtn = findNode(h.schema(), (n) => n.type === "button" && n.label === "Xóa");
        expect(deleteBtn).not.toBeNull();
        await h.click(String(deleteBtn!.id));
        await h.drain(3);
        expect(JSON.parse(h.data.get("monitors.json") ?? "[]")).toHaveLength(0);

        // Now let the late check output arrive.
        h.releaseCheckOut();
        await h.drain(3);
        expect(JSON.parse(h.data.get("monitors.json") ?? "[]")).toHaveLength(0);
        expect(JSON.parse(h.data.get("history.json") ?? "[]")).toHaveLength(0);
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("shows not connected when listAsync fails", async () => {
      const h = await createHarness({
        listImpl: () => { throw new Error("NETWORK_ERROR: offline"); },
      });
      try {
        await h.run();
        await h.drain();
        expect(h.rawSchema()).toContain("Scheduler chưa kết nối");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("keeps the rule of a monitor whose deletion the Scheduler has not confirmed", async () => {
      const h = await createHarness({
        initialMonitors: [{
          id: "m1", name: "API", url: "https://example.com", method: "GET", intervalSeconds: 600, timeoutSeconds: 10,
          retryCount: 1, expectedStatusMin: 200, expectedStatusMax: 299, slowThresholdMs: 1000, enabled: false,
          notifyDown: false, notifyRecovery: false, taskName: "uptime-m1", lastStatus: "UP", lastHttpStatus: 200,
          lastDurationMs: 5, lastCheckedAt: 1, lastError: "", consecutiveFailures: 0, createdAt: 1, updatedAt: 1,
          syncStatus: "PENDING_DELETE", alertAfterFailures: 3,
        }],
      });
      try {
        await h.run();
        await h.drain();
        await h.selectNav("settings");
        await h.drain();
        const save = findNode(h.schema(), (n) => n.type === "button" && n.label === "Lưu cài đặt");
        expect((await h.click(String(save!.id))).ok).toBe(true);
        await h.drain();
        expect(JSON.parse(h.cloudWrites.get("uptime/settings.json")!).alerts).toEqual([
          { monitorId: "m1", notifyDown: false, notifyRecovery: false, alertAfterFailures: 3 },
        ]);
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("writes policy with rule when saving a monitor and removes rule when deleting", async () => {
      const h = await createHarness({
        initialSettings: { ...OLD_SETTINGS, saveChecks: true, maxChecks: 200 },
      });
      const button = (label: string) => findNode(h.schema(), (n) => n.type === "button" && n.label === label);
      const press = async (label: string) => {
        expect((await h.click(String(button(label)!.id))).ok).toBe(true);
        await h.drain();
      };
      try {
        await h.run();
        await h.drain();
        await press("Thêm Monitor");
        await h.change("form.name", "API New");
        await h.change("form.url", "https://example.com/ok");
        await h.change("form.alertAfterFailures", "3 lượt");
        expect(h.state.get("ui.formAlertAfterFailuresLabel")).toBe("3 lượt");
        await press("Lưu");

        const savedMonitors = JSON.parse(h.data.get("monitors.json")!);
        expect(savedMonitors).toHaveLength(1);
        expect(savedMonitors[0].alertAfterFailures).toBe(3);
        const createdPolicy = JSON.parse(h.cloudWrites.get("uptime/settings.json")!);
        expect(createdPolicy).toEqual({
          saveChecks: true,
          maxChecks: 200,
          notifyOnDegraded: true,
          remindMinutes: 0,
          alerts: [{ monitorId: savedMonitors[0].id, notifyDown: true, notifyRecovery: true, alertAfterFailures: 3 }],
        });

        await press("Xóa");
        const afterDeletePolicy = JSON.parse(h.cloudWrites.get("uptime/settings.json")!);
        expect(afterDeletePolicy.alerts).toEqual([]);
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("saves expectedText from form, blocks HEAD with expectedText, and passes expectedText to schedule", async () => {
      const h = await createHarness();
      const button = (label: string) => findNode(h.schema(), (n) => n.type === "button" && n.label === label);
      const press = async (label: string) => {
        expect((await h.click(String(button(label)!.id))).ok).toBe(true);
        await h.drain();
      };
      try {
        await h.run();
        await h.drain();
        await press("Thêm Monitor");
        await h.change("form.name", "Blog");
        await h.change("form.url", "https://example.com/blog");
        await h.change("form.method", "HEAD");
        await h.change("form.expectedText", "  Xin chào  ");
        await press("Lưu");
        expect(h.rawSchema()).toContain("HEAD không trả nội dung, hãy chọn GET để kiểm tra chữ trong trang.");
        expect(JSON.parse(h.data.get("monitors.json") ?? "[]")).toHaveLength(0);

        await h.change("form.method", "GET");
        await press("Lưu");
        const saved = JSON.parse(h.data.get("monitors.json")!);
        expect(saved).toHaveLength(1);
        expect(saved[0].expectedText).toBe("Xin chào");
        expect(h.syncCalls.some((c) => c.startsWith("execute:checkMonitor:"))).toBe(true);
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("toggles weekly report cron schedule and runs trial polling weeklyReport", async () => {
      let trialReady = false;
      const h = await createHarness({
        executeImpl: (s, _op, name) => {
          if (s === "weeklyReport") return name || "trial-1";
          return name || "none1";
        },
        getOutputImpl: (s, _name) => {
          if (s === "weeklyReport" && trialReady) {
            return JSON.stringify({ status: "OK", notified: true, periodStart: "2026-12-21", periodEnd: "2026-12-27" });
          }
          return "";
        },
      });
      const button = (label: string) => findNode(h.schema(), (n) => n.type === "button" && n.label === label);
      try {
        await h.run();
        await h.drain();
        await h.selectNav("settings");
        await h.drain();
        expect(h.syncCalls.some((c) => c === "list:weeklyReport")).toBe(true);

        h.syncCalls.length = 0;
        await h.change("settings.weeklyEnabled", "1");
        await h.drain();
        expect(h.syncCalls.some((c) => c.startsWith("execute:weeklyReport:") && c.endsWith(":weekly"))).toBe(true);

        h.syncCalls.length = 0;
        await h.change("settings.weeklyEnabled", "0");
        await h.drain();
        expect(h.syncCalls).toContain("delete:weeklyReport:weekly");

        h.syncCalls.length = 0;
        await h.click(String(button("Gửi thử ngay")!.id));
        await h.drain();
        expect(h.syncCalls.some((c) => c.startsWith("execute:weeklyReport:") && c.includes(":trial-"))).toBe(true);
        expect([...h.timers]).toContain("poll:weekly-trial-out");

        trialReady = true;
        await h.fireTimer("poll:weekly-trial-out");
        await h.drain();
        expect(h.syncCalls.some((c) => c.startsWith("getOutput:weeklyReport:trial-"))).toBe(true);
        expect(h.rawSchema()).toContain("Đã gửi thử báo cáo tuần.");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("restores missing monitors from Scheduler task list on a fresh device, skips test tasks, and syncs enabled toggle", async () => {
      let enabledFlag = true;
      const h = await createHarness({
        listImpl: (script) => {
          if (script === "checkMonitor") {
            return JSON.stringify([
              {
                taskName: "uptime-remote-1",
                scriptName: "checkMonitor",
                enabled: enabledFlag,
                triggerType: "interval",
                triggerConfig: { type: "interval", intervalSeconds: 300 },
                input: {
                  monitorId: "remote-1",
                  url: "https://status.example.com/health",
                  method: "GET",
                  timeoutSeconds: 10,
                  retryCount: 2,
                  expectedStatusMin: 200,
                  expectedStatusMax: 299,
                  slowThresholdMs: 2500,
                  monitorName: "Status Page",
                  testOnly: false,
                  expectedText: "OK",
                },
              },
              {
                taskName: "test-1",
                scriptName: "checkMonitor",
                enabled: true,
                input: {
                  monitorId: "test-connection",
                  url: "https://ignored.example.com",
                  testOnly: true,
                },
              },
            ]);
          }
          if (script === "cleanupHistory") {
            return JSON.stringify([{ taskName: "uptime-cleanup-daily", enabled: true }]);
          }
          return "[]";
        },
      });
      try {
        await h.run();
        await h.drain();
        const saved = JSON.parse(h.data.get("monitors.json") ?? "[]");
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({
          id: "remote-1",
          name: "Status Page",
          url: "https://status.example.com/health",
          intervalSeconds: 300,
          slowThresholdMs: 2500,
          enabled: true,
          expectedText: "OK",
          syncStatus: "SYNCED",
          taskName: "uptime-remote-1",
        });

        // Toggling off in native Schedules updates local SYNCED monitor on refresh
        enabledFlag = false;
        const refresh = findNode(h.schema(), (n) => n.type === "button" && n.label === "Làm mới");
        await h.click(String(refresh!.id));
        await h.drain();
        const updated = JSON.parse(h.data.get("monitors.json") ?? "[]");
        expect(updated[0]).toMatchObject({
          id: "remote-1",
          enabled: false,
          lastStatus: "PAUSED",
        });

        // Settings tab checks cleanupHistory status
        await h.selectNav("settings");
        await h.drain();
        expect(h.rawSchema()).toContain("Đã bật hằng ngày");
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("loads monitors from Cloud uptime/monitors.json without clobbering local pending edits", async () => {
      const baseMonitor = {
        id: "m-cloud",
        name: "Cloud API",
        url: "https://cloud.example.com",
        method: "GET",
        intervalSeconds: 600,
        timeoutSeconds: 15,
        retryCount: 2,
        expectedStatusMin: 200,
        expectedStatusMax: 299,
        slowThresholdMs: 3000,
        enabled: true,
        notifyDown: false,
        notifyRecovery: true,
        taskName: "uptime-m-cloud",
        lastStatus: "UP",
        lastHttpStatus: 200,
        lastDurationMs: 120,
        lastCheckedAt: 1000,
        lastError: "",
        consecutiveFailures: 0,
        createdAt: 100,
        updatedAt: 100,
        syncStatus: "SYNCED",
        alertAfterFailures: 3,
        expectedText: "healthy",
      };
      const localPendingUpdate = {
        ...baseMonitor,
        id: "m-upd",
        name: "Local Edited",
        taskName: "uptime-m-upd",
        syncStatus: "PENDING_UPDATE",
      };
      const localPendingCreate = {
        ...baseMonitor,
        id: "m-new",
        name: "Local New",
        taskName: "uptime-m-new",
        syncStatus: "PENDING_CREATE",
      };
      const localPendingDelete = {
        ...baseMonitor,
        id: "m-del",
        name: "Local Deleting",
        taskName: "uptime-m-del",
        enabled: false,
        syncStatus: "PENDING_DELETE",
      };
      const h = await createHarness({
        initialMonitors: [localPendingUpdate, localPendingCreate, localPendingDelete],
        cloudFiles: {
          "uptime/monitors.json": JSON.stringify([
            baseMonitor,
            { ...localPendingUpdate, name: "Stale Cloud Name" },
            { ...localPendingDelete, enabled: true, syncStatus: "SYNCED" },
          ]),
        },
      });
      try {
        await h.run();
        await h.drain();
        const saved = JSON.parse(h.data.get("monitors.json") ?? "[]") as Array<Record<string, unknown>>;
        const byId = new Map(saved.map((m) => [String(m.id), m]));
        expect(byId.size).toBe(4);
        expect(byId.get("m-cloud")).toMatchObject({ name: "Cloud API", notifyDown: false, alertAfterFailures: 3, expectedText: "healthy" });
        expect(byId.get("m-upd")).toMatchObject({ name: "Local Edited", syncStatus: "PENDING_UPDATE" });
        expect(byId.get("m-new")).toMatchObject({ name: "Local New", syncStatus: "PENDING_CREATE" });
        expect(byId.get("m-del")).toMatchObject({ name: "Local Deleting", enabled: false, syncStatus: "PENDING_DELETE" });
      } finally {
        await h.destroy();
      }
    }, 30000);

    it("renders dedicated Monitors tab distinct from Overview", async () => {
      const monitor = {
        id: "m1",
        name: "Web Prod",
        url: "https://web.example.com",
        method: "GET",
        intervalSeconds: 300,
        timeoutSeconds: 10,
        retryCount: 1,
        expectedStatusMin: 200,
        expectedStatusMax: 299,
        slowThresholdMs: 1000,
        enabled: true,
        notifyDown: true,
        notifyRecovery: true,
        taskName: "uptime-m1",
        lastStatus: "UP",
        lastHttpStatus: 200,
        lastDurationMs: 80,
        lastCheckedAt: Date.now(),
        lastError: "",
        consecutiveFailures: 0,
        createdAt: 1,
        updatedAt: 1,
        syncStatus: "SYNCED",
      };
      const paused = {
        ...monitor,
        id: "m2",
        name: "Staging",
        taskName: "uptime-m2",
        enabled: false,
        lastStatus: "PAUSED",
      };
      const h = await createHarness({ initialMonitors: [monitor, paused] });
      try {
        await h.run();
        await h.drain();
        // Overview contains summary stats and scheduler banner
        expect(h.rawSchema()).toContain("Tổng monitor");
        expect(h.rawSchema()).toContain("Đã kết nối Scheduler");
        expect(h.rawSchema()).not.toContain("Quản lý monitor");

        // Monitors tab focuses on management list & filter without overview cards/banner
        await h.selectNav("monitors");
        await h.drain();
        expect(h.rawSchema()).toContain("Quản lý monitor");
        expect(h.rawSchema()).toContain("2 monitor · 1 đang bật · 1 tạm dừng");
        expect(h.rawSchema()).not.toContain("Tổng monitor");
        expect(h.rawSchema()).not.toContain("Đã kết nối Scheduler");
        expect(h.rawSchema()).toContain("Web Prod");
        expect(h.rawSchema()).toContain("Staging");

        // Filter to paused only
        const pausedBtn = findNode(h.schema(), (n) => n.type === "button" && String(n.label).startsWith("Tạm dừng ("));
        expect(pausedBtn).not.toBeNull();
        await h.click(String(pausedBtn!.id));
        await h.drain();
        expect(h.rawSchema()).not.toContain("Web Prod");
        expect(h.rawSchema()).toContain("Staging");
      } finally {
        await h.destroy();
      }
    }, 30000);
  });
});

describe("content check and daily totals", () => {
  it("runs pure matching, error label, and validation logic", async () => {
    const files = loadUptimeMonitorFiles();
    const manifest = parseManifest(JSON.parse(files["manifest.json"]), "uptime-monitor");
    const data = new Map<string, string>();
    const probe = `@import("shared/formatting")
fun main() {
    OsData.writeText("m1", if (matchesExpectedText("Hello WORLD", "world")) "1" else "0")
    OsData.writeText("m2", if (matchesExpectedText("Hello", "missing")) "1" else "0")
    OsData.writeText("m3", if (matchesExpectedText("Hello", "  ")) "1" else "0")
    OsData.writeText("t1", textMissingMessage("OK", false))
    OsData.writeText("t2", textMissingMessage("OK", true))
    OsData.writeText("v1", validateExpectedText("abc", "HEAD"))
    OsData.writeText("v2", validateExpectedText("abc", "GET"))
    OsData.writeText("l1", errorTypeLabel("TEXT_MISSING"))
    OsData.writeText("l2", errorTypeLabel("UNSUPPORTED_CONTENT"))
}
main()
`;
    const host = {
      notify: () => undefined, log: () => undefined,
      data: {
        exists: (p: string) => (data.has(p) ? 1 : 0), readText: (p: string) => data.get(p) ?? "",
        writeText: (p: string, d: string) => void data.set(p, d), remove: (p: string) => (data.delete(p) ? 1 : 0),
        mkdir: () => 1, list: () => "[]", stat: () => "", usage: () => 0, clear: () => data.clear(),
      },
      json: { escape: (s: string) => JSON.stringify(s).slice(1, -1) },
    } as unknown as HostAPI;
    const modules = Object.fromEntries(Object.entries(files).filter(([k]) => k !== "manifest.json" && k !== manifest.entry));
    const adapter = new AutolangEngineAdapter({ instanceId: "uptime-pure", manifest, source: probe, modules, host, setEvent: () => undefined });
    try {
      expect((await adapter.init()).ok).toBe(true);
      expect((await adapter.run()).ok).toBe(true);
      expect(data.get("m1")).toBe("1");
      expect(data.get("m2")).toBe("0");
      expect(data.get("m3")).toBe("1");
      expect(data.get("t1")).toBe("Trang không chứa chữ cần có: OK");
      expect(data.get("t2")).toBe("Trang không chứa chữ cần có: OK trong 256 KB đầu");
      expect(data.get("v1")).toBe("HEAD không trả nội dung, hãy chọn GET để kiểm tra chữ trong trang.");
      expect(data.get("v2")).toBe("");
      expect(data.get("l1")).toBe("Thiếu chữ cần có");
      expect(data.get("l2")).toBe("Nội dung không phải văn bản");
    } finally {
      adapter.destroy();
    }
  }, 30000);

  it("handles TEXT_MISSING retries, UNSUPPORTED_CONTENT no-retry, and empty expectedText unchanged", async () => {
    const emptyRes = await runCheckMonitor(new Map(), [200], { expectedText: "" });
    expect(emptyRes.httpRequestCalls).toBe(1);
    expect(emptyRes.getTextCalls).toBe(0);
    expect(emptyRes.output.status).toBe("UP");

    const missingRes = await runCheckMonitor(new Map(), [200], {
      expectedText: "Đang hoạt động",
      bodyText: "<html>Bảo trì</html>",
      truncated: true,
    });
    expect(missingRes.getTextCalls).toBe(3);
    expect(missingRes.httpRequestCalls).toBe(0);
    expect(missingRes.output.status).toBe("DOWN");
    expect(missingRes.output.errorType).toBe("TEXT_MISSING");
    expect(missingRes.output.error).toBe("Trang không chứa chữ cần có: Đang hoạt động trong 256 KB đầu");

    const unsupportedRes = await runCheckMonitor(new Map(), [200], {
      expectedText: "abc",
      errorType: "UNSUPPORTED_CONTENT",
      error: "binary",
    });
    expect(unsupportedRes.getTextCalls).toBe(1);
    expect(unsupportedRes.output.status).toBe("DOWN");
    expect(unsupportedRes.output.errorType).toBe("UNSUPPORTED_CONTENT");
  }, 30000);

  it("seeds daily totals even when saveChecks is off, deduplicates by lastRunId, and trims to 21 days", async () => {
    const baseMs = Date.UTC(2026, 11, 27, 2, 0, 0); // 2026-12-27 09:00 VN
    const dayMs = 86400000;
    const seedChecks = Array.from({ length: 22 }, (_, i) => ({
      monitorId: "m1", runId: `old-${i}`, timestamp: baseMs - (22 - i) * dayMs,
      status: i === 20 ? "UNKNOWN" : "UP", httpStatus: 200, durationMs: 100 + i, attempts: 1, errorType: "", errorMessage: "",
    }));
    const cloud = new Map<string, string>([
      ["uptime/settings.json", JSON.stringify({ saveChecks: false, maxChecks: 500 })],
      ["uptime/checks/m1.json", JSON.stringify(seedChecks)],
    ]);
    await runCheckMonitor(cloud, [200], { runId: "r-day1", nowMs: baseMs, durationMs: 150 });
    const daily1 = JSON.parse(cloud.get("uptime/daily/m1.json")!);
    expect(daily1.days).toHaveLength(21);
    expect(daily1.lastRunId).toBe("r-day1");
    expect(daily1.days.at(-1)).toMatchObject({ day: "2026-12-27", checks: 1, down: 0, slow: 0, latencySum: 150, latencyCount: 1 });
    expect(daily1.days.some((d: { day: string }) => d.day === "2026-12-25")).toBe(false); // UNKNOWN skipped

    // Same runId is deduplicated
    await runCheckMonitor(cloud, [200], { runId: "r-day1", nowMs: baseMs, durationMs: 999 });
    const daily2 = JSON.parse(cloud.get("uptime/daily/m1.json")!);
    expect(daily2.days.at(-1).checks).toBe(1);
    expect(daily2.days.at(-1).latencySum).toBe(150);

    // Unreadable daily file is left untouched and does not fail the check
    cloud.set("uptime/daily/m1.json", "{corrupt");
    const res = await runCheckMonitor(cloud, [200], { runId: "r-day2", nowMs: baseMs });
    expect(res.output.status).toBe("UP");
    expect(cloud.get("uptime/daily/m1.json")).toBe("{corrupt");
  }, 30000);
});

describe("weeklyReport schedule", () => {
  it("returns ERROR when the daily folder cannot be listed", async () => {
    const res = await runWeeklyReport(new Map(), { listFails: true, nowMs: Date.UTC(2026, 11, 28, 1, 0, 0) });
    expect(res.output.status).toBe("ERROR");
    expect(res.notifyCalls).toEqual([]);
  });

  it("cleanupHistory prunes old checks of each monitor file", async () => {
    const nowMs = Date.UTC(2026, 11, 28, 1, 0, 0);
    const check = (runId: string, timestamp: number) => ({
      monitorId: "m1", runId, timestamp, status: "UP", httpStatus: 200, durationMs: 5, attempts: 1, errorType: "", errorMessage: "",
    });
    const cloud = new Map([
      ["uptime/checks/m1.json", JSON.stringify([check("old", nowMs - 8 * 86_400_000), check("new", nowMs - 86_400_000)])],
    ]);
    await runWeeklyReport(cloud, { schedule: "cleanupHistory", nowMs });
    expect(JSON.parse(cloud.get("uptime/checks/m1.json")!).map((c: { runId: string }) => c.runId)).toEqual(["new"]);
  });

  it("returns ERROR when settings.json exists but is unreadable, without push or write", async () => {
    const cloud = new Map<string, string>([
      ["uptime/settings.json", "{broken"],
    ]);
    const res = await runWeeklyReport(cloud, { mode: "weekly", nowMs: Date.UTC(2026, 11, 28, 1, 0, 0) });
    expect(res.output.status).toBe("ERROR");
    expect(res.notifyCalls).toEqual([]);
    expect(cloud.has("uptime/reports/weekly.json")).toBe(false);
  }, 30000);

  it("uses all daily files when saved settings have no monitor list yet", async () => {
    const cloud = new Map<string, string>([
      ["uptime/settings.json", JSON.stringify({ saveChecks: true, maxChecks: 500 })],
      ["uptime/daily/m1.json", JSON.stringify({
        monitorId: "m1", monitorName: "Blog", lastRunId: "r",
        days: [{ day: "2026-12-22", checks: 10, down: 0, slow: 0, latencySum: 1000, latencyCount: 10 }],
      })],
    ]);
    const res = await runWeeklyReport(cloud, { mode: "weekly", nowMs: Date.UTC(2026, 11, 28, 1, 0, 0) });
    expect(res.output.status).toBe("OK");
    expect(res.notifyCalls[0].body).toBe("1 trang · Không có sự cố");
  }, 30000);

  it("returns ERROR when incidents are unreadable and ignores one that ended as the week began", async () => {
    const nowMs = Date.UTC(2026, 11, 28, 1, 0, 0);
    const weekStart = Date.UTC(2026, 11, 20, 17, 0, 0);
    const daily = JSON.stringify({
      monitorId: "m1", monitorName: "Blog", lastRunId: "r",
      days: [{ day: "2026-12-22", checks: 10, down: 0, slow: 0, latencySum: 1000, latencyCount: 10 }],
    });
    const broken = new Map<string, string>([["uptime/daily/m1.json", daily], ["uptime/incidents.json", "[{broken"]]);
    const failed = await runWeeklyReport(broken, { mode: "weekly", nowMs });
    expect(failed.output.status).toBe("ERROR");
    expect(failed.notifyCalls).toEqual([]);

    const incident = {
      id: "i1", monitorId: "m1", monitorName: "Blog", startedAt: weekStart - 60000, resolvedAt: weekStart,
      status: "RESOLVED", reason: "TIMEOUT", failureCount: 1,
    };
    const edge = new Map<string, string>([["uptime/daily/m1.json", daily], ["uptime/incidents.json", JSON.stringify([incident])]]);
    const ok = await runWeeklyReport(edge, { mode: "weekly", nowMs });
    expect(ok.notifyCalls[0]?.body).toBe("1 trang · Không có sự cố");
  }, 30000);

  it("returns EMPTY and sends no push when cloud is empty (weekly and trial)", async () => {
    const r1 = await runWeeklyReport(new Map(), { mode: "weekly", nowMs: Date.UTC(2026, 11, 28, 1, 0, 0) });
    expect(r1.output.status).toBe("EMPTY");
    expect(r1.notifyCalls).toEqual([]);

    const r2 = await runWeeklyReport(new Map(), { mode: "trial", nowMs: Date.UTC(2026, 11, 28, 1, 0, 0) });
    expect(r2.output.status).toBe("EMPTY");
    expect(r2.notifyCalls).toEqual([]);
  }, 30000);

  it("computes previous Mon-Sun period, clips incidents, flags slower monitor, and writes weekly vs trial files", async () => {
    // 2026-12-28 08:00 VN = Monday -> previous Mon-Sun is 2026-12-21..2026-12-27
    const mondayMs = Date.UTC(2026, 11, 28, 1, 0, 0);
    const monStartMs = Date.UTC(2026, 11, 20, 17, 0, 0); // 2026-12-21 00:00 VN
    const sunEndMs = Date.UTC(2026, 11, 27, 16, 59, 59, 999);
    const cloud = new Map<string, string>([
      ["uptime/settings.json", JSON.stringify({
        saveChecks: true, maxChecks: 500,
        alerts: [
          { monitorId: "m1", notifyDown: true, notifyRecovery: true, alertAfterFailures: 1 },
          { monitorId: "m2", notifyDown: true, notifyRecovery: true, alertAfterFailures: 1 },
        ],
      })],
      ["uptime/daily/m1.json", JSON.stringify({
        monitorId: "m1", monitorName: "Blog", lastRunId: "r1",
        days: [
          { day: "2026-12-15", checks: 25, down: 0, slow: 0, latencySum: 25 * 200, latencyCount: 25 },
          { day: "2026-12-22", checks: 25, down: 1, slow: 0, latencySum: 24 * 350, latencyCount: 24 },
        ],
      })],
      ["uptime/daily/ignored.json", JSON.stringify({
        monitorId: "ignored", monitorName: "Deleted", lastRunId: "r0",
        days: [{ day: "2026-12-22", checks: 10, down: 10, slow: 0, latencySum: 0, latencyCount: 0 }],
      })],
      ["uptime/incidents.json", JSON.stringify([
        {
          id: "inc-1", monitorId: "m1", monitorName: "Blog",
          startedAt: monStartMs - 10 * 60_000, resolvedAt: monStartMs + 5 * 60_000,
          failureCount: 2, reason: "TIMEOUT", status: "RESOLVED",
        },
        {
          id: "inc-2", monitorId: "m2", monitorName: "Empty",
          startedAt: sunEndMs - 3 * 60_000, resolvedAt: 0,
          failureCount: 1, reason: "TEXT_MISSING", status: "OPEN",
        },
      ])],
    ]);

    const weekly = await runWeeklyReport(cloud, { mode: "weekly", nowMs: mondayMs, runId: "run-w1" });
    expect(weekly.output).toMatchObject({ status: "OK", notified: true, periodStart: "2026-12-21", periodEnd: "2026-12-27" });
    const report = JSON.parse(cloud.get("uptime/reports/weekly.json")!);
    expect(report.trial).toBe(false);
    expect(report.monitors).toHaveLength(2);
    expect(report.monitors[0]).toMatchObject({
      monitorId: "m1", checks: 25, uptime: 96, outages: 1, downtimeMinutes: 5,
      avgLatencyMs: 350, prevAvgLatencyMs: 200, slower: true, slowerPercent: 75,
    });
    expect(report.monitors[1]).toMatchObject({
      monitorId: "m2", checks: 0, uptime: null, outages: 1, downtimeMinutes: 3,
    });
    expect(weekly.notifyCalls[0].key).toBe("uptime-weekly-2026-12-21");
    expect(weekly.notifyCalls[0].body).toContain("Blog chậm đi 75%");
    expect(weekly.notifyCalls[0].body).toContain("1 trang chưa có dữ liệu");

    const trial = await runWeeklyReport(cloud, { mode: "trial", nowMs: mondayMs, runId: "run-t1" });
    expect(trial.output.status).toBe("OK");
    expect(cloud.has("uptime/reports/trial.json")).toBe(true);
    expect(JSON.parse(cloud.get("uptime/reports/trial.json")!).trial).toBe(true);
    expect(trial.notifyCalls[0].key).toBe("uptime-trial-run-t1");
  }, 30000);
});
