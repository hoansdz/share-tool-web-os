import { readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ACompiler } from "autolang-compiler";
import { buildProjectSchedules } from "@/runtime/autolang/scheduler";
import { generateServerSdkForSchedule } from "./codegen";
import { OS_TASK_SERVER_SDK_SOURCE, createServerTaskNativeMethods } from "./sdk/server/os-task";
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

interface RunOptions {
  taskName?: string;
  nowIso: string;
  input: Record<string, unknown>;
  cloud?: Record<string, string>;
  cloudList?: (path: string) => string;
  cloudExists?: (path: string, has: boolean) => boolean;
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
  aiCalls: AiCall[];
}

function makeP5Questions(count: number) {
  const tags = ["wordform", "verb", "preposition", "conjunction", "pronoun", "vocab"];
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return {
      tag: tags[i % tags.length],
      text: `The regional team reviewed proposal ${n} ____ Friday morning.`,
      options: [`optionA-${n}`, `optionB-${n}`, `optionC-${n}`, `optionD-${n}`],
      answerText: `optionB-${n}`,
      explain: `Giải thích ngắn gọn cho câu số ${n} trong ngữ cảnh công việc.`,
      evidence: "",
    };
  });
}

function makeP6Response() {
  return {
    passage: {
      docType: "email",
      title: "Office Renovation Notice",
      text: "Dear Staff, Our third floor will undergo maintenance next week (1) ____. Please move fragile desk items to the storage cabinet before Friday evening (2) ____. All meeting rooms on the second floor remain open for scheduled client calls (3) ____. If you need temporary access to a quiet workstation, contact facilities by Thursday noon (4) ____. We appreciate your patience while we improve lighting and ventilation across the workspace.",
    },
    questions: [
      {
        tag: "wordform",
        text: "Choose the best word for blank (1).",
        options: ["schedule", "scheduled", "scheduling", "scheduler"],
        answerText: "scheduled",
        explain: "Cần tính từ bị động bổ nghĩa cho kế hoạch bảo trì.",
        evidence: "",
      },
      {
        tag: "sentence",
        text: "Choose the best sentence for blank (2).",
        options: [
          "The painters will arrive early Monday morning.",
          "Our coffee machine sells fresh sandwiches.",
          "Please cancel all annual holidays immediately.",
          "Last winter was colder than usual.",
        ],
        answerText: "The painters will arrive early Monday morning.",
        explain: "Câu này giải thích lý do cần dọn đồ trước tối thứ Sáu.",
        evidence: "",
      },
      {
        tag: "preposition",
        text: "Choose the best word for blank (3).",
        options: ["during", "between", "among", "against"],
        answerText: "during",
        explain: "Dùng during trước một khoảng thời gian diễn ra sự việc.",
        evidence: "",
      },
      {
        tag: "vocab",
        text: "Choose the best word for blank (4).",
        options: ["promptly", "loudly", "rarely", "slowly"],
        answerText: "promptly",
        explain: "Promptly mang nghĩa nhanh chóng, phù hợp lời nhắc công sở.",
        evidence: "",
      },
    ],
  };
}

function makeP7Response(withInsert = true) {
  const passageText =
    "To: All Marketing Staff. From: Lan Nguyen, Director. [1] Starting next Monday, our department will adopt a weekly planning check-in every Tuesday at 9:30 a.m. in Room 4B. [2] Each campaign lead should prepare a one-page update covering milestones, budget usage, and upcoming deadlines. [3] This adjustment aims to reduce lengthy email threads and give everyone clearer visibility into shared goals. Remote staff members may join through the standard video link posted on the team calendar. [4] Please send any agenda requests by Monday afternoon so the schedule can be finalized before the meeting begins.";
  return {
    passage: {
      docType: "memo",
      title: "New Weekly Planning Check-In",
      text: passageText,
    },
    questions: [
      {
        tag: "main",
        text: "What is the main purpose of this memo?",
        options: [
          "To announce a new weekly meeting",
          "To cancel a marketing campaign",
          "To request new office chairs",
          "To hire a remote designer",
        ],
        answerText: "To announce a new weekly meeting",
        explain: "Thông báo giới thiệu buổi họp kế hoạch hằng tuần mới.",
        evidence: "",
      },
      {
        tag: "detail",
        text: "When will the weekly check-in take place?",
        options: ["Tuesday at 9:30 a.m.", "Monday at 8:00 a.m.", "Friday at 2:00 p.m.", "Thursday at noon"],
        answerText: "Tuesday at 9:30 a.m.",
        explain: "Đoạn văn nêu rõ họp vào 9:30 sáng thứ Ba.",
        evidence: "every Tuesday at 9:30 a.m. in Room 4B",
      },
      {
        tag: "inference",
        text: "Why is the department changing its planning routine?",
        options: [
          "To cut down on long email threads",
          "To close the regional office",
          "To eliminate remote work",
          "To replace the team calendar",
        ],
        answerText: "To cut down on long email threads",
        explain: "Thay đổi nhằm giảm các chuỗi email dài.",
        evidence: "reduce lengthy email threads",
      },
      withInsert
        ? {
            tag: "insert",
            text: "Where does the sentence 'Attendance is expected for all team leads.' best fit?",
            options: ["[1]", "[2]", "[3]", "[4]"],
            answerText: "[2]",
            explain: "Câu này nối mạch sau thông báo họp và trước yêu cầu chuẩn bị.",
            evidence: "",
          }
        : {
            tag: "synonym",
            text: "The word 'adopt' in the first sentence is closest in meaning to:",
            options: ["start using", "give away", "forget about", "turn down"],
            answerText: "start using",
            explain: "Adopt trong ngữ cảnh này có nghĩa là bắt đầu áp dụng.",
            evidence: "adopt a weekly planning check-in",
          },
    ],
  };
}

function verifyFromGen(genPayload: { questions: Array<{ answerText: string }> }, overrides: Record<string, { answerText?: string; ambiguous?: boolean }> = {}) {
  return {
    answers: genPayload.questions.map((q, i) => {
      const id = `q${i + 1}`;
      const ov = overrides[id];
      return {
        id,
        answerText: ov?.answerText ?? q.answerText,
        ambiguous: ov?.ambiguous ?? false,
      };
    }),
  };
}

async function runSchedule(options: RunOptions): Promise<RunResult> {
  const files = loadJournalScheduleFiles();
  const build = await buildProjectSchedules(files);
  expect(build.ok, JSON.stringify(build.diagnostics, null, 2)).toBe(true);
  const entry = build.discovery.schedules.find((s) => s.name === "practiceDaily");
  expect(entry).toBeDefined();

  const cloud = new Map<string, string>(Object.entries(options.cloud ?? {}));
  const kv = new Map<string, string>();
  const cloudWrites: string[] = [];
  const notifications: Array<{ title: string; body: string; key: string }> = [];
  const logs: string[] = [];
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
    getName: () => options.taskName ?? "practice",
    getRunId: () => "run-1",
    log: (msg) => logs.push(String(msg ?? "")),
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

  const defaultList = (dir: string) => {
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    const items = Array.from(cloud.keys())
      .filter((k) => k.startsWith(prefix))
      .map((k) => ({
        name: k.slice(prefix.length),
        path: k,
        isDir: false,
        size: cloud.get(k)?.length ?? 0,
        updatedAt: options.nowIso,
      }));
    return JSON.stringify(items);
  };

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
    exists: (p) => {
      const has = cloud.has(p);
      return options.cloudExists ? options.cloudExists(p, has) : has;
    },
    delete: (p) => cloud.delete(p),
    list: (dir) => (options.cloudList ? options.cloudList(dir) : defaultList(dir)),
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
  compiler.registerBuiltInLibrary("os/ai", OS_AI_SDK_SOURCE, { autoImport: false }, createAiNativeBindings(aiBridge));
  compiler.registerBuiltInLibrary("os/notify", OS_NOTIFY_SDK_SOURCE, { autoImport: false }, {
    __notify_send: (title, body, key) => {
      notifications.push({ title: String(title ?? ""), body: String(body ?? ""), key: String(key ?? "") });
      return true;
    },
  });
  compiler.registerBuiltInLibrary("shared/models", files["shared/models.atl"], { autoImport: false });
  compiler.registerBuiltInLibrary("shared/practice", files["shared/practice.atl"], { autoImport: false });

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
    aiCalls,
  };
}

describe("Journal practiceDaily schedule", () => {
  it("builds practiceDaily manifest cleanly and passes trial run with same AI payload", async () => {
    const files = loadJournalScheduleFiles();
    const build = await buildProjectSchedules(files);
    expect(build.diagnostics, JSON.stringify(build.diagnostics, null, 2)).toEqual([]);
    expect(build.ok).toBe(true);

    const schedule = build.discovery.schedules.find((s) => s.name === "practiceDaily")!;
    const manifest = schedule.manifest!;
    expect(manifest.permissions).toEqual(["ai", "ai.public", "notify", "cloud.read", "cloud.write"]);
    expect(manifest.execution).toMatchObject({
      maxConcurrent: 1,
      onBusy: "queue",
      retry: 1,
      timeoutSeconds: 1000,
    });
    expect(manifest.test?.input).toEqual({ time: "05:30", mode: "extra", kind: "p5", tag: "" });

    const trialAi = JSON.stringify(manifest.test?.ai);
    const res = await runSchedule({
      taskName: "trial",
      nowIso: "2026-12-27T00:00:00.000Z", // Sunday — must still succeed in extra mode
      input: manifest.test!.input as Record<string, unknown>,
      aiAskJson: () => trialAi,
    });

    expect(res.runtimeError).toBeNull();
    expect(res.failedMessage).toBeNull();
    expect(res.output).toEqual({ date: "2026-12-27", status: "created", created: 1, notified: true });
    expect(res.aiCalls).toHaveLength(2);
    expect(res.aiCalls[0].maxTokens).toBe(4000);
    expect(res.aiCalls[1].maxTokens).toBe(1200);
    expect(res.notifications[0].title).toBe("Đề mới đã soạn xong");
  }, 30000);

  it("follows weekday plan: Mon p5(10), Tue p6+p5(5), Sat p7x2, Sun rest", async () => {
    // Monday 2026-12-21 05:30 VN = 2026-12-20 22:30 UTC
    const p5GenMon = { passage: null, questions: makeP5Questions(12) };
    const mon = await runSchedule({
      nowIso: "2026-12-20T22:30:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      aiAskJson: (_p, _s, maxTokens) =>
        JSON.stringify(maxTokens === 4000 ? p5GenMon : verifyFromGen(p5GenMon)),
    });
    expect(mon.runtimeError).toBeNull();
    expect(mon.output).toEqual({ date: "2026-12-21", status: "created", created: 1, notified: true });
    expect(mon.aiCalls[0].prompt).toContain("requested questions: 12");
    const monSet = JSON.parse(mon.cloud.get("practice/sets/2026-12-21-p5-1.json")!);
    expect(monSet.questions).toHaveLength(10);
    expect(monSet.questions[0].id).toBe("2026-12-21-p5-1-q1");
    expect(mon.notifications).toHaveLength(1);
    expect(mon.notifications[0].key).toBe("journal-practice-2026-12-21");
    expect(mon.notifications[0].title).toBe("Bài luyện hôm nay đã sẵn sàng");

    // Tuesday 2026-12-22 05:30 VN = 2026-12-21 22:30 UTC
    const p6Gen = makeP6Response();
    const p5GenTue = { passage: null, questions: makeP5Questions(7) };
    const tue = await runSchedule({
      nowIso: "2026-12-21T22:30:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      aiAskJson: (p, _s, maxTokens) => {
        if (maxTokens === 4000) {
          return JSON.stringify(p.includes("Set kind: p6") ? p6Gen : p5GenTue);
        }
        return JSON.stringify(p.includes("Part: p6") ? verifyFromGen(p6Gen) : verifyFromGen(p5GenTue));
      },
    });
    expect(tue.runtimeError).toBeNull();
    expect(tue.output).toEqual({ date: "2026-12-22", status: "created", created: 2, notified: true });
    expect(tue.cloud.has("practice/sets/2026-12-22-p6-1.json")).toBe(true);
    expect(tue.cloud.has("practice/sets/2026-12-22-p5-1.json")).toBe(true);
    const tueP5 = JSON.parse(tue.cloud.get("practice/sets/2026-12-22-p5-1.json")!);
    expect(tueP5.questions).toHaveLength(5);
    expect(tue.notifications).toHaveLength(1);

    // Saturday 2026-12-26 05:30 VN = 2026-12-25 22:30 UTC
    const p7Gen = makeP7Response(true);
    const sat = await runSchedule({
      nowIso: "2026-12-25T22:30:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      aiAskJson: (_p, _s, maxTokens) => JSON.stringify(maxTokens === 4000 ? p7Gen : verifyFromGen(p7Gen)),
    });
    expect(sat.runtimeError).toBeNull();
    expect(sat.output).toEqual({ date: "2026-12-26", status: "created", created: 2, notified: true });
    expect(sat.cloud.has("practice/sets/2026-12-26-p7-1.json")).toBe(true);
    expect(sat.cloud.has("practice/sets/2026-12-26-p7-2.json")).toBe(true);

    // Sunday 2026-12-27 05:30 VN = 2026-12-26 22:30 UTC
    const sun = await runSchedule({
      nowIso: "2026-12-26T22:30:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
    });
    expect(sun.runtimeError).toBeNull();
    expect(sun.output).toEqual({ date: "2026-12-27", status: "rest", created: 0, notified: false });
    expect(sun.aiCalls).toHaveLength(0);
    expect(sun.notifications).toHaveLength(0);
  }, 30000);

  it("retries once when the AI is slow, but not when the daily quota is used up", async () => {
    let slowCalls = 0;
    const answer = { passage: null, questions: makeP5Questions(7) };
    const run = (aiAskJson: () => string) =>
      runSchedule({
        nowIso: "2026-12-21T03:00:00.000Z",
        input: { time: "05:30", mode: "extra", kind: "p5", tag: "" },
        aiAskJson,
      });

    const recovered = await run(() => {
      slowCalls += 1;
      if (slowCalls === 1) throw new Error("AI_TIMEOUT: Yêu cầu AI vượt quá thời gian chờ");
      if (slowCalls === 2) return JSON.stringify(answer);
      return JSON.stringify({
        answers: answer.questions.map((q, i) => ({ id: `q${i + 1}`, answerText: q.answerText, ambiguous: false })),
      });
    });
    expect(recovered.runtimeError).toBeNull();
    expect(recovered.output).toMatchObject({ status: "created", created: 1 });
    expect(recovered.aiCalls).toHaveLength(3);
    expect(recovered.aiCalls[0].system).toContain("similar in length");

    const stillSlow = await run(() => {
      throw new Error("AI_TIMEOUT: Yêu cầu AI vượt quá thời gian chờ");
    });
    expect(stillSlow.runtimeError).toContain("AI_TIMEOUT");
    expect(stillSlow.aiCalls).toHaveLength(2);

    const noQuota = await run(() => {
      throw new Error("AI_QUOTA_EXCEEDED: Đã hết lượt");
    });
    expect(noQuota.runtimeError).toContain("AI_QUOTA_EXCEEDED");
    expect(noQuota.aiCalls).toHaveLength(1);
  }, 30000);

  it("pauses daily mode when 3+ recent sets are unfinished, ignores missing folder and old sets", async () => {
    const paused = await runSchedule({
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      cloud: {
        "practice/state.json": JSON.stringify({ doneSets: ["2026-12-18-p5-1"] }),
        "practice/sets/2026-12-18-p5-1.json": "{}",
        "practice/sets/2026-12-17-p5-1.json": "{}",
        "practice/sets/2026-12-16-p5-1.json": "{}",
        "practice/sets/2026-12-15-p5-1.json": "{}",
      },
    });
    expect(paused.runtimeError).toBeNull();
    expect(paused.output).toEqual({ date: "2026-12-21", status: "paused", created: 0, notified: false });
    expect(paused.aiCalls).toHaveLength(0);

    const p5Gen = { passage: null, questions: makeP5Questions(12) };
    const missingFolder = await runSchedule({
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      cloudList: () => {
        throw new Error("FILE_NOT_FOUND: practice/sets");
      },
      aiAskJson: (_p, _s, maxTokens) => JSON.stringify(maxTokens === 4000 ? p5Gen : verifyFromGen(p5Gen)),
    });
    expect(missingFolder.runtimeError).toBeNull();
    expect(missingFolder.output?.status).toBe("created");
  }, 30000);

  it("skips existing sets after partial failure and returns exists when all present", async () => {
    const p5Gen = { passage: null, questions: makeP5Questions(7) };
    // Tuesday where p6-1 already exists
    const partial = await runSchedule({
      nowIso: "2026-12-22T00:00:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      cloud: {
        "practice/sets/2026-12-22-p6-1.json": JSON.stringify({ id: "2026-12-22-p6-1" }),
      },
      aiAskJson: (_p, _s, maxTokens) => JSON.stringify(maxTokens === 4000 ? p5Gen : verifyFromGen(p5Gen)),
    });
    expect(partial.runtimeError).toBeNull();
    expect(partial.output).toEqual({ date: "2026-12-22", status: "created", created: 1, notified: true });
    expect(partial.aiCalls).toHaveLength(2);
    expect(partial.cloud.has("practice/sets/2026-12-22-p5-1.json")).toBe(true);

    const allExist = await runSchedule({
      nowIso: "2026-12-22T00:00:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      cloud: {
        "practice/sets/2026-12-22-p6-1.json": "{}",
        "practice/sets/2026-12-22-p5-1.json": "{}",
      },
    });
    expect(allExist.output).toEqual({ date: "2026-12-22", status: "exists", created: 0, notified: false });
    expect(allExist.aiCalls).toHaveLength(0);
    expect(allExist.notifications).toHaveLength(0);
  }, 30000);

  it("drops duplicate options, disagreeing and ambiguous questions, and fails below minimum", async () => {
    const qs = makeP5Questions(7);
    // Question 1 has duplicate options (case-insensitive)
    qs[0].options = ["Same", "same", "Other", "Another"];
    qs[0].answerText = "Same";
    const gen = { passage: null, questions: qs };

    const res = await runSchedule({
      nowIso: "2026-12-22T00:00:00.000Z",
      input: { time: "05:30", mode: "extra", kind: "p5", tag: "" },
      aiAskJson: (_p, _s, maxTokens) => {
        if (maxTokens === 4000) return JSON.stringify(gen);
        // After q1 dropped, 6 drafts remain (indices 1..6 in original).
        // Mark draft q1 ambiguous and draft q2 disagreeing -> 4 left (passes p5 minimum).
        return JSON.stringify({
          answers: [
            { id: "q1", answerText: "optionB-2", ambiguous: true },
            { id: "q2", answerText: "wrong-answer", ambiguous: false },
            { id: "q3", answerText: "optionB-4", ambiguous: false },
            { id: "q4", answerText: "optionB-5", ambiguous: false },
            { id: "q5", answerText: "optionB-6", ambiguous: false },
            { id: "q6", answerText: "optionB-7", ambiguous: false },
          ],
        });
      },
    });
    expect(res.runtimeError).toBeNull();
    expect(res.failedMessage).toBeNull();
    const saved = JSON.parse(res.cloud.get("practice/sets/2026-12-22-p5-11.json")!);
    expect(saved.questions).toHaveLength(4);
    for (const q of saved.questions) {
      expect(q.options[q.answer]).toMatch(/^optionB-/);
    }

    // Fail when below minimum (only 2 agree)
    const tooFew = await runSchedule({
      nowIso: "2026-12-22T00:00:00.000Z",
      input: { time: "05:30", mode: "extra", kind: "p5", tag: "" },
      aiAskJson: (_p, _s, maxTokens) => {
        if (maxTokens === 4000) return JSON.stringify(gen);
        return JSON.stringify({
          answers: [
            { id: "q1", answerText: "optionB-2", ambiguous: false },
            { id: "q2", answerText: "optionB-3", ambiguous: false },
          ],
        });
      },
    });
    expect(tooFew.failedMessage).toContain("không đủ số câu");
    expect(tooFew.logs.some((l) => l.includes("qua duyệt lại=2"))).toBe(true);
  }, 30000);

  it("keeps insert options unshuffled, shuffles non-insert correctly, and leaks no answers in verify prompt", async () => {
    const p7Gen = makeP7Response(true);
    const res = await runSchedule({
      nowIso: "2026-12-26T00:00:00.000Z",
      input: { time: "05:30", mode: "extra", kind: "p7", tag: "" },
      aiAskJson: (_p, _s, maxTokens) => JSON.stringify(maxTokens === 4000 ? p7Gen : verifyFromGen(p7Gen)),
    });
    expect(res.runtimeError).toBeNull();
    expect(res.failedMessage).toBeNull();

    const verifyPrompt = res.aiCalls[1].prompt;
    const questionsSection = verifyPrompt.slice(verifyPrompt.indexOf("<<<QUESTIONS_DATA>>>"));
    expect(verifyPrompt).not.toContain("answerText");
    expect(verifyPrompt).not.toContain("explain");
    expect(verifyPrompt).not.toContain("evidence");
    expect(verifyPrompt).not.toContain("Thông báo giới thiệu");
    expect(questionsSection).not.toContain("every Tuesday at 9:30 a.m. in Room 4B");

    const saved = JSON.parse(res.cloud.get("practice/sets/2026-12-26-p7-11.json")!);
    const insertQ = saved.questions.find((q: { tag: string }) => q.tag === "insert");
    expect(insertQ.options).toEqual(["[1]", "[2]", "[3]", "[4]"]);
    expect(insertQ.answer).toBe(1);

    const detailQ = saved.questions.find((q: { tag: string }) => q.tag === "detail");
    expect(detailQ.options[detailQ.answer]).toBe("Tuesday at 9:30 a.m.");
    expect(detailQ.options).not.toEqual(["Tuesday at 9:30 a.m.", "Monday at 8:00 a.m.", "Friday at 2:00 p.m.", "Thursday at noon"]);
  }, 30000);

  it("never sends journal text, handles no_ai, extra numbering/limit, and real cloud read errors", async () => {
    const longMistake = "privatediarytext".repeat(30);
    const cloud: Record<string, string> = {};
    for (let i = 0; i < 7; i++) {
      const date = `2026-12-${String(21 - i).padStart(2, "0")}`;
      cloud[`entries/2026/${date}.json`] = JSON.stringify({
        date,
        topic: "t",
        text: "t",
        words: 1,
        minWords: 80,
        status: "done",
        revision: 1,
        updatedAt: "",
        review: {
          score: 7,
          summary: "ok",
          mistakes: [{ original: longMistake, corrected: longMistake, explanation: "e" }],
          style: [],
          rewritten: "",
          structuresUsed: [],
          structuresToTry: [],
          synonyms: [],
        },
      });
    }
    const p5Gen = { passage: null, questions: makeP5Questions(12) };
    const sized = await runSchedule({
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      cloud,
      aiAskJson: (_p, _s, maxTokens) => JSON.stringify(maxTokens === 4000 ? p5Gen : verifyFromGen(p5Gen)),
    });
    expect(sized.runtimeError).toBeNull();
    expect(JSON.stringify(sized.aiCalls)).not.toContain("privatediarytext");
    expect(sized.aiCalls[0].system.length + sized.aiCalls[0].prompt.length).toBeLessThan(24000);

    const noAi = await runSchedule({
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
    });
    expect(noAi.runtimeError).toBeNull();
    expect(noAi.output).toEqual({ date: "2026-12-21", status: "no_ai", created: 0, notified: true });
    expect(noAi.notifications[0].key).toBe("journal-practice-2026-12-21");

    const fullExtraCloud: Record<string, string> = {};
    for (let n = 11; n <= 15; n++) {
      fullExtraCloud[`practice/sets/2026-12-21-p5-${n}.json`] = "{}";
    }
    const overLimit = await runSchedule({
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "05:30", mode: "extra", kind: "p5", tag: "verb" },
      cloud: fullExtraCloud,
    });
    expect(overLimit.failedMessage).toContain("tối đa 5 đề bổ sung");

    const realErr = await runSchedule({
      nowIso: "2026-12-21T00:00:00.000Z",
      input: { time: "05:30", mode: "daily", kind: "auto", tag: "" },
      cloudExists: (p, has) => {
        if (p.startsWith("practice/sets/")) {
          throw new Error("CLOUD_INTERNAL_ERROR");
        }
        return has;
      },
    });
    expect(realErr.runtimeError).toContain("CLOUD_INTERNAL_ERROR");
  }, 30000);
});
