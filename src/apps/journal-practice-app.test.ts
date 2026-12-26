import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJournalHarness, type HarnessOptions } from "./journal-harness";

// 2026-12-24 is Thursday -> practicePlanFor = ["p6", "p5"]
// 2026-12-25 is Friday   -> practicePlanFor = ["p5"]
// 2026-12-26 is Saturday -> practicePlanFor = ["p7", "p7"]
// 2026-12-27 is Sunday   -> practicePlanFor = []
const THURS = "2026-12-24";
const FRI = "2026-12-25";
const SAT = "2026-12-26";
const STATE_PATH = "practice/state.json";

function makePracticeSet(over: Record<string, unknown> = {}) {
  return {
    version: 1,
    id: "2026-12-25-p5-1",
    kind: "p5",
    date: FRI,
    source: "ai",
    passage: null,
    questions: [
      {
        id: "ai-p5-1-q1",
        tag: "wordform",
        text: "The report was ____ prepared.",
        options: ["care", "careful", "carefully", "caring"],
        answer: 2,
        explain: "Cần trạng từ bổ nghĩa cho động từ prepared.",
        evidence: "",
      },
      {
        id: "ai-p5-1-q2",
        tag: "preposition",
        text: "Please finish this ____ noon.",
        options: ["by", "at", "in", "on"],
        answer: 0,
        explain: "Dùng by cho hạn chót.",
        evidence: "",
      },
    ],
    ...over,
  };
}

describe("Luyện tập (journal)", () => {
  const openPractice = async (options: HarnessOptions = {}, utcIso = "2026-12-25T04:00:00.000Z") => {
    vi.setSystemTime(new Date(utcIso));
    const h = createJournalHarness({ serverClockUtc: utcIso, ...options });
    await h.boot();
    await h.dispatch("click", "journal.nav", "practice");
    await h.dispatch("change", "practice.mode", "TOEIC");
    return h;
  };
  type Harness = Awaited<ReturnType<typeof openPractice>>;
  const screen = (h: Harness) => JSON.stringify(h.getSchema());
  const node = (h: Harness, id: string) =>
    h.findNodes(h.getSchema().root, (n) => n.id === id)[0] as unknown as Record<string, unknown> | undefined;
  const savedState = (h: Harness) => {
    const raw = h.cloud.get(STATE_PATH)?.content;
    return raw ? JSON.parse(raw) : null;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-25T04:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("completes a Part 5 starter session, updates progress and writes practice done marker", async () => {
    const h = await openPractice();
    expect(screen(h)).toContain("Luyện tập");
    expect(screen(h)).toContain("Đề có sẵn");

    // Start today's p5 starter set (starter-p5-1, 10 questions)
    await h.dispatch("click", "practice.today.0");
    expect(screen(h)).toContain("Câu 1 / 10");

    // Answer all 10 questions (some right, some wrong)
    const answers = [1, 3, 0, 2, 3, 0, 2, 1, 2, 3];
    for (let i = 0; i < 10; i++) {
      await h.dispatch("click", `practice.option.${answers[i]}`);
      expect(screen(h)).toContain("Đúng");
      await h.dispatch("click", "practice.next");
    }

    expect(screen(h)).toContain("Đúng 10 / 10 câu");
    const st = savedState(h);
    expect(st).not.toBeNull();
    expect(st.revision).toBe(1);
    expect(st.doneSets).toContain("starter-p5-1");
    expect(st.days).toEqual([expect.objectContaining({ date: FRI, total: 10, correct: 10 })]);
    expect(h.cloud.get(`shared/practice-done/2026-12/25.txt`)?.content).toBe("1");
    expect(h.data.has("practice-session.json")).toBe(false);

    // Đề vừa làm giữ nguyên chỗ và hiện đã xong, không nhảy sang đề kế tiếp.
    await h.dispatch("click", "practice.backHome");
    expect(node(h, "practice.today.0")?.label).toBe("Làm lại");
    h.dispose();
  });

  it("schedules wrong answer to review due +1, then +3, +7, and removes after third correct review", async () => {
    const aiSet = makePracticeSet({
      id: "2026-12-25-p5-1",
      questions: [
        {
          id: "q-rev-1",
          tag: "vocab",
          text: "Choose the best word: ____.",
          options: ["alpha", "beta", "gamma", "delta"],
          answer: 1,
          explain: "Beta là đáp án đúng.",
          evidence: "",
        },
      ],
    });
    const h = await openPractice({
      initialCloud: { "practice/sets/2026-12-25-p5-1.json": JSON.stringify(aiSet) },
    });

    // Answer wrongly -> box 0, due +1 day (2026-12-26)
    await h.dispatch("click", "practice.today.0");
    await h.dispatch("click", "practice.option.0");
    expect(screen(h)).toContain("Chưa đúng");
    await h.dispatch("click", "practice.next");

    let st = savedState(h);
    expect(st.review).toHaveLength(1);
    expect(st.review[0]).toMatchObject({ box: 0, due: "2026-12-26" });

    // Day +1 (2026-12-26): review correctly -> box 1, due +3 days (2026-12-29)
    vi.setSystemTime(new Date("2026-12-26T04:00:00.000Z"));
    h.setServerClockUtc("2026-12-26T04:00:00.000Z");
    await h.fireTimer("clock_tick");
    await h.dispatch("click", "practice.backHome");
    await h.dispatch("click", "practice.reviewDue");
    await h.dispatch("click", "practice.option.1");
    await h.dispatch("click", "practice.next");

    st = savedState(h);
    expect(st.review).toHaveLength(1);
    expect(st.review[0]).toMatchObject({ box: 1, due: "2026-12-29" });

    // Day +3 (2026-12-29): review correctly -> box 2, due +7 days (2027-01-05)
    vi.setSystemTime(new Date("2026-12-29T04:00:00.000Z"));
    h.setServerClockUtc("2026-12-29T04:00:00.000Z");
    await h.fireTimer("clock_tick");
    await h.dispatch("click", "practice.backHome");
    await h.dispatch("click", "practice.reviewDue");
    await h.dispatch("click", "practice.option.1");
    await h.dispatch("click", "practice.next");

    st = savedState(h);
    expect(st.review).toHaveLength(1);
    expect(st.review[0]).toMatchObject({ box: 2, due: "2027-01-05" });

    // Day +7 (2027-01-05): review correctly -> removed from review
    vi.setSystemTime(new Date("2027-01-05T04:00:00.000Z"));
    h.setServerClockUtc("2027-01-05T04:00:00.000Z");
    await h.fireTimer("clock_tick");
    await h.dispatch("click", "practice.backHome");
    await h.dispatch("click", "practice.reviewDue");
    await h.dispatch("click", "practice.option.1");
    await h.dispatch("click", "practice.next");

    st = savedState(h);
    expect(st.review).toHaveLength(0);
    h.dispose();
  });

  it("practising a wrong question again before it is due keeps its review date", async () => {
    const h = await openPractice();
    await h.dispatch("click", "practice.today.0");
    for (let q = 0; q < 10; q++) {
      await h.dispatch("click", "practice.option.0");
      await h.dispatch("click", "practice.next");
    }
    const before = savedState(h).review;
    expect(before.length).toBeGreaterThan(0);
    await h.dispatch("click", "practice.reviewSessionWrong");
    for (const item of before) {
      await h.dispatch("click", `practice.option.${item.question.answer}`);
      await h.dispatch("click", "practice.next");
    }
    expect(savedState(h).review).toEqual(before);
    h.dispose();
  });

  it("flags a question: excluded from score, removed from review, never picked again", async () => {
    const aiSet = makePracticeSet({
      id: "2026-12-25-p5-1",
      questions: [
        {
          id: "q-flag-1",
          tag: "vocab",
          text: "Question to flag?",
          options: ["a", "b", "c", "d"],
          answer: 0,
          explain: "Ex",
          evidence: "",
        },
        {
          id: "q-keep-1",
          tag: "vocab",
          text: "Question to keep?",
          options: ["x", "y", "z", "w"],
          answer: 1,
          explain: "Ex2",
          evidence: "",
        },
      ],
    });
    const h = await openPractice({
      initialCloud: {
        "practice/sets/2026-12-25-p5-1.json": JSON.stringify(aiSet),
        [STATE_PATH]: JSON.stringify({
          version: 1,
          revision: 1,
          eventIds: [],
          doneSets: [],
          answered: [],
          flagged: [],
          review: [{ kind: "p5", question: aiSet.questions[0], passage: null, box: 0, due: FRI }],
          stats: [],
          days: [],
        }),
      },
    });

    await h.dispatch("click", "practice.today.0");
    await h.dispatch("click", "practice.option.2"); // wrong first
    await h.dispatch("click", "practice.flag");
    expect(screen(h)).toContain("Đã loại câu này");
    await h.dispatch("click", "practice.next");

    await h.dispatch("click", "practice.option.1"); // right
    await h.dispatch("click", "practice.next");

    expect(screen(h)).toContain("Đúng 1 / 1 câu (100%)");
    const st = savedState(h);
    expect(st.flagged).toContain("q-flag-1");
    expect(st.review).toHaveLength(0);

    // Re-open the set: flagged question is never picked again
    await h.dispatch("click", "practice.backHome");
    await h.dispatch("click", "practice.today.0");
    expect(screen(h)).toContain("Question to keep?");
    expect(screen(h)).not.toContain("Question to flag?");
    h.dispose();
  });

  it("finishes offline, shows results immediately, and flushes later without double counting", async () => {
    const aiSet = makePracticeSet({ id: "2026-12-25-p5-1" });
    const h = await openPractice({
      initialCloud: { "practice/sets/2026-12-25-p5-1.json": JSON.stringify(aiSet) },
      cloudWriteErrorPaths: new Set([STATE_PATH]),
    });

    await h.dispatch("click", "practice.today.0");
    await h.dispatch("click", "practice.option.2");
    await h.dispatch("click", "practice.next");
    await h.dispatch("click", "practice.option.0");
    await h.dispatch("click", "practice.next");

    expect(h.cloud.has(STATE_PATH)).toBe(false);
    const pendingRaw = h.data.get("practice-pending.json");
    expect(pendingRaw).toBeDefined();
    expect(JSON.parse(pendingRaw!)).toHaveLength(1);

    // Home immediately shows local progress from pending event
    await h.dispatch("click", "practice.backHome");
    expect(screen(h)).toContain("Đã xong");
    expect(screen(h)).toContain("100%");

    // Go back online and flush
    h.writeErrorPaths.clear();
    await h.fireTimer("autosave_tick");
    const st = savedState(h);
    expect(st.revision).toBe(1);
    expect(st.days[0].total).toBe(2);
    expect(JSON.parse(h.data.get("practice-pending.json")!)).toHaveLength(0);

    // Re-flushing the exact same event id must not double count
    h.data.set("practice-pending.json", pendingRaw!);
    await h.fireTimer("autosave_tick");
    const st2 = savedState(h);
    expect(st2.revision).toBe(1);
    expect(st2.days[0].total).toBe(2);
    h.dispose();
  });

  it("never overwrites an unreadable practice/state.json file", async () => {
    const original = "{not valid json";
    const aiSet = makePracticeSet({ id: "2026-12-25-p5-1" });
    const h = await openPractice({
      initialCloud: {
        [STATE_PATH]: original,
        "practice/sets/2026-12-25-p5-1.json": JSON.stringify(aiSet),
      },
    });

    await h.dispatch("click", "practice.today.0");
    await h.dispatch("click", "practice.option.2");
    await h.dispatch("click", "practice.next");
    await h.dispatch("click", "practice.option.0");
    await h.dispatch("click", "practice.next");

    expect(h.cloud.get(STATE_PATH)?.content).toBe(original);
    expect(JSON.parse(h.data.get("practice-pending.json")!)).toHaveLength(1);
    await h.dispatch("click", "practice.backHome");
    expect(screen(h)).toContain("không đọc được nên chưa ghi đè");
    h.dispose();
  });

  it("handles Part 7 skim intro, countdown, hiding passage, and wpm calculation", async () => {
    const h = await openPractice({}, "2026-12-26T04:00:00.000Z"); // Saturday = p7, p7
    await h.dispatch("click", "practice.today.0");
    expect(screen(h)).toContain("Đọc lướt Part 7");
    expect(screen(h)).toContain("Bắt đầu lướt");

    await h.dispatch("click", "practice.skimStart");
    expect(h.timerIds).toContain("practice_skim");
    expect(screen(h)).toContain("Change to Thursday's Training");

    // Advance 30 seconds -> ~250 wpm for ~125-word passage
    vi.setSystemTime(new Date("2026-12-26T04:00:30.000Z"));
    await h.fireTimer("practice_skim");
    await h.dispatch("click", "practice.skimDone");
    expect(h.cancelledTimerIds).toContain("practice_skim");

    // Main question shown WITHOUT passage
    expect(screen(h)).toContain("Why was the email written?");
    expect(screen(h)).not.toContain("Change to Thursday's Training");

    await h.dispatch("click", "practice.option.1");
    await h.dispatch("click", "practice.next");

    // Remaining questions show question AND passage
    expect(screen(h)).toContain("Change to Thursday's Training");
    for (let i = 0; i < 3; i++) {
      await h.dispatch("click", "practice.option.0");
      await h.dispatch("click", "practice.next");
    }

    const resultText = screen(h);
    expect(resultText).toContain("từ/phút");
    expect(resultText).toContain("Độ chính xác");
    h.dispose();
  });

  it("shows Part 6 passage above the question and completes it", async () => {
    const h = await openPractice({}, "2026-12-24T04:00:00.000Z"); // Thursday = p6, p5
    await h.dispatch("click", "practice.today.0");
    const s = screen(h);
    const passageIdx = s.indexOf("Kitchen Repairs");
    const questionIdx = s.indexOf("Chỗ trống (1)");
    expect(passageIdx).toBeGreaterThan(-1);
    expect(questionIdx).toBeGreaterThan(passageIdx);

    for (let i = 0; i < 4; i++) {
      await h.dispatch("click", "practice.option.0");
      await h.dispatch("click", "practice.next");
    }
    expect(screen(h)).toContain("Hoàn thành");
    h.dispose();
  });

  it("supports tag practice and offers retry when all questions for that tag are answered", async () => {
    const h = await openPractice();
    await h.dispatch("change", "practice.tag", "Đại từ");
    await h.dispatch("click", "practice.startTag");
    expect(screen(h)).toContain("Đại từ");
    // Answer all pronoun questions in starter sets (5 total: q8,q9 in p5-1; q8 in p5-2; q7,q8 in p5-3)
    for (let i = 0; i < 5; i++) {
      await h.dispatch("click", "practice.option.1");
      await h.dispatch("click", "practice.next");
    }
    await h.dispatch("click", "practice.backHome");

    // Start again -> all answered message + "Làm lại"
    await h.dispatch("click", "practice.startTag");
    expect(screen(h)).toContain("Bạn đã trả lời hết câu hỏi của dạng này.");
    expect(node(h, "practice.retryTag")).toBeDefined();

    await h.dispatch("click", "practice.retryTag");
    expect(screen(h)).toContain("Câu 1 / 5");
    h.dispose();
  });

  it("saves session on stop and offers resume after reopening the app", async () => {
    const h1 = await openPractice();
    await h1.dispatch("click", "practice.today.0");
    await h1.dispatch("click", "practice.option.1");
    await h1.dispatch("click", "practice.next");
    await h1.dispatch("click", "practice.stop");
    expect(h1.data.has("practice-session.json")).toBe(true);
    const savedSession = h1.data.get("practice-session.json")!;
    h1.dispose();

    const h2 = await openPractice({ initialData: { "practice-session.json": savedSession } });
    expect(node(h2, "practice.resume")).toBeDefined();
    await h2.dispatch("click", "practice.resume");
    expect(screen(h2)).toContain("Câu 2 / 10");
    h2.dispose();
  });

  it("prefers today's AI set over starter set when present in practice/sets", async () => {
    const aiSet = makePracticeSet({ id: "2026-12-25-p5-1" });
    const h = await openPractice({
      initialCloud: { "practice/sets/2026-12-25-p5-1.json": JSON.stringify(aiSet) },
    });
    expect(screen(h)).toContain("Đề AI");
    expect(screen(h)).not.toContain("Đề có sẵn");
    await h.dispatch("click", "practice.today.0");
    expect(screen(h)).toContain("The report was ____ prepared.");
    h.dispose();
  });

  it("shows friendly App Studio deploy error when practiceDaily schedule is not deployed", async () => {
    const h = await openPractice({
      schedulerExecuteHandler: () => {
        throw new Error("Không tìm thấy Schedule practiceDaily");
      },
    });
    expect(screen(h)).toContain("Tốn 2 lượt AI");
    await h.dispatch("click", "practice.compose");
    const json = screen(h);
    expect(json).toContain("Lịch soạn đề chưa được triển khai");
    expect(json).toContain("App Studio");
    expect(json).toContain("Triển khai Schedule lên máy chủ");
    h.dispose();
  });

  it("verifies all starter sets are well formed and no 10-question session exceeds opcode limits", async () => {
    // Mỗi buổi Part 5 (thứ Sáu, thứ Hai, thứ Tư) nhận một đề có sẵn chưa làm.
    let state = "";
    for (const day of ["2026-12-25", "2026-12-28", "2026-12-30"]) {
      const h = await openPractice(state ? { initialCloud: { [STATE_PATH]: state } } : {}, `${day}T04:00:00.000Z`);
      await h.dispatch("click", "practice.today.0");
      for (let q = 0; q < 10; q++) {
        await h.dispatch("click", "practice.option.0");
        await h.dispatch("click", "practice.next");
      }
      state = h.cloud.get(STATE_PATH)?.content ?? "";
      h.dispose();
    }
    expect(JSON.parse(state).doneSets).toEqual(["starter-p5-1", "starter-p5-2", "starter-p5-3"]);

    // Also inspect starter source structurally via manifest/module text: 4 distinct options & P7 evidence in passage
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(process.cwd(), "public/apps/journal/lib/practice-starter.atl"), "utf8");
    const qMatches = [...src.matchAll(/starterQuestion\("([^"]+)",\s*"([^"]+)",\s*"((?:[^"\\]|\\.)*)",\s*\[([^\]]+)\],\s*(\d+),\s*"((?:[^"\\]|\\.)*)",\s*"((?:[^"\\]|\\.)*)"\)/g)];
    expect(qMatches.length).toBeGreaterThanOrEqual(30);
    for (const m of qMatches) {
      const id = m[1];
      const opts = [...m[4].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
      expect(opts, `options count for ${id}`).toHaveLength(4);
      expect(new Set(opts).size, `distinct options for ${id}`).toBe(4);
      const ans = Number(m[5]);
      expect(ans).toBeGreaterThanOrEqual(0);
      expect(ans).toBeLessThanOrEqual(3);
      if (id.startsWith("starter-p7-")) {
        const evidence = m[7].replace(/\\"/g, '"');
        expect(evidence.length, `evidence non-empty for ${id}`).toBeGreaterThan(0);
        const setPrefix = id.slice(0, id.lastIndexOf("-"));
        const passageBlock = src.slice(src.indexOf(`"${setPrefix}"`));
        expect(passageBlock.replace(/\\"/g, '"'), `evidence in passage for ${id}`).toContain(evidence);
      }
    }
  });
});
