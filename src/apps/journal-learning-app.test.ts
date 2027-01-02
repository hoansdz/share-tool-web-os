import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJournalHarness, type HarnessOptions } from "./journal-harness";

const FRI = "2026-12-25";
const STATE_PATH = "learning/state.json";
const WORDS = Array.from({ length: 22 }, (_, i) => `word${i}`).join(" ");

const mistake = (skill: string, n: number) => ({
  original: `Wrong sentence ${n}`,
  corrected: `Right sentence ${n}`,
  explanation: "Vì vậy",
  skill,
});

function evidence(skill: string, date: string, n: number) {
  const m = mistake(skill, n);
  const sourceId = `entry:${date}`;
  return { ...m, id: `${sourceId}|${skill}|${m.original}|${m.corrected}`, sourceId, date, repaired: false };
}

const emptyState = {
  version: 1, revision: 5, eventIds: [], evidence: [], dismissed: [], tracks: [], attempts: [],
} as Record<string, unknown>;

/** Chấm giống nhau cho cả 3 câu, trừ câu được ghi đè theo id. */
const grade = (over: Record<string, Record<string, string>> = {}) =>
  JSON.stringify({
    results: ["1", "2", "3"].map((id) => ({
      id, meaning: "ok", skill: "ok", corrected: `Fixed ${id}`, note: `Ghi chú ${id}`, nextVi: `Câu tiếng Việt mới số ${id}`, ...over[id],
    })),
  });

describe("Đặt câu (journal)", () => {
  const open = async (options: HarnessOptions = {}, utcIso = `${FRI}T04:00:00.000Z`) => {
    vi.setSystemTime(new Date(utcIso));
    const h = createJournalHarness({
      serverClockUtc: utcIso,
      ...options,
      initialCloud: { "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }), ...options.initialCloud },
    });
    await h.boot();
    return h;
  };
  type Harness = Awaited<ReturnType<typeof open>>;
  const screen = (h: Harness) => JSON.stringify(h.getSchema());
  const saved = (h: Harness) => JSON.parse(h.cloud.get(STATE_PATH)!.content);
  const goLearn = (h: Harness) => h.dispatch("click", "journal.nav", "practice");
  const answerAll = async (h: Harness) => {
    for (let i = 0; i < 3; i++) await h.dispatch("change", `learning.answer.${i}`, `My answer ${i}`);
    await h.dispatch("click", "learning.submit");
  };
  const moveTo = async (h: Harness, iso: string) => {
    vi.setSystemTime(new Date(iso));
    h.setServerClockUtc(iso);
    await h.fireTimer("clock_tick");
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts from seeded sentences, grades three answers with one AI call and schedules new sentences", async () => {
    const h = await open({ aiHandler: () => grade({ "2": { skill: "wrong" }, "3": { meaning: "unsure" } }) });
    expect(screen(h)).toContain("Đặt câu hôm nay");
    await goLearn(h);
    expect(screen(h)).toContain("Tuần trước chúng tôi đi Đà Nẵng");
    await answerAll(h);

    expect(h.aiCalls).toHaveLength(1);
    expect(h.aiCalls[0].prompt).toContain("My answer 2");
    expect(h.aiCalls[0].prompt).toContain("target skill: tense");
    expect(screen(h)).toContain("Đúng 1 / 2 câu");

    const st = saved(h);
    expect(st.revision).toBe(1);
    expect(st.attempts.map((a: { outcome: string }) => a.outcome)).toEqual(["pass", "fail", "neutral"]);
    expect(st.tracks).toEqual([
      expect.objectContaining({ skill: "tense", box: 3, due: "2027-01-01", nextVi: "Câu tiếng Việt mới số 1" }),
      expect.objectContaining({ skill: "articles", box: 0, due: "2026-12-26" }),
      expect.objectContaining({ skill: "agreement", box: 2, due: "2026-12-26" }),
    ]);
    await h.dispatch("click", "journal.nav", "today");
    expect(screen(h)).not.toContain("Đặt câu hôm nay");

    // Hôm sau: kỹ năng làm sai quay lại bằng câu khác, không phải câu cũ.
    await moveTo(h, "2026-12-26T04:00:00.000Z");
    await goLearn(h);
    expect(screen(h)).toContain("Câu tiếng Việt mới số 2");
    expect(screen(h)).not.toContain("Câu tiếng Việt mới số 1");
    h.dispose();
  });

  it("turns review mistakes into evidence and does not count a second review of the same entry twice", async () => {
    let calls = 0;
    const h = await open({
      aiHandler: () => {
        calls += 1;
        return JSON.stringify({ score: 6, summary: "Được", mistakes: [mistake("tense", 1), mistake("made_up", 2), mistake("articles", 3)] });
      },
    });
    await h.dispatch("change", "journal.text", WORDS);
    await h.clickButtonByLabel("Hoàn thành");
    expect(h.aiCalls[0].prompt).toContain("sentence_boundary");

    let st = saved(h);
    expect(st.evidence.map((e: { skill: string }) => e.skill)).toEqual(["tense", "articles"]);
    expect(st.tracks).toHaveLength(2);
    const entry = JSON.parse(h.cloud.get("entries/2026/2026-12-25.json")!.content);
    expect(entry.review.mistakes.map((m: { skill: string | null }) => m.skill)).toEqual(["tense", null, "articles"]);

    // "Nhận xét này sai" bỏ lỗi khỏi hồ sơ, và chấm lại cũng không đưa nó trở lại.
    await h.clickButtonByLabel("Nhận xét này sai");
    st = saved(h);
    expect(st.evidence.map((e: { skill: string }) => e.skill)).toEqual(["articles"]);
    expect(screen(h)).toContain("Đã bỏ khỏi hồ sơ lỗi");

    await h.clickButtonByLabel("Nhận xét lại");
    expect(calls).toBe(2);
    st = saved(h);
    expect(st.evidence.map((e: { skill: string }) => e.skill)).toEqual(["articles"]);
    expect(st.tracks.map((t: { skill: string }) => t.skill)).toEqual(["articles"]);
    h.dispose();
  });

  it("puts repeated mistakes first and asks to repair at most one of them", async () => {
    const h = await open({
      initialCloud: {
        [STATE_PATH]: JSON.stringify({
          ...emptyState,
          evidence: [
            evidence("collocation", "2026-12-22", 1), evidence("collocation", "2026-12-23", 2), evidence("collocation", "2026-12-23", 3),
            evidence("pronoun", "2026-12-23", 4),
          ],
          tracks: ["pronoun", "collocation"].map((skill) => ({ skill, box: 0, due: "2026-12-23", last: "", tries: 0, nextVi: "" })),
        }),
      },
      aiHandler: () => grade(),
    });
    await goLearn(h);
    expect(screen(h)).toContain("Hay sai · 3 lỗi");
    await answerAll(h);

    const st = saved(h);
    expect(st.attempts.map((a: { skill: string; kind: string }) => `${a.skill}:${a.kind}`)).toEqual([
      "collocation:repair", "pronoun:translate", "tense:translate",
    ]);
    expect(st.attempts[0].prompt).toBe("Wrong sentence 3");
    // Sửa đúng câu cũ chưa tính là đã nhớ; đặt được câu mới mới lên bậc.
    expect(st.tracks.find((t: { skill: string }) => t.skill === "collocation")).toMatchObject({ box: 0, due: "2026-12-26" });
    expect(st.tracks.find((t: { skill: string }) => t.skill === "pronoun")).toMatchObject({ box: 1, due: "2026-12-26" });
    expect(screen(h)).toContain("100% (2/2)");
    h.dispose();
  });

  it("keeps the answers when grading fails and does not touch the profile", async () => {
    const h = await open({ aiHandler: () => { throw new Error("AI_TIMEOUT: timed out"); } });
    await goLearn(h);
    await answerAll(h);
    expect(screen(h)).toContain("Chưa chấm được");
    expect(screen(h)).toContain("My answer 1");
    expect(h.cloud.has(STATE_PATH)).toBe(false);

    h.setAiHandler(() => "{\"results\": []}");
    await h.dispatch("click", "learning.submit");
    expect(screen(h)).toContain("chưa đúng định dạng");

    h.setAiHandler(() => grade());
    await h.dispatch("click", "learning.submit");
    expect(screen(h)).toContain("Đúng 3 / 3 câu");
    expect(saved(h).attempts).toHaveLength(3);
    h.dispose();
  });

  it("undoes a disputed grade", async () => {
    const h = await open({ aiHandler: () => grade({ "1": { skill: "wrong" } }) });
    await goLearn(h);
    await answerAll(h);
    expect(saved(h).tracks[0]).toMatchObject({ skill: "tense", box: 0 });
    await h.dispatch("click", "learning.dispute.0");
    const st = saved(h);
    expect(st.attempts[0].outcome).toBe("neutral");
    expect(st.tracks[0]).toMatchObject({ skill: "tense", box: 2 });
    expect(screen(h)).toContain("Đúng 2 / 2 câu");
    h.dispose();
  });

  it("never overwrites an unreadable learning/state.json and saves once it is readable", async () => {
    const readErrors = new Set([STATE_PATH]);
    const h = await open({ aiHandler: () => grade(), cloudReadErrorPaths: readErrors, initialCloud: { [STATE_PATH]: "{broken" } });
    await goLearn(h);
    await answerAll(h);
    expect(screen(h)).toContain("Đúng 3 / 3 câu");
    expect(h.cloud.get(STATE_PATH)!.content).toBe("{broken");

    readErrors.clear();
    await h.fireTimer("autosave_tick");
    expect(h.cloud.get(STATE_PATH)!.content).toBe("{broken");

    h.cloud.get(STATE_PATH)!.content = JSON.stringify(emptyState);
    await h.fireTimer("autosave_tick");
    await h.fireTimer("autosave_tick");
    expect(saved(h)).toMatchObject({ revision: 6 });
    expect(saved(h).attempts).toHaveLength(3);
    h.dispose();
  });

  it("handles a full profile within the opcode limit", async () => {
    const skills = ["tense", "articles", "number", "preposition", "clauses", "pronoun"];
    const h = await open({
      initialCloud: {
        [STATE_PATH]: JSON.stringify({
          ...emptyState,
          eventIds: Array.from({ length: 200 }, (_, i) => `old-${i}`),
          evidence: Array.from({ length: 200 }, (_, i) => evidence(skills[i % 6], `2026-12-${10 + (i % 14)}`, i)),
          dismissed: Array.from({ length: 200 }, (_, i) => `entry:2026-11-01|tense|bad ${i}|good ${i}`),
          tracks: skills.map((skill) => ({ skill, box: 1, due: "2026-12-24", last: "2026-12-20", tries: 4, nextVi: "" })),
          attempts: Array.from({ length: 150 }, (_, i) => ({
            id: `a${i}`, date: "2026-12-20", skill: skills[i % 6], kind: "translate", prompt: "Câu cũ", answer: "Old", corrected: "Old", note: "",
            outcome: i % 3 ? "pass" : "fail", prevBox: 0, prevDue: "2026-12-20", gapDays: 8, evidenceId: "", nextVi: "",
          })),
        }),
      },
      aiHandler: () => grade(),
    });
    await goLearn(h);
    await answerAll(h);
    const st = saved(h);
    expect(st.attempts).toHaveLength(150);
    expect(st.evidence).toHaveLength(200);
    expect(st.revision).toBe(6);
    h.dispose();
  }, 120_000); // Counts opcodes, not time: a busy machine can take over 30s.
});
