import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACompiler } from "autolang-compiler";
import { buildProjectSchedules } from "@/runtime/autolang/scheduler";
import { generateServerSdkForSchedule } from "./codegen";
import { OS_TASK_SERVER_SDK_SOURCE, createServerTaskNativeMethods } from "./sdk/server/os-task";
import { OS_HTTP_SERVER_SDK_SOURCE } from "./sdk/server/os-http";
import { OS_CLOUD_SDK_SOURCE, createCloudNativeBindings } from "./sdk/shared/os-cloud";
import { OS_AI_SDK_SOURCE, createAiNativeBindings } from "./sdk/shared/os-ai";
import { OS_NOTIFY_SDK_SOURCE } from "./sdk/shared/os-notify";
import type { HostAPI } from "@/runtime/contracts/host-api";

function loadJournalScheduleFiles(): Record<string, string> {
  const root = resolve(process.cwd(), "public/apps/journal");
  const files: Record<string, string> = {};
  for (const subdir of ["shared", "schedule"]) {
    const dir = resolve(root, subdir);
    for (const name of readdirSync(dir)) {
      const full = resolve(dir, name);
      if (statSync(full).isDirectory()) continue;
      if (name.endsWith(".atl") || name.endsWith(".json")) {
        files[relative(root, full).replace(/\\/g, "/")] = readFileSync(full, "utf8");
      }
    }
  }
  return files;
}

interface AiCall {
  prompt: string;
  system: string;
  maxTokens: number;
}

interface HttpCall {
  url: string;
  timeoutSeconds: number;
  followRedirects: boolean;
  maxBytes: number;
}

interface RunOptions {
  script: "weeklyLesson" | "weeklyRemind";
  taskName?: string;
  nowIso: string;
  input: Record<string, unknown>;
  cloud?: Record<string, string>;
  httpGetText?: (url: string, timeoutSeconds: number, followRedirects: boolean, maxBytes: number) => string;
  aiAskJson?: (prompt: string, system: string, maxTokens: number) => string;
}

interface RunResult {
  runtimeError: string | null;
  failedMessage: string | null;
  output: Record<string, unknown> | null;
  notifications: Array<{ title: string; body: string; key: string }>;
  logs: string[];
  cloud: Map<string, string>;
  cloudWrites: string[];
  httpCalls: HttpCall[];
  aiCalls: AiCall[];
}

function httpOk(body: string, statusCode = 200) {
  return JSON.stringify({
    ok: true,
    statusCode,
    errorType: "",
    error: "",
    body,
    truncated: false,
  });
}

function httpFail(errorType = "NETWORK", error = "Connection failed") {
  return JSON.stringify({
    ok: false,
    statusCode: 0,
    errorType,
    error,
    body: "",
    truncated: false,
  });
}

function wikiJson(pages: Array<{ title: string; extract: string; fullurl: string }>) {
  return JSON.stringify({ query: { pages } });
}

function validAiLesson(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    pick: "C1",
    title: "How City Parks Cool Summer Streets",
    summary:
      "Urban trees and green parks help lower temperatures in crowded neighborhoods during hot summer months. Shade blocks direct sunlight from warming roads and buildings, while leaves release water vapor into the air.",
    summaryVi:
      "Cây xanh và công viên trong đô thị giúp giảm nhiệt độ cho các khu phố đông đúc vào mùa hè. Bóng râm và hơi nước từ lá làm không khí mát hơn.",
    vocabulary: [
      { word: "crowded", meaning: "đông đúc", example: "The train is crowded at eight." },
      { word: "shade", meaning: "bóng râm", example: "We sat in the shade of a tree." },
      { word: "vapor", meaning: "hơi nước", example: "Warm air can hold more water vapor." },
      { word: "neighborhood", meaning: "khu phố", example: "Our neighborhood has a quiet park." },
      { word: "release", meaning: "thải ra, giải phóng", example: "Plants release oxygen during the day." },
      { word: "surface", meaning: "bề mặt", example: "Dark surfaces absorb heat quickly." },
      { word: "lower", meaning: "làm giảm", example: "Trees lower street noise too." },
      { word: "comfort", meaning: "sự thoải mái", example: "Parks add comfort to city life." },
    ],
    structures: [
      {
        pattern: "help + verb",
        meaning: "giúp làm việc gì đó",
        example: "Short walks help clear your mind.",
      },
      {
        pattern: "while + clause",
        meaning: "trong khi đó",
        example: "I read while waiting for the bus.",
      },
      {
        pattern: "during + noun",
        meaning: "trong suốt khoảng thời gian",
        example: "Stay hydrated during hot days.",
      },
    ],
    prompt: "Describe a green space near you and explain how it helps people feel better. Write at least 150 words.",
    promptVi: "Hãy miêu tả một không gian xanh gần nơi bạn sống và giải thích nó giúp mọi người cảm thấy dễ chịu hơn ra sao. Viết ít nhất 150 từ.",
    nextKeywords: ["solar power", "public transit", "bird migration"],
    ...overrides,
  };
}

function savedLessonJson(week: string, overrides: Partial<Record<string, unknown>> = {}) {
  return JSON.stringify({
    version: 1,
    week,
    generatedAt: `${week}T00:00:00.000Z`,
    title: "Saved Lesson",
    summary: "Saved English reading summary for testing.",
    summaryVi: "Tóm tắt tiếng Việt đã lưu.",
    sourceName: "Wikipedia (Simple English)",
    sourceTitle: "Saved Source",
    sourceUrl: "https://simple.wikipedia.org/wiki/Saved_Source",
    vocabulary: [
      { id: "w1", word: "saved", meaning: "đã lưu", example: "The file is saved." },
      { id: "w2", word: "topic", meaning: "chủ đề", example: "Pick a clear topic." },
      { id: "w3", word: "habit", meaning: "thói quen", example: "Read as a daily habit." },
    ],
    structures: [
      { id: "s1", pattern: "pick + noun", meaning: "chọn", example: "Pick a short book." },
    ],
    prompt: "Write about your favorite topic. Write at least 150 words.",
    promptVi: "Viết về chủ đề bạn thích. Viết ít nhất 150 từ.",
    minWords: 150,
    nextKeywords: ["coffee history", "ocean life"],
    ...overrides,
  });
}

function savedWritingJson(week: string, overrides: Partial<Record<string, unknown>> = {}) {
  return JSON.stringify({
    version: 1,
    week,
    text: "",
    words: 0,
    minWords: 150,
    status: "draft",
    revision: 1,
    updatedAt: `${week}T01:00:00.000Z`,
    completedAt: null,
    review: null,
    lessonUse: [],
    reviewStale: false,
    ...overrides,
  });
}

async function runSchedule(options: RunOptions): Promise<RunResult> {
  const files = loadJournalScheduleFiles();
  const build = await buildProjectSchedules(files);
  expect(build.ok, JSON.stringify(build.diagnostics, null, 2)).toBe(true);
  const entry = build.discovery.schedules.find((s) => s.name === options.script);
  expect(entry).toBeDefined();

  const cloud = new Map<string, string>(Object.entries(options.cloud ?? {}));
  const kv = new Map<string, string>();
  const cloudWrites: string[] = [];
  const notifications: Array<{ title: string; body: string; key: string }> = [];
  const logs: string[] = [];
  const httpCalls: HttpCall[] = [];
  const aiCalls: AiCall[] = [];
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
    getName: () => options.taskName ?? "weekly",
    getRunId: () => "run-1",
    log: (msg) => {
      logs.push(String(msg ?? ""));
    },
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
  taskNatives.__task_now_ms = () => nowMs;
  taskNatives.__task_now_iso = () => new Date(nowMs).toISOString();

  const cloudBridge: HostAPI["cloud"] = {
    readShared: (_appId, p) => {
      throw new Error(`FILE_NOT_FOUND: ${p}`);
    },
    existsShared: () => false,
    listShared: () => "[]",
    writeText: (p, content) => {
      cloudWrites.push(p);
      cloud.set(p, content);
      return true;
    },
    readText: (p) => {
      const val = cloud.get(p);
      if (val === undefined) throw new Error(`FILE_NOT_FOUND: ${p}`);
      return val;
    },
    writeBase64: (p, content) => {
      cloudWrites.push(p);
      cloud.set(p, content);
      return true;
    },
    readBase64: (p) => cloud.get(p) ?? "",
    exists: (p) => cloud.has(p),
    delete: (p) => cloud.delete(p),
    list: () => "[]",
    size: (p) => cloud.get(p)?.length ?? 0,
    copy: (src, dst) => {
      const val = cloud.get(src);
      if (val === undefined) return false;
      cloud.set(dst, val);
      return true;
    },
    move: (src, dst) => {
      const val = cloud.get(src);
      if (val === undefined) return false;
      cloud.delete(src);
      cloud.set(dst, val);
      return true;
    },
    getUsage: () => 0,
    getQuota: () => 200 * 1024 * 1024,
    set: (k, v) => {
      kv.set(k, v);
      return true;
    },
    get: (k, def) => kv.get(k) ?? def,
    setInt: (k, v) => {
      kv.set(k, String(v));
      return true;
    },
    getInt: (k, def) => (kv.has(k) ? Number(kv.get(k)) : def),
    setDouble: (k, v) => {
      kv.set(k, String(v));
      return true;
    },
    getDouble: (k, def) => (kv.has(k) ? Number(kv.get(k)) : def),
    setBool: (k, v) => {
      kv.set(k, v ? "true" : "false");
      return true;
    },
    getBool: (k, def) => (kv.has(k) ? kv.get(k) === "true" : def),
    has: (k) => kv.has(k),
    remove: (k) => kv.delete(k),
    keys: () => JSON.stringify(Array.from(kv.keys())),
  };

  const aiBridge: HostAPI["ai"] = {
    ask: () => {
      throw new Error("Unexpected OsAi.ask call");
    },
    askJson: (prompt, system, maxTokens) => {
      aiCalls.push({ prompt, system, maxTokens });
      if (!options.aiAskJson) {
        throw new Error("AI_NOT_CONFIGURED: Máy chủ chưa cấu hình AI.");
      }
      return options.aiAskJson(prompt, system, maxTokens);
    },
    remaining: () => 50,
  };

  compiler.registerBuiltInLibrary("os_task_sdk", OS_TASK_SERVER_SDK_SOURCE, { autoImport: true }, taskNatives);
  compiler.registerBuiltInLibrary(`__scheduler_server_${entry!.name}`, serverSdk.source, { autoImport: true });
  compiler.registerBuiltInLibrary("os_cloud_sdk", OS_CLOUD_SDK_SOURCE, { autoImport: true }, createCloudNativeBindings(cloudBridge));
  compiler.registerBuiltInLibrary("os_http_sdk", OS_HTTP_SERVER_SDK_SOURCE, { autoImport: true }, {
    __http_request: () => httpFail("UNSUPPORTED", "Unexpected __http_request call"),
    __http_get_text: (url, timeoutSeconds, followRedirects, maxBytes) => {
      httpCalls.push({
        url: String(url ?? ""),
        timeoutSeconds: Number(timeoutSeconds ?? 0),
        followRedirects: Boolean(followRedirects),
        maxBytes: Number(maxBytes ?? 0),
      });
      if (!options.httpGetText) return httpFail("NETWORK", "No mock");
      return options.httpGetText(
        String(url ?? ""),
        Number(timeoutSeconds ?? 0),
        Boolean(followRedirects),
        Number(maxBytes ?? 0),
      );
    },
  });
  compiler.registerBuiltInLibrary("os/ai", OS_AI_SDK_SOURCE, { autoImport: false }, createAiNativeBindings(aiBridge));
  compiler.registerBuiltInLibrary("os/notify", OS_NOTIFY_SDK_SOURCE, { autoImport: false }, {
    __notify_send: (title, body, key) => {
      notifications.push({ title: String(title ?? ""), body: String(body ?? ""), key: String(key ?? "") });
      return true;
    },
  });
  compiler.registerBuiltInLibrary("shared/models", files["shared/models.atl"], { autoImport: false });
  compiler.registerBuiltInLibrary("shared/weekly", files["shared/weekly.atl"], { autoImport: false });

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
    logs,
    cloud,
    cloudWrites,
    httpCalls,
    aiCalls,
  };
}

describe("Journal weekly schedules", () => {
  it("builds weeklyLesson and weeklyRemind with valid manifests", async () => {
    const files = loadJournalScheduleFiles();
    const build = await buildProjectSchedules(files);
    expect(build.diagnostics, JSON.stringify(build.diagnostics, null, 2)).toEqual([]);
    expect(build.ok).toBe(true);

    const names = build.discovery.schedules.map((s) => s.name).sort();
    expect(names).toEqual(["practiceDaily", "remindJournal", "weeklyLesson", "weeklyRemind"]);

    const lesson = build.discovery.schedules.find((s) => s.name === "weeklyLesson")!.manifest!;
    expect(lesson.permissions).toEqual(["network", "ai", "ai.public", "notify", "cloud.read", "cloud.write"]);
    expect(lesson.execution).toMatchObject({
      maxTasks: 2,
      maxConcurrent: 1,
      timeoutSeconds: 420,
      onDuplicate: "returnExisting",
      onBusy: "queue",
      retry: 2,
    });
    expect(lesson.test?.input).toEqual({ time: "07:00" });
    expect((lesson.test?.ai as Record<string, unknown>)?.pick).toBe("C1");

    const remind = build.discovery.schedules.find((s) => s.name === "weeklyRemind")!.manifest!;
    expect(remind.permissions).toEqual(["cloud.read", "notify"]);
    expect(remind.execution).toMatchObject({
      maxTasks: 1,
      maxConcurrent: 1,
      timeoutSeconds: 30,
      onDuplicate: "returnExisting",
      onBusy: "queue",
      retry: 2,
    });
    expect(remind.test?.input).toEqual({ time: "00:00" });
  }, 30000);

  it("creates lesson using the real candidate URL even if AI invents a fake URL", async () => {
    // 2026-12-21 is Monday 07:00 VN (00:00 UTC)
    const realUrl = "https://simple.wikipedia.org/wiki/Urban_park";
    const res = await runSchedule({
      script: "weeklyLesson",
      taskName: "weekly",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: (url) => {
        if (url.includes("simple.wikipedia.org")) {
          return httpOk(
            wikiJson([
              {
                title: "Urban park",
                extract:
                  "An urban park is a park in cities and other incorporated places to offer recreation and green space to residents and visitors.",
                fullurl: realUrl,
              },
            ]),
          );
        }
        return httpFail("TIMEOUT", "NPR down");
      },
      aiAskJson: () =>
        JSON.stringify(
          validAiLesson({
            pick: " c1 ",
            sourceUrl: "https://evil.example/fake",
          }),
        ),
    });

    expect(res.runtimeError).toBeNull();
    expect(res.failedMessage).toBeNull();
    expect(res.aiCalls).toHaveLength(1);
    expect(res.aiCalls[0].system.length + res.aiCalls[0].prompt.length).toBeLessThan(20000);
    expect(res.output).toEqual({
      week: "2026-12-21",
      status: "created",
      source: "Wikipedia (Simple English)",
      notified: true,
    });

    const saved = JSON.parse(res.cloud.get("lessons/2026-12-21.json")!);
    expect(saved.sourceName).toBe("Wikipedia (Simple English)");
    expect(saved.sourceTitle).toBe("Urban park");
    expect(saved.sourceUrl).toBe(realUrl);
    expect(saved.vocabulary).toHaveLength(8);
    expect(saved.vocabulary[0].id).toBe("w1");
    expect(saved.structures).toHaveLength(3);
    expect(saved.structures[0].id).toBe("s1");
    expect(res.notifications[0].key).toBe("journal-lesson-2026-12-21");
    expect(res.notifications[0].body).not.toContain("chưa tìm được bài trên mạng");
  }, 30000);

  it("clears source fields when AI pick does not match any candidate", async () => {
    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: (url) => {
        if (url.includes("simple.wikipedia.org")) {
          return httpOk(
            wikiJson([
              {
                title: "Solar energy",
                extract:
                  "Solar energy is radiant light and heat from the Sun that is harnessed using a range of technologies such as solar power.",
                fullurl: "https://simple.wikipedia.org/wiki/Solar_energy",
              },
            ]),
          );
        }
        return httpFail();
      },
      aiAskJson: () => JSON.stringify(validAiLesson({ pick: "C99" })),
    });

    expect(res.runtimeError).toBeNull();
    const saved = JSON.parse(res.cloud.get("lessons/2026-12-21.json")!);
    expect(saved.sourceName).toBe("");
    expect(saved.sourceTitle).toBe("");
    expect(saved.sourceUrl).toBe("");
    expect(res.notifications[0].body).toContain("Tuần này chưa tìm được bài trên mạng, chủ đề do AI chọn.");
  }, 30000);

  it("retries fetching once when all sources fail, then lets AI pick a topic", async () => {
    const res = await runSchedule({
      script: "weeklyLesson",
      taskName: "weekly",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: () => httpFail("NETWORK", "Temporary error"),
      aiAskJson: () => JSON.stringify(validAiLesson({ pick: "" })),
    });

    expect(res.runtimeError).toBeNull();
    // 2 Wikipedia keywords + 1 NPR = 3 calls per attempt, 2 attempts = 6 calls
    expect(res.httpCalls).toHaveLength(6);
    expect(res.aiCalls).toHaveLength(1);
    expect(res.aiCalls[0].system).toContain("No external reading candidates");
    expect(res.output).toEqual({ week: "2026-12-21", status: "created", source: "", notified: true });
    expect(res.notifications[0].body).toContain("Tuần này chưa tìm được bài trên mạng, chủ đề do AI chọn.");
  }, 30000);

  it("reads pages with non-ASCII text and repeated spaces from both sources", async () => {
    const filler = "Phở – a “noodle soup” – is eaten  in   Hà Nội\n\nand many   other cities, often for breakfast. ";
    const item = (n: number) =>
      `<item><title><![CDATA[Café  culture – part ${n}]]></title><description>Why cafés  matter &amp; how “slow” mornings <b>help</b> people – a story with enough detail to write about.</description><link>https://www.npr.org/story-${n}?ft=1&amp;f=2</link></item>`;
    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: (url) =>
        url.includes("simple.wikipedia.org")
          ? httpOk(wikiJson([{ title: "Phở", extract: filler.repeat(20), fullurl: "https://simple.wikipedia.org/wiki/Ph%E1%BB%9F" }]))
          : httpOk(`<rss><channel><title>NPR – “Science”</title>${item(1)}${item(2)}</channel></rss>`),
      aiAskJson: () => JSON.stringify(validAiLesson({ pick: "C3" })),
    });

    expect(res.runtimeError).toBeNull();
    const prompt = res.aiCalls[0].prompt;
    expect(prompt).toContain("[C1] (Wikipedia (Simple English)) Phở\nPhở – a “noodle soup” – is eaten in Hà Nội and many other cities");
    expect(prompt).toContain(
      "[C2] (NPR) Café culture – part 1\nWhy cafés matter & how “slow” mornings help people – a story with enough detail to write about.",
    );
    const saved = JSON.parse(res.cloud.get("lessons/2026-12-21.json")!);
    expect(saved.sourceTitle).toBe("Café culture – part 2");
    expect(saved.sourceUrl).toBe("https://www.npr.org/story-2");
  }, 30000);

  it("does not retry fetching during trial run", async () => {
    const res = await runSchedule({
      script: "weeklyLesson",
      taskName: "trial",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: () => httpFail("NETWORK", "Temporary error"),
      aiAskJson: () => JSON.stringify(validAiLesson({ pick: "" })),
    });

    expect(res.runtimeError).toBeNull();
    expect(res.httpCalls).toHaveLength(3);
  }, 30000);

  it("avoids previously learned URLs and uses nextKeywords from previous week", async () => {
    const oldUrl = "https://simple.wikipedia.org/wiki/Coffee";
    const newUrl = "https://simple.wikipedia.org/wiki/Tea";
    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      cloud: {
        "lessons/2026-12-14.json": savedLessonJson("2026-12-14", {
          title: "Morning Coffee",
          sourceUrl: oldUrl,
          nextKeywords: ["coffee culture!", "ocean reefs"],
        }),
        "lessons/2026-12-07.json": "{broken json",
      },
      httpGetText: (url) => {
        if (url.includes("simple.wikipedia.org")) {
          return httpOk(
            wikiJson([
              {
                title: "Coffee",
                extract:
                  "Coffee is a brewed drink prepared from roasted coffee beans, the seeds of berries from certain flowering plants in the genus Coffea.",
                fullurl: oldUrl,
              },
              {
                title: "Tea",
                extract:
                  "Tea is an aromatic beverage prepared by pouring hot or boiling water over cured or fresh leaves of Camellia sinensis.",
                fullurl: newUrl,
              },
            ]),
          );
        }
        return httpFail();
      },
      aiAskJson: () => JSON.stringify(validAiLesson({ pick: "C1" })),
    });

    expect(res.runtimeError).toBeNull();
    expect(res.httpCalls[0].url).toContain("gsrsearch=coffee%20culture");
    expect(res.httpCalls[1].url).toContain("gsrsearch=ocean%20reefs");
    expect(res.aiCalls[0].prompt).not.toContain(oldUrl);
    expect(res.aiCalls[0].prompt).toContain("Morning Coffee");
    const saved = JSON.parse(res.cloud.get("lessons/2026-12-21.json")!);
    expect(saved.sourceUrl).toBe(newUrl);
  }, 30000);

  it("skips AI and returns exists when lesson for the week already exists", async () => {
    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      cloud: {
        "lessons/2026-12-21.json": savedLessonJson("2026-12-21", { title: "Existing Week" }),
      },
      httpGetText: () => {
        throw new Error("Should not fetch HTTP when lesson exists");
      },
      aiAskJson: () => {
        throw new Error("Should not call AI when lesson exists");
      },
    });

    expect(res.runtimeError).toBeNull();
    expect(res.aiCalls).toHaveLength(0);
    expect(res.cloudWrites).toEqual([]);
    expect(res.output).toEqual({
      week: "2026-12-21",
      status: "exists",
      source: "Wikipedia (Simple English)",
      notified: true,
    });
    expect(res.notifications[0].title).toBe("Bài học tuần này: Existing Week");
  }, 30000);

  it("handles AI_NOT_CONFIGURED gracefully without failing", async () => {
    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: () => httpFail(),
      aiAskJson: () => {
        throw new Error("AI_NOT_CONFIGURED: Chưa cấu hình.");
      },
    });

    expect(res.runtimeError).toBeNull();
    expect(res.failedMessage).toBeNull();
    expect(res.cloudWrites).toEqual([]);
    expect(res.output).toEqual({ week: "2026-12-21", status: "no_ai", source: "", notified: true });
    expect(res.notifications[0]).toEqual({
      title: "Chưa soạn được bài học tuần này",
      body: "Máy chủ chưa cấu hình AI nên chưa có bài đọc mới.",
      key: "journal-lesson-2026-12-21",
    });
  }, 30000);

  it("asks AI again once after an unreadable reply, and only once", async () => {
    const run = (failures: number) => {
      let calls = 0;
      return runSchedule({
        script: "weeklyLesson",
        nowIso: "2026-12-21T00:00:00.000Z",
        input: { time: "07:00" },
        httpGetText: () => httpFail(),
        aiAskJson: () => {
          calls += 1;
          if (calls <= failures) throw new Error("AI_BAD_RESPONSE: Phản hồi JSON từ AI không hợp lệ");
          return JSON.stringify(validAiLesson({}));
        },
      });
    };
    const recovered = await run(1);
    expect(recovered.runtimeError).toBeNull();
    expect(recovered.aiCalls).toHaveLength(2);
    expect(recovered.aiCalls[0].maxTokens).toBe(4000);
    expect(recovered.output).toMatchObject({ status: "created" });

    const broken = await run(2);
    expect(broken.aiCalls).toHaveLength(2);
    expect(broken.cloudWrites).toEqual([]);
    expect(broken.runtimeError).not.toBeNull();
  }, 30000);

  it("fails without writing when AI returns an incomplete lesson", async () => {
    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: () => httpFail(),
      aiAskJson: () =>
        JSON.stringify(
          validAiLesson({
            vocabulary: [{ word: "one", meaning: "một", example: "One." }],
          }),
        ),
    });

    expect(res.failedMessage).toBe("AI trả về bài học chưa đủ phần.");
    expect(res.cloudWrites).toEqual([]);
    expect(res.notifications).toEqual([]);
  }, 30000);

  it("parses NPR RSS with CDATA, HTML tags, entities, and query-stripped link", async () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title><![CDATA[<b>Science &amp; Sleep</b> &#39;Study&#39;]]></title>
    <description><![CDATA[<p>Researchers &quot;found&quot; that regular sleep improves memory &lt;significantly&gt; for adults who rest seven to eight hours each night.</p>]]></description>
    <link>https://www.npr.org/2026/12/20/sleep-study?utm_source=rss&amp;ft=nprml</link>
  </item>
  <item>
    <title>Ignored domain</title>
    <description>This article comes from an untrusted domain and must be ignored even though it is long enough to pass length check.</description>
    <link>https://evil.example/article</link>
  </item>
</channel></rss>`;

    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: (url) => (url.includes("feeds.npr.org") ? httpOk(rss) : httpFail()),
      aiAskJson: () => JSON.stringify(validAiLesson({ pick: "C1" })),
    });

    expect(res.runtimeError).toBeNull();
    const saved = JSON.parse(res.cloud.get("lessons/2026-12-21.json")!);
    expect(saved.sourceName).toBe("NPR");
    expect(saved.sourceTitle).toBe("Science & Sleep 'Study'");
    expect(saved.sourceUrl).toBe("https://www.npr.org/2026/12/20/sleep-study");
    expect(res.aiCalls[0].prompt).toContain(`"found"`);
    expect(res.aiCalls[0].prompt).not.toContain("<p>");
    expect(res.aiCalls[0].prompt).not.toContain("evil.example");
  }, 30000);

  it("handles a 48KB RSS payload within opcode and memory limits", async () => {
    const filler = "<content>" + "lorem ipsum dolor sit amet ".repeat(150) + "</content>";
    const items: string[] = [];
    for (let i = 1; i <= 12; i++) {
      items.push(
        `<item><title>Article ${i} about Science and Nature</title><description>This detailed science report number ${i} explains how ecosystems respond to seasonal temperature changes across coastal regions.</description><link>https://www.npr.org/2026/12/20/article-${i}?ref=rss</link>${filler}</item>`,
      );
    }
    const bigRss = `<?xml version="1.0"?><rss><channel>${items.join("")}</channel></rss>`.slice(0, 49000);
    expect(bigRss.length).toBeGreaterThan(45000);

    const res = await runSchedule({
      script: "weeklyLesson",
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "07:00" },
      httpGetText: (url) => (url.includes("feeds.npr.org") ? httpOk(bigRss) : httpFail()),
      aiAskJson: () => JSON.stringify(validAiLesson({ pick: "C1" })),
    });

    expect(res.runtimeError).toBeNull();
    expect(res.failedMessage).toBeNull();
    expect(res.output?.status).toBe("created");
    const saved = JSON.parse(res.cloud.get("lessons/2026-12-21.json")!);
    expect(saved.sourceUrl).toBe("https://www.npr.org/2026/12/20/article-1");
  }, 30000);

  it("computes VN week key accurately at Sunday 23:59 and Monday 00:00", async () => {
    // Sunday 2026-12-20 23:59 VN = 2026-12-20 16:59 UTC -> week 2026-12-14
    const sunday = await runSchedule({
      script: "weeklyRemind",
      nowIso: "2026-12-20T16:59:00.000Z",
      input: { time: "00:00" },
    });
    expect(sunday.runtimeError).toBeNull();
    expect(sunday.output).toEqual({ week: "2026-12-14", status: "no_lesson", notified: false });

    // Monday 2026-12-21 00:00 VN = 2026-12-20 17:00 UTC -> week 2026-12-21
    const monday = await runSchedule({
      script: "weeklyRemind",
      nowIso: "2026-12-20T17:00:00.000Z",
      input: { time: "00:00" },
    });
    expect(monday.runtimeError).toBeNull();
    expect(monday.output).toEqual({ week: "2026-12-21", status: "no_lesson", notified: false });
  }, 30000);

  it("covers weeklyRemind time checks, no lesson and nothing written", async () => {
    const week = "2026-12-21";
    const nowIso = "2026-12-23T02:00:00.000Z"; // Wednesday 09:00 VN

    const invalid = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "99:00" },
    });
    expect(invalid.failedMessage).toContain("Giờ nhắc không hợp lệ");

    const late = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "10:00" },
      cloud: { [`lessons/${week}.json`]: savedLessonJson(week) },
    });
    expect(late.output).toEqual({ week, status: "late", notified: false });
    expect(late.notifications).toEqual([]);

    const noLesson = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "08:00" },
    });
    expect(noLesson.output).toEqual({ week, status: "no_lesson", notified: false });

    const missing = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "08:00" },
      cloud: { [`lessons/${week}.json`]: savedLessonJson(week) },
    });
    expect(missing.output).toEqual({ week, status: "missing", notified: true });
    expect(missing.notifications[0]).toEqual({
      title: "Bạn chưa viết bài tuần này",
      body: "Còn đến hết Chủ nhật. Sang thứ Hai bài sẽ khóa.",
      key: `journal-weekly-${week}`,
    });
  }, 30000);

  it("covers weeklyRemind draft and done states", async () => {
    const week = "2026-12-21";
    const nowIso = "2026-12-23T02:00:00.000Z"; // Wednesday 09:00 VN

    const emptyText = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "08:00" },
      cloud: {
        [`lessons/${week}.json`]: savedLessonJson(week),
        [`weekly/${week}.json`]: savedWritingJson(week, { text: "   \n  " }),
      },
    });
    expect(emptyText.runtimeError).toBeNull();
    expect(emptyText.output).toEqual({ week, status: "missing", notified: true });

    const draftShort = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "08:00" },
      cloud: {
        [`lessons/${week}.json`]: savedLessonJson(week, { minWords: 100 }),
        [`weekly/${week}.json`]: savedWritingJson(week, { text: "one two 123 --- three" }),
      },
    });
    expect(draftShort.output).toEqual({ week, status: "draft", notified: true });
    expect(draftShort.notifications[0]).toEqual({
      title: "Bài viết tuần này chưa xong",
      body: "Còn thiếu 97 từ. Hạn cuối là hết Chủ nhật.",
      key: `journal-weekly-${week}`,
    });

    const draftEnough = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "08:00" },
      cloud: {
        [`lessons/${week}.json`]: savedLessonJson(week, { minWords: 50 }),
        [`weekly/${week}.json`]: savedWritingJson(week, { text: "word ".repeat(55) }),
      },
    });
    expect(draftEnough.output).toEqual({ week, status: "draft", notified: true });
    expect(draftEnough.notifications[0].body).toBe(
      "Bài đã đủ số từ, mở Nhật ký và bấm Nộp bài trước hết Chủ nhật nhé.",
    );

    const done = await runSchedule({
      script: "weeklyRemind",
      nowIso,
      input: { time: "08:00" },
      cloud: {
        [`lessons/${week}.json`]: savedLessonJson(week),
        [`weekly/${week}.json`]: savedWritingJson(week, { status: "done", text: "finished" }),
      },
    });
    expect(done.output).toEqual({ week, status: "done", notified: false });
    expect(done.notifications).toEqual([]);
  }, 30000);
});
