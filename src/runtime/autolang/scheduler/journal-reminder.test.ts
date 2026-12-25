import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACompiler } from "autolang-compiler";
import { buildProjectSchedules } from "@/runtime/autolang/scheduler";
import { generateServerSdkForSchedule } from "./codegen";
import { OS_TASK_SERVER_SDK_SOURCE, createServerTaskNativeMethods } from "./sdk/server/os-task";
import { OS_CLOUD_SDK_SOURCE, createCloudNativeBindings } from "./sdk/shared/os-cloud";
import { OS_NOTIFY_SDK_SOURCE } from "./sdk/shared/os-notify";
import type { HostAPI } from "@/runtime/contracts/host-api";

function loadJournalFiles(): Record<string, string> {
  const root = resolve(process.cwd(), "public/apps/journal");
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (name.endsWith(".atl") || name.endsWith(".json")) {
        if (name.endsWith(".webos-project.json")) continue;
        files[relative(root, full).replace(/\\/g, "/")] = readFileSync(full, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

interface RunOptions {
  nowIso: string;
  input: Record<string, unknown>;
  cloud?: Record<string, string>;
  readErrorPaths?: string[];
}

interface RunResult {
  runtimeError: string | null;
  failedMessage: string | null;
  output: Record<string, unknown> | null;
  notifications: Array<{ title: string; body: string; key: string }>;
  cloudWrites: string[];
}

async function runRemindJournal(options: RunOptions): Promise<RunResult> {
  const files = loadJournalFiles();
  const build = await buildProjectSchedules(files);
  expect(build.ok, JSON.stringify(build.diagnostics, null, 2)).toBe(true);
  const entry = build.discovery.schedules.find((s) => s.name === "remindJournal");
  expect(entry).toBeDefined();

  const cloud = new Map<string, string>(Object.entries(options.cloud ?? {}));
  const readErrors = new Set(options.readErrorPaths ?? []);
  const cloudWrites: string[] = [];
  const notifications: Array<{ title: string; body: string; key: string }> = [];
  let failedMessage: string | null = null;
  let rawOutputJson = "";
  let runtimeError: string | null = null;
  const nowMs = Date.parse(options.nowIso);

  const compiler = await ACompiler.create({
    limits: { maxOpcodeCount: 2_000_000, maxMemoryBytes: 16 * 1024 * 1024, enableGC: true },
    libraries: { file: { enabled: false }, http: { enabled: false } },
  });
  const compileErrors: string[] = [];
  compiler.setOnError((err: string) => compileErrors.push(err));
  compiler.setOnWarning(null);

  const serverSdk = generateServerSdkForSchedule(entry!);
  const taskNatives = createServerTaskNativeMethods({
    getId: () => "task-1",
    getName: () => "daily",
    getRunId: () => "run-1",
    log: () => undefined,
    setMessage: () => undefined,
    setProgress: () => undefined,
    isCancelled: () => false,
    fail: (msg) => {
      failedMessage = msg;
    },
    getCheckpoint: () => "",
    setCheckpoint: () => undefined,
    getInputJson: () => JSON.stringify(options.input),
    setOutputJson: (json) => {
      rawOutputJson = json;
    },
  });
  // Override clock to deterministic UTC instant
  taskNatives.__task_now_ms = () => nowMs;
  taskNatives.__task_now_iso = () => new Date(nowMs).toISOString();

  const cloudBridge: HostAPI["cloud"] = {
    readShared: (_appId, p) => {
      throw new Error(`FILE_NOT_FOUND: ${p}`);
    },
    existsShared: () => false,
    listShared: () => "[]",
    writeText: (p) => {
      cloudWrites.push(`writeText:${p}`);
      throw new Error("Schedule must not write to OsCloud");
    },
    readText: (p) => {
      if (readErrors.has(p)) {
        throw new Error(`STORAGE_UNAVAILABLE: ${p}`);
      }
      const val = cloud.get(p);
      if (val === undefined) throw new Error(`FILE_NOT_FOUND: ${p}`);
      return val;
    },
    writeBase64: (p) => {
      cloudWrites.push(`writeBase64:${p}`);
      throw new Error("Schedule must not write to OsCloud");
    },
    readBase64: () => "",
    exists: (p) => {
      if (readErrors.has(p)) {
        throw new Error(`STORAGE_UNAVAILABLE: ${p}`);
      }
      return cloud.has(p);
    },
    delete: (p) => {
      cloudWrites.push(`delete:${p}`);
      throw new Error("Schedule must not delete from OsCloud");
    },
    list: () => "[]",
    size: (p) => cloud.get(p)?.length ?? 0,
    copy: () => {
      cloudWrites.push("copy");
      throw new Error("Schedule must not copy in OsCloud");
    },
    move: () => {
      cloudWrites.push("move");
      throw new Error("Schedule must not move in OsCloud");
    },
    getUsage: () => 0,
    getQuota: () => 100 * 1024 * 1024,
    set: () => {
      cloudWrites.push("set");
      throw new Error("Schedule must not write KV in OsCloud");
    },
    get: (_k, def) => def,
    setInt: () => {
      cloudWrites.push("setInt");
      throw new Error("Schedule must not write KV in OsCloud");
    },
    getInt: (_k, def) => def,
    setDouble: () => {
      cloudWrites.push("setDouble");
      throw new Error("Schedule must not write KV in OsCloud");
    },
    getDouble: (_k, def) => def,
    setBool: () => {
      cloudWrites.push("setBool");
      throw new Error("Schedule must not write KV in OsCloud");
    },
    getBool: (_k, def) => def,
    has: () => false,
    remove: () => {
      cloudWrites.push("remove");
      throw new Error("Schedule must not write KV in OsCloud");
    },
    keys: () => "[]",
  };

  compiler.registerBuiltInLibrary("os_task_sdk", OS_TASK_SERVER_SDK_SOURCE, { autoImport: true }, taskNatives);
  compiler.registerBuiltInLibrary(`__scheduler_server_${entry!.name}`, serverSdk.source, { autoImport: true });
  compiler.registerBuiltInLibrary("os_cloud_sdk", OS_CLOUD_SDK_SOURCE, { autoImport: true }, createCloudNativeBindings(cloudBridge));
  compiler.registerBuiltInLibrary("os/notify", OS_NOTIFY_SDK_SOURCE, { autoImport: false }, {
    __notify_send: (title, body, key) => {
      notifications.push({ title: String(title ?? ""), body: String(body ?? ""), key: String(key ?? "") });
      return true;
    },
  });
  compiler.registerBuiltInLibrary("shared/models", files["shared/models.atl"], { autoImport: false });

  try {
    const compiled = await compiler.compile(entry!.sourcePath, entry!.source);
    expect(compiled && !compiler.hasCompilerError(), compileErrors.join("\n")).toBe(true);
    try {
      const ok = await compiler.run();
      if (!ok || compiler.hasException()) {
        runtimeError = compiler.getException()?.message ?? "Lỗi thực thi Schedule.";
      }
    } catch (err) {
      runtimeError = err instanceof Error ? err.message : String(err);
    }
  } finally {
    compiler.dispose();
  }

  return {
    runtimeError,
    failedMessage,
    output: rawOutputJson ? JSON.parse(rawOutputJson) : null,
    notifications,
    cloudWrites,
  };
}

function entryJson(status: string, text: string, minWords = 80, date = "2026-12-24") {
  return JSON.stringify({
    date,
    topic: "",
    text,
    words: text.trim() ? text.trim().split(/\s+/).length : 0,
    minWords,
    status,
    revision: 1,
    updatedAt: `${date} 10:00`,
    completedAt: status === "done" ? `${date} 10:00` : null,
    review: null,
    reviewStale: false,
  });
}

describe("Journal remindJournal schedule", () => {
  it("builds remindJournal with permissions [cloud.read, notify]", async () => {
    const files = loadJournalFiles();
    const build = await buildProjectSchedules(files);
    expect(build.diagnostics, JSON.stringify(build.diagnostics, null, 2)).toEqual([]);
    expect(build.ok).toBe(true);
    const remind = build.discovery.schedules.find((s) => s.name === "remindJournal");
    const manifest = remind!.manifest!;
    expect(manifest.permissions).toEqual(["cloud.read", "notify"]);
    expect(manifest.execution).toMatchObject({
      maxTasks: 1,
      maxConcurrent: 1,
      timeoutSeconds: 30,
      onDuplicate: "returnExisting",
      onBusy: "queue",
      retry: 2,
    });
    expect(manifest.test?.input).toEqual({ time: "00:00" });
  }, 30000);

  it("notifies when today's entry is missing", async () => {
    // 2026-12-24 13:05 UTC = 2026-12-24 20:05 VN
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "20:00" },
    });
    expect(res.runtimeError).toBeNull();
    expect(res.failedMessage).toBeNull();
    expect(res.cloudWrites).toEqual([]);
    expect(res.output).toEqual({ date: "2026-12-24", status: "missing", notified: true });
    expect(res.notifications).toEqual([
      {
        title: "Hôm nay bạn chưa viết nhật ký",
        body: "Viết trước 0:00 nhé, qua ngày mới bài sẽ khóa.",
        key: "journal-2026-12-24",
      },
    ]);
  }, 30000);

  it("treats empty draft text like missing", async () => {
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "20:00" },
      cloud: { "entries/2026/2026-12-24.json": entryJson("draft", "   \n\t  ") },
    });
    expect(res.runtimeError).toBeNull();
    expect(res.output).toEqual({ date: "2026-12-24", status: "missing", notified: true });
    expect(res.notifications[0]?.title).toBe("Hôm nay bạn chưa viết nhật ký");
    expect(res.notifications[0]?.key).toBe("journal-2026-12-24");
  }, 30000);

  it("does not notify when entry is done", async () => {
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "20:00" },
      cloud: { "entries/2026/2026-12-24.json": entryJson("done", "one two three", 3) },
    });
    expect(res.runtimeError).toBeNull();
    expect(res.output).toEqual({ date: "2026-12-24", status: "done", notified: false });
    expect(res.notifications).toEqual([]);
    expect(res.cloudWrites).toEqual([]);
  }, 30000);

  it("notifies remaining words when draft is short", async () => {
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "20:00" },
      cloud: { "entries/2026/2026-12-24.json": entryJson("draft", "one two three four five", 20) },
    });
    expect(res.runtimeError).toBeNull();
    expect(res.output).toEqual({ date: "2026-12-24", status: "draft", notified: true });
    expect(res.notifications).toEqual([
      {
        title: "Nhật ký hôm nay chưa xong",
        body: "Còn thiếu 15 từ. Viết nốt trước 0:00 nhé.",
        key: "journal-2026-12-24",
      },
    ]);
  }, 30000);

  it("reminds to click Hoàn thành when draft already has enough words", async () => {
    const text = Array.from({ length: 22 }, (_, i) => `w${i}`).join(" ");
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "20:00" },
      cloud: { "entries/2026/2026-12-24.json": entryJson("draft", text, 20) },
    });
    expect(res.runtimeError).toBeNull();
    expect(res.output).toEqual({ date: "2026-12-24", status: "draft", notified: true });
    expect(res.notifications).toEqual([
      {
        title: "Nhật ký hôm nay chưa xong",
        body: "Bài đã đủ số từ, mở Nhật ký và bấm Hoàn thành trước 0:00 nhé.",
        key: "journal-2026-12-24",
      },
    ]);
  }, 30000);

  it("returns status late and skips notification after midnight rollover", async () => {
    // 2026-12-24 17:05 UTC = 2026-12-25 00:05 VN (< 20:00)
    const res = await runRemindJournal({
      nowIso: "2026-12-24T17:05:00.000Z",
      input: { time: "20:00" },
    });
    expect(res.runtimeError).toBeNull();
    expect(res.output).toEqual({ date: "2026-12-25", status: "late", notified: false });
    expect(res.notifications).toEqual([]);
  }, 30000);

  it("fails on invalid time input", async () => {
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "25:99" },
    });
    expect(res.failedMessage).toContain("Giờ nhắc không hợp lệ");
    expect(res.notifications).toEqual([]);
  }, 30000);

  it("throws on cloud read error instead of treating entry as missing", async () => {
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "20:00" },
      cloud: { "entries/2026/2026-12-24.json": entryJson("draft", "abc", 20) },
      readErrorPaths: ["entries/2026/2026-12-24.json"],
    });
    expect(res.runtimeError).toBeTruthy();
    expect(res.notifications).toEqual([]);
    expect(res.output).toBeNull();
  }, 30000);

  it("throws on corrupted entry JSON instead of treating entry as missing", async () => {
    const res = await runRemindJournal({
      nowIso: "2026-12-24T13:05:00.000Z",
      input: { time: "20:00" },
      cloud: { "entries/2026/2026-12-24.json": "{not valid json" },
    });
    expect(res.runtimeError).toBeTruthy();
    expect(res.notifications).toEqual([]);
    expect(res.output).toBeNull();
  }, 30000);
});
