import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJournalHarness, loadJournalPackage, type HarnessOptions } from "./journal-harness";

function wordsOf(count: number): string {
  return Array.from({ length: count }, (_, i) => `word${i + 1}`).join(" ");
}

describe("Nhật ký (journal) Autolang app", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T04:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("compiles cleanly with zero errors/warnings and renders first frame with zero synchronous cloud/AI calls", async () => {
    const h = createJournalHarness();
    await h.boot(false);

    // First render MUST happen with zero synchronous cloud or AI calls
    expect(h.syncCloudCalls).toEqual([]);
    expect(h.syncAiCalls).toEqual([]);
    expect(h.cloudCalls).toEqual([]);
    expect(h.aiCalls).toEqual([]);

    const firstSchema = h.getSchema();
    expect(firstSchema.root).toBeTruthy();
    expect(JSON.stringify(firstSchema)).toContain("skeleton");
    expect(h.timerIds).toContain("autosave_tick");
    expect(h.timerIds).toContain("clock_tick");
    expect(h.timerIds).not.toContain("review_run");

    // After flushing async, editor is ready
    await h.flushAsync();
    expect(h.syncCloudCalls).toEqual([]);
    expect(h.syncAiCalls).toEqual([]);
    expect(JSON.stringify(h.getSchema())).toContain("Bài viết hôm nay");
    h.dispose();
  });

  it("never puts a screen inside a height-limited scroll pane", async () => {
    // Khung app đã tự cuộn; Scroll chỉ cao 100–900 px nên sẽ cắt mất ô viết.
    const { source } = loadJournalPackage();
    expect(source).not.toMatch(/body\s*=\s*Scroll\(/);
  });

  it("prevents finishing below minWords and saves done before calling AI", async () => {
    const h = createJournalHarness({
      initialCloud: { "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }) },
      aiHandler: () => JSON.stringify({
        score: 7,
        summary: "Bài viết rõ ràng.",
        mistakes: [{ original: "a" }],
      }),
    });
    await h.boot();

    // Too short: 5 words
    await h.dispatch("change", "journal.text", wordsOf(5));
    expect(h.isDirty()).toBe(true);
    const shortBtn = h.findNodes(h.getSchema().root, (n) => n.type === "button" && (n as { label?: string }).label === "Hoàn thành")[0] as { disabled?: boolean };
    expect(shortBtn.disabled).toBe(true);

    // Even if forced, should not mark done or call AI
    await h.dispatch("click", "journal.complete", "");
    expect(h.aiCalls.length).toBe(0);

    // Reach minimum words (20)
    await h.dispatch("change", "journal.text", wordsOf(20));
    await h.clickButtonByLabel("Hoàn thành");

    // Verify done was already saved to cloud BEFORE AI was invoked
    expect(h.aiCalls.length).toBe(1);
    const savedBeforeAi = h.aiCalls[0].cloudSnapshot.get("entries/2026/2026-12-24.json");
    expect(savedBeforeAi).toBeDefined();
    expect(JSON.parse(savedBeforeAi!.content).status).toBe("done");

    // Verify integer score and missing fields normalized properly
    const finalEntry = JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content);
    expect(finalEntry.status).toBe("done");
    expect(finalEntry.review.score).toBe(7);
    expect(finalEntry.review.summary).toBe("Bài viết rõ ràng.");
    expect(finalEntry.review.mistakes[0]).toEqual({ original: "a", corrected: "", explanation: "", skill: null });
    expect(finalEntry.review.style).toEqual([]);
    expect(finalEntry.review.synonyms).toEqual([]);
    h.dispose();
  });

  it("keeps entry done and text intact on AI failure, and retries with a single AI call", async () => {
    const h = createJournalHarness({
      initialCloud: { "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }) },
      aiHandler: () => {
        throw new Error("AI_TIMEOUT: timed out");
      },
    });
    await h.boot();

    const text = wordsOf(22);
    await h.dispatch("change", "journal.text", text);
    await h.clickButtonByLabel("Hoàn thành");

    expect(h.aiCalls.length).toBe(1);
    const afterFail = JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content);
    expect(afterFail.status).toBe("done");
    expect(afterFail.text).toBe(text);
    expect(JSON.stringify(h.getSchema())).toContain("Hết thời gian chờ");

    // Retry with working AI -> exactly 1 more call
    h.setAiHandler(() => JSON.stringify({ score: 8.5, summary: "Đã nhận xét lại" }));
    await h.clickButtonByLabel("Nhận xét lại");
    expect(h.aiCalls.length).toBe(2);
    const afterRetry = JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content);
    expect(afterRetry.review.score).toBe(8.5);
    expect(afterRetry.review.summary).toBe("Đã nhận xét lại");
    h.dispose();
  });

  it("shows review loading state before answer and keeps other screens usable", async () => {
    const doneEntry = JSON.stringify({
      date: "2026-12-24",
      topic: "Xong",
      text: wordsOf(22),
      words: 22,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-24 09:00",
      completedAt: "2026-12-24 09:00",
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: { "entries/2026/2026-12-24.json": doneEntry },
      aiHandler: () => JSON.stringify({ score: 8, summary: "Tốt lắm" }),
    });
    await h.boot();

    // Start review without flushing async yet
    await h.clickButtonByLabel("Nhận xét lại", false);
    expect(h.aiCalls.length).toBe(0);
    const loadingJson = JSON.stringify(h.getSchema());
    expect(loadingJson).toContain("Đang nhận xét");
    expect(loadingJson).toContain("skeleton");

    const retryBtn = h.findNodes(h.getSchema().root, (n) => n.type === "button" && (n as { label?: string }).label === "Nhận xét lại")[0] as { disabled?: boolean; loading?: boolean };
    expect(retryBtn.disabled).toBe(true);
    expect(retryBtn.loading).toBe(true);

    // Other screens remain immediately usable while review runs
    await h.dispatch("click", "journal.nav", "settings", false);
    expect(JSON.stringify(h.getSchema())).toContain("Mục tiêu hằng ngày");

    // Second click while running does nothing
    await h.dispatch("click", "journal.nav", "today", false);
    await h.dispatch("click", "journal.retryReview", "", false);

    // Now flush async -> exactly 1 AI call completes
    await h.flushAsync();
    expect(h.aiCalls.length).toBe(1);
    expect(JSON.stringify(h.getSchema())).toContain("Tốt lắm");
    h.dispose();
  });

  it("uses server clock even when device clock is off by a day", async () => {
    vi.setSystemTime(new Date("2026-12-23T04:00:00.000Z"));
    const h = createJournalHarness({
      serverClockUtc: "2026-12-24T04:00:00.000Z",
    });
    await h.boot();
    expect(JSON.stringify(h.getSchema())).toContain("24/12/2026");
    h.dispose();
  });

  it("never overwrites an unreadable cloud file", async () => {
    const original = JSON.stringify({
      date: "2026-12-24",
      topic: "Gốc",
      text: "Quan trọng không được ghi đè",
      words: 6,
      minWords: 80,
      status: "draft",
      revision: 3,
      updatedAt: "2026-12-24 09:00",
      completedAt: null,
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: { "entries/2026/2026-12-24.json": original },
      cloudReadErrorPaths: new Set(["entries/2026/2026-12-24.json"]),
    });
    await h.boot();

    await h.dispatch("change", "journal.text", "Nội dung mới gõ");
    await h.dispatch("click", "journal.save", "");

    expect(h.cloud.get("entries/2026/2026-12-24.json")!.content).toBe(original);
    expect(h.data.has("draft-2026-12-24.json")).toBe(true);
    h.dispose();
  });

  it("detects revision conflict and keeps local draft with revision+1 when chosen", async () => {
    const v1 = JSON.stringify({
      date: "2026-12-24",
      topic: "T1",
      text: "Bản ban đầu",
      words: 3,
      minWords: 80,
      status: "draft",
      revision: 1,
      updatedAt: "2026-12-24 09:00",
      completedAt: null,
      review: null,
      reviewStale: false,
    });
    const v2 = JSON.stringify({
      date: "2026-12-24",
      topic: "T2",
      text: "Bản sửa ở nơi khác",
      words: 5,
      minWords: 80,
      status: "draft",
      revision: 2,
      updatedAt: "2026-12-24 09:30",
      completedAt: null,
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({ initialCloud: { "entries/2026/2026-12-24.json": v1 } });
    await h.boot();

    await h.dispatch("change", "journal.text", "Bản đang viết của tôi");
    h.cloud.set("entries/2026/2026-12-24.json", { content: v2, updatedAt: "2026-12-24T04:00:00.000Z" });

    await h.clickButtonByLabel("Lưu");
    const jsonText = JSON.stringify(h.getSchema());
    expect(jsonText).toContain("Dùng bản trên đám mây");
    expect(jsonText).toContain("Giữ bản đang viết");
    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).revision).toBe(2);

    await h.clickButtonByLabel("Giữ bản đang viết");
    const saved = JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content);
    expect(saved.revision).toBe(3);
    expect(saved.text).toBe("Bản đang viết của tôi");
    h.dispose();
  });

  it("keeps text typed during an in-flight save dirty and saves it next", async () => {
    const h = createJournalHarness();
    await h.boot();

    await h.dispatch("change", "journal.text", "Bản thứ nhất");
    await h.clickButtonByLabel("Lưu", false);

    // Type while the save is still in flight
    await h.dispatch("change", "journal.text", "Bản thứ hai gõ lúc đang lưu", false);
    expect(h.isDirty()).toBe(true);
    expect(JSON.stringify(h.getSchema())).toContain("Đang lưu");

    // Let first save finish -> must still be dirty because text changed during save
    await h.flushAsync();
    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).text).toBe("Bản thứ nhất");
    expect(h.isDirty()).toBe(true);
    expect(JSON.stringify(h.getSchema())).toContain("Có thay đổi mới chưa lưu");

    // Next save writes the newer text
    await h.clickButtonByLabel("Lưu");
    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).text).toBe("Bản thứ hai gõ lúc đang lưu");
    expect(h.isDirty()).toBe(false);
    h.dispose();
  });

  it("stores review for day A on A only when arriving after switching to day B", async () => {
    const dayA = JSON.stringify({
      date: "2026-12-20",
      topic: "Ngày A",
      text: wordsOf(22),
      words: 22,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-20 09:00",
      completedAt: "2026-12-20 09:00",
      review: null,
      reviewStale: false,
    });
    const dayB = JSON.stringify({
      date: "2026-12-21",
      topic: "Ngày B",
      text: wordsOf(22),
      words: 22,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-21 09:00",
      completedAt: "2026-12-21 09:00",
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: {
        "entries/2026/2026-12-20.json": dayA,
        "entries/2026/2026-12-21.json": dayB,
        "index.json": "[]",
      },
      aiHandler: () => JSON.stringify({ score: 8.0, summary: "Nhận xét của ngày A" }),
    });
    await h.boot();

    await h.dispatch("click", "journal.nav", "calendar");
    await h.dispatch("click", "journal.calendar", "2026-12-20");

    // Start review for day A without flushing
    await h.clickButtonByLabel("Nhận xét lại", false);
    // Immediately switch to day B before AI replies
    await h.dispatch("click", "journal.calendar", "2026-12-21", false);

    // Now flush everything
    await h.flushAsync();

    // Review must be saved on day A ONLY, NOT day B
    const savedA = JSON.parse(h.cloud.get("entries/2026/2026-12-20.json")!.content);
    const savedB = JSON.parse(h.cloud.get("entries/2026/2026-12-21.json")!.content);
    expect(savedA.review?.summary).toBe("Nhận xét của ngày A");
    expect(savedB.review).toBeNull();
    h.dispose();
  });

  it("ignores stale day-load answer when user selects another day quickly", async () => {
    const day1 = JSON.stringify({
      date: "2026-12-18",
      topic: "Cũ 18",
      text: "Nội dung ngày 18",
      words: 4,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-18 09:00",
      completedAt: "2026-12-18 09:00",
      review: null,
      reviewStale: false,
    });
    const day2 = JSON.stringify({
      date: "2026-12-19",
      topic: "Mới 19",
      text: "Nội dung ngày 19",
      words: 4,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-19 09:00",
      completedAt: "2026-12-19 09:00",
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: {
        "entries/2026/2026-12-18.json": day1,
        "entries/2026/2026-12-19.json": day2,
        "index.json": "[]",
      },
    });
    await h.boot();

    await h.dispatch("click", "journal.nav", "calendar");
    await h.dispatch("click", "journal.calendar", "2026-12-18", false);
    await h.dispatch("click", "journal.calendar", "2026-12-19", false);
    await h.flushAsync();

    const schemaJson = JSON.stringify(h.getSchema());
    expect(schemaJson).toContain("Nội dung ngày 19");
    expect(schemaJson).not.toContain("Nội dung ngày 18");
    h.dispose();
  });

  it("keeps local draft when closing with a pending save", async () => {
    const h = createJournalHarness();
    await h.boot();

    await h.dispatch("change", "journal.text", "Nội dung trước khi đóng");
    await h.clickButtonByLabel("Lưu", false);

    // Local draft is already saved synchronously before async write finishes
    expect(h.data.has("draft-2026-12-24.json")).toBe(true);
    expect(JSON.parse(h.data.get("draft-2026-12-24.json")!).text).toBe("Nội dung trước khi đóng");
    await h.asyncHost.shutdown();
    h.dispose();
  });

  it("writes today's entry in the Editor, and never applies a result that comes back after midnight", async () => {
    const h = createJournalHarness();
    await h.boot();
    const node = (id: string) => h.findNodes(h.getSchema().root, (item) => (item as { id?: string }).id === id)[0];
    await h.dispatch("change", "journal.text", "Bản nháp");

    await h.dispatch("click", "journal.writeInEditor");
    expect(h.intents).toHaveLength(1);
    expect(JSON.parse(h.intents[0].data)).toMatchObject({ text: "Bản nháp", minWords: 80 });
    expect(node("journal.text")).toMatchObject({ readOnly: true });
    await h.settleIntent({ ok: true, text: "Viết từ Editor", error: "", code: "" });
    expect(node("journal.text")).toMatchObject({ value: "Viết từ Editor" });
    expect(node("journal.text")).not.toHaveProperty("readOnly", true);

    await h.dispatch("click", "journal.writeInEditor");
    await h.settleIntent({ ok: false, text: "", error: "Đã huỷ", code: "CANCELLED" });
    expect(node("journal.text")).toMatchObject({ value: "Viết từ Editor" });
    expect(node("journal.text")).not.toHaveProperty("readOnly", true);

    await h.dispatch("click", "journal.writeInEditor");
    h.setServerClockUtc("2026-12-25T00:05:00.000Z");
    await h.fireTimer("clock_tick");
    await h.settleIntent({ ok: true, text: "Viết quá giờ", error: "", code: "" });
    expect(node("journal.text")).toMatchObject({ value: "" });
    expect(node("journal.late")).toMatchObject({ value: "Viết quá giờ" });
    expect(JSON.stringify([...h.cloud.values()])).not.toContain("Viết quá giờ");
    expect(h.data.has("late.json")).toBe(true);

    await h.dispatch("click", "journal.dismissLate");
    expect(h.data.has("late.json")).toBe(false);
    h.dispose();
  });

  it("handles midnight rollover without mixing yesterday's text into today", async () => {
    const h = createJournalHarness();
    await h.boot();

    await h.dispatch("change", "journal.text", "Nội dung ngày 24");
    h.setServerClockUtc("2026-12-25T00:05:00.000Z");
    await h.fireTimer("clock_tick");

    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).text).toBe("Nội dung ngày 24");
    expect(JSON.stringify(h.getSchema())).toContain("25/12/2026");
    expect(h.cloud.has("entries/2026/2026-12-25.json")).toBe(false);
    h.dispose();
  });

  it("uploads offline draft of a past day on next start", async () => {
    const pastDraft = JSON.stringify({
      date: "2026-12-22",
      topic: "Quá khứ",
      text: "Bản nháp cũ chưa đồng bộ",
      baseRevision: 0,
      pending: true,
      updatedAt: "2026-12-22 20:00",
    });
    const h = createJournalHarness({
      initialData: { "draft-2026-12-22.json": pastDraft },
    });
    await h.boot();

    const uploaded = JSON.parse(h.cloud.get("entries/2026/2026-12-22.json")!.content);
    expect(uploaded.date).toBe("2026-12-22");
    expect(uploaded.text).toBe("Bản nháp cũ chưa đồng bộ");
    expect(h.data.has("draft-2026-12-22.json")).toBe(false);
    h.dispose();
  });

  it("rebuilds missing index.json from cloud entries", async () => {
    const pastEntry = JSON.stringify({
      date: "2026-12-20",
      topic: "Cũ",
      text: wordsOf(25),
      words: 25,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-20 12:00",
      completedAt: "2026-12-20 12:00",
      review: {
        score: 7.0,
        summary: "OK",
        mistakes: [],
        style: [],
        rewritten: "",
        structuresUsed: ["although"],
        structuresToTry: [],
        synonyms: [],
      },
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: { "entries/2026/2026-12-20.json": pastEntry },
    });
    await h.boot();

    expect(h.cloud.has("index.json")).toBe(true);
    const rebuilt = JSON.parse(h.cloud.get("index.json")!.content);
    expect(rebuilt.length).toBe(1);
    expect(rebuilt[0].date).toBe("2026-12-20");
    expect(rebuilt[0].status).toBe("done");
    h.dispose();
  });

  it("opens past day as read-only and supports Viết tiếp for today's done entry", async () => {
    const todayDone = JSON.stringify({
      date: "2026-12-24",
      topic: "Hôm nay",
      text: wordsOf(22),
      words: 22,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-24 09:00",
      completedAt: "2026-12-24 09:00",
      review: {
        score: 6.5,
        summary: "Ổn",
        mistakes: [],
        style: [],
        rewritten: "",
        structuresUsed: [],
        structuresToTry: [],
        synonyms: [],
      },
      reviewStale: false,
    });
    const pastDone = JSON.stringify({
      date: "2026-12-21",
      topic: "Ngày cũ",
      text: "Bài đã khóa",
      words: 3,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-21 10:00",
      completedAt: "2026-12-21 10:00",
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: {
        "entries/2026/2026-12-24.json": todayDone,
        "entries/2026/2026-12-21.json": pastDone,
      },
    });
    await h.boot();

    await h.clickButtonByLabel("Viết tiếp");
    const reopened = JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content);
    expect(reopened.status).toBe("draft");
    expect(reopened.reviewStale).toBe(true);

    await h.dispatch("click", "journal.nav", "calendar");
    await h.dispatch("click", "journal.calendar", "2026-12-21");
    const pastJson = JSON.stringify(h.getSchema());
    expect(pastJson).toContain("Chỉ đọc");
    expect(pastJson).not.toContain("Viết tiếp");
    h.dispose();
  });

  it("makes zero cloud calls on idle autosave_tick", async () => {
    const h = createJournalHarness();
    await h.boot();

    h.cloudCalls.length = 0;
    await h.fireTimer("autosave_tick");
    expect(h.cloudCalls.length).toBe(0);
    h.dispose();
  });

  it("keeps last known drift when server clock sync fails", async () => {
    vi.setSystemTime(new Date("2026-12-23T04:00:00.000Z"));
    const h = createJournalHarness({
      serverClockUtc: "2026-12-24T04:00:00.000Z",
    });
    await h.boot();
    expect(JSON.stringify(h.getSchema())).toContain("24/12/2026");

    h.setClockUnavailable(true);
    await h.fireTimer("clock_tick");
    expect(JSON.stringify(h.getSchema())).toContain("24/12/2026");
    h.dispose();
  });

  it("stops save and complete on rollover without writing old text to the new day", async () => {
    const h = createJournalHarness({
      initialCloud: { "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }) },
    });
    await h.boot();

    const yesterdayText = wordsOf(22);
    await h.dispatch("change", "journal.text", yesterdayText);

    vi.setSystemTime(new Date("2026-12-25T00:10:00.000Z"));
    await h.clickButtonByLabel("Lưu");

    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).text).toBe(yesterdayText);
    expect(h.cloud.has("entries/2026/2026-12-25.json")).toBe(false);
    expect(JSON.stringify(h.getSchema())).toContain("Đã sang ngày mới, bài hôm qua đã khóa.");
    expect(h.aiCalls.length).toBe(0);

    const text25 = wordsOf(22);
    await h.dispatch("change", "journal.text", text25);
    h.setServerClockUtc("2026-12-26T00:10:00.000Z");
    await h.clickButtonByLabel("Hoàn thành");

    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-25.json")!.content).text).toBe(text25);
    expect(h.cloud.has("entries/2026/2026-12-26.json")).toBe(false);
    expect(JSON.stringify(h.getSchema())).toContain("Đã sang ngày mới, bài hôm qua đã khóa.");
    expect(h.aiCalls.length).toBe(0);
    h.dispose();
  });

  it("keeps a reopened done day as done after midnight when word count meets minWords", async () => {
    const doneEntry = JSON.stringify({
      date: "2026-12-24",
      topic: "Hôm nay",
      text: wordsOf(22),
      words: 22,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-24 09:00",
      completedAt: "2026-12-24 09:00",
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: { "entries/2026/2026-12-24.json": doneEntry },
    });
    await h.boot();

    await h.clickButtonByLabel("Viết tiếp");
    await h.dispatch("change", "journal.text", wordsOf(25));

    h.setServerClockUtc("2026-12-25T00:05:00.000Z");
    await h.fireTimer("clock_tick");

    const frozen = JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content);
    expect(frozen.status).toBe("done");
    expect(frozen.text).toBe(wordsOf(25));
    h.dispose();
  });

  it("keeps cloud review and marks reviewStale when uploading a matching-revision past draft", async () => {
    const cloudReview = {
      score: 7.5,
      summary: "Bài cũ tốt",
      mistakes: [],
      style: [],
      rewritten: "",
      structuresUsed: ["although"],
      structuresToTry: [],
      synonyms: [],
    };
    const pastCloud = JSON.stringify({
      date: "2026-12-22",
      topic: "Cũ",
      text: wordsOf(22),
      words: 22,
      minWords: 20,
      status: "done",
      revision: 2,
      updatedAt: "2026-12-22 10:00",
      completedAt: "2026-12-22 10:00",
      review: cloudReview,
      reviewStale: false,
    });
    const pastDraft = JSON.stringify({
      date: "2026-12-22",
      topic: "Cũ sửa",
      text: wordsOf(24),
      baseRevision: 2,
      pending: true,
      updatedAt: "2026-12-22 20:00",
    });
    const existingIndex = JSON.stringify([
      { date: "2026-12-20", status: "done", words: 30, structuresUsed: [], score: 6.5 },
    ]);
    const h = createJournalHarness({
      initialCloud: {
        "entries/2026/2026-12-22.json": pastCloud,
        "index.json": existingIndex,
      },
      initialData: { "draft-2026-12-22.json": pastDraft },
    });
    await h.boot();

    const updated = JSON.parse(h.cloud.get("entries/2026/2026-12-22.json")!.content);
    expect(updated.text).toBe(wordsOf(24));
    expect(updated.review).toEqual(cloudReview);
    expect(updated.reviewStale).toBe(true);
    expect(updated.status).toBe("done");
    expect(h.data.has("draft-2026-12-22.json")).toBe(false);

    const indexAfter = JSON.parse(h.cloud.get("index.json")!.content);
    expect(indexAfter.map((x: { date: string }) => x.date)).toEqual(["2026-12-20", "2026-12-22"]);
    h.dispose();
  });

  it("handles past draft conflict showing both versions and both resolution buttons", async () => {
    const cloudEntry = JSON.stringify({
      date: "2026-12-22",
      topic: "Đám mây",
      text: "Bản trên đám mây ngày 22",
      words: 6,
      minWords: 20,
      status: "draft",
      revision: 3,
      updatedAt: "2026-12-22 18:00",
      completedAt: null,
      review: null,
      reviewStale: false,
    });
    const draftEntry = JSON.stringify({
      date: "2026-12-22",
      topic: "Thiết bị",
      text: "Bản trên thiết bị ngày 22",
      baseRevision: 1,
      pending: true,
      updatedAt: "2026-12-22 19:00",
    });

    const h1 = createJournalHarness({
      initialCloud: {
        "entries/2026/2026-12-22.json": cloudEntry,
        "index.json": "[]",
      },
      initialData: { "draft-2026-12-22.json": draftEntry },
    });
    await h1.boot();

    expect(JSON.stringify(h1.getSchema())).toContain("22/12/2026");
    expect(h1.data.has("draft-2026-12-22.json")).toBe(true);

    await h1.dispatch("click", "journal.nav", "calendar");
    await h1.dispatch("click", "journal.calendar", "2026-12-22");
    const conflictJson = JSON.stringify(h1.getSchema());
    expect(conflictJson).toContain("Bản trên đám mây ngày 22");
    expect(conflictJson).toContain("Bản trên thiết bị ngày 22");

    await h1.clickButtonByLabel("Dùng bản trên đám mây");
    expect(h1.data.has("draft-2026-12-22.json")).toBe(false);
    expect(JSON.parse(h1.cloud.get("entries/2026/2026-12-22.json")!.content).text).toBe("Bản trên đám mây ngày 22");
    h1.dispose();

    const h2 = createJournalHarness({
      initialCloud: {
        "entries/2026/2026-12-22.json": cloudEntry,
        "index.json": "[]",
      },
      initialData: { "draft-2026-12-22.json": draftEntry },
    });
    await h2.boot();
    await h2.dispatch("click", "journal.nav", "calendar");
    await h2.dispatch("click", "journal.calendar", "2026-12-22");
    await h2.clickButtonByLabel("Giữ bản trên thiết bị");

    const saved = JSON.parse(h2.cloud.get("entries/2026/2026-12-22.json")!.content);
    expect(saved.revision).toBe(4);
    expect(saved.text).toBe("Bản trên thiết bị ngày 22");
    expect(h2.data.has("draft-2026-12-22.json")).toBe(false);
    h2.dispose();
  });

  it("merges index.json when changed by another device before saving", async () => {
    const initialIndex = JSON.stringify([
      { date: "2026-12-20", status: "done", words: 20, structuresUsed: [], score: 6.0 },
    ]);
    const h = createJournalHarness({
      initialCloud: { "index.json": initialIndex },
    });
    await h.boot();

    const updatedIndex = JSON.stringify([
      { date: "2026-12-20", status: "done", words: 20, structuresUsed: [], score: 6.0 },
      { date: "2026-12-21", status: "done", words: 30, structuresUsed: [], score: 7.0 },
    ]);
    h.cloud.set("index.json", { content: updatedIndex, updatedAt: "2026-12-24T04:00:00.000Z" });

    await h.dispatch("change", "journal.text", "Bài viết ngày 24");
    await h.clickButtonByLabel("Lưu");

    const merged = JSON.parse(h.cloud.get("index.json")!.content);
    expect(merged.map((x: { date: string }) => x.date)).toEqual(["2026-12-20", "2026-12-21", "2026-12-24"]);
    h.dispose();
  });

  it("does not save index.json on rebuild when a file is unreadable", async () => {
    const files: Record<string, string> = {};
    for (let d = 1; d <= 12; d++) {
      const dateStr = `2026-11-${String(d).padStart(2, "0")}`;
      files[`entries/2026/${dateStr}.json`] = JSON.stringify({
        date: dateStr,
        topic: "",
        text: "Nội dung",
        words: 2,
        minWords: 20,
        status: "draft",
        revision: 1,
        updatedAt: `${dateStr} 10:00`,
        completedAt: null,
        review: null,
        reviewStale: false,
      });
    }

    const h = createJournalHarness({
      initialCloud: files,
      cloudReadErrorPaths: new Set(["entries/2026/2026-11-01.json"]),
    });
    await h.boot();

    expect(h.cloud.has("index.json")).toBe(false);
    await h.dispatch("click", "journal.nav", "settings");
    expect(JSON.stringify(h.getSchema())).toContain("1 tệp không đọc được");
    h.dispose();
  });

  it("shows a second conflict when cloud moves again on Giữ bản đang viết", async () => {
    const makeEntry = (rev: number, text: string) =>
      JSON.stringify({
        date: "2026-12-24",
        topic: "T",
        text,
        words: 3,
        minWords: 80,
        status: "draft",
        revision: rev,
        updatedAt: "2026-12-24 09:00",
        completedAt: null,
        review: null,
        reviewStale: false,
      });

    const h = createJournalHarness({
      initialCloud: { "entries/2026/2026-12-24.json": makeEntry(1, "Bản 1") },
    });
    await h.boot();

    await h.dispatch("change", "journal.text", "Bản cục bộ");
    h.cloud.set("entries/2026/2026-12-24.json", { content: makeEntry(2, "Bản 2"), updatedAt: "2026-12-24T04:00:00.000Z" });
    await h.clickButtonByLabel("Lưu");
    expect(JSON.stringify(h.getSchema())).toContain("phiên bản 2");

    h.cloud.set("entries/2026/2026-12-24.json", { content: makeEntry(3, "Bản 3"), updatedAt: "2026-12-24T04:05:00.000Z" });
    await h.clickButtonByLabel("Giữ bản đang viết");

    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).revision).toBe(3);
    expect(JSON.stringify(h.getSchema())).toContain("phiên bản 3");

    await h.clickButtonByLabel("Giữ bản đang viết");
    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).revision).toBe(4);
    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).text).toBe("Bản cục bộ");
    h.dispose();
  });

  it("keeps typed text on retry read even if OsData draft write failed", async () => {
    const cloudEntry = JSON.stringify({
      date: "2026-12-24",
      topic: "Đám mây",
      text: "Bản trên đám mây",
      words: 4,
      minWords: 80,
      status: "draft",
      revision: 1,
      updatedAt: "2026-12-24 09:00",
      completedAt: null,
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: { "entries/2026/2026-12-24.json": cloudEntry },
      cloudReadErrorPaths: new Set(["entries/2026/2026-12-24.json"]),
      dataWriteErrorPaths: new Set(["draft-2026-12-24.json"]),
    });
    await h.boot();

    await h.dispatch("change", "journal.text", "Chữ đã gõ trong bộ nhớ");
    expect(JSON.stringify(h.getSchema())).toContain("Không lưu được bản nháp trên thiết bị, hãy bấm Lưu.");

    h.readErrorPaths.clear();
    await h.clickButtonByLabel("Thử lại");
    const json = JSON.stringify(h.getSchema());
    expect(json).toContain("Chữ đã gõ trong bộ nhớ");
    expect(json).toContain("Giữ bản đang viết");
    h.dispose();
  });

  it("retries failed review save on autosave without calling AI a second time", async () => {
    const doneEntry = JSON.stringify({
      date: "2026-12-24",
      topic: "Xong",
      text: wordsOf(22),
      words: 22,
      minWords: 20,
      status: "done",
      revision: 1,
      updatedAt: "2026-12-24 09:00",
      completedAt: "2026-12-24 09:00",
      review: null,
      reviewStale: false,
    });
    const h = createJournalHarness({
      initialCloud: { "entries/2026/2026-12-24.json": doneEntry },
      aiHandler: () => JSON.stringify({ score: 7.5, summary: "Nhận xét đã giữ" }),
      cloudWriteErrorPaths: new Set(["entries/2026/2026-12-24.json"]),
    });
    await h.boot();

    await h.clickButtonByLabel("Nhận xét lại");
    expect(h.aiCalls.length).toBe(1);
    expect(JSON.stringify(h.getSchema())).toContain("chưa lưu được lên đám mây");
    expect(JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content).review).toBeNull();

    h.writeErrorPaths.clear();
    await h.fireTimer("autosave_tick");
    expect(h.aiCalls.length).toBe(1);
    const saved = JSON.parse(h.cloud.get("entries/2026/2026-12-24.json")!.content);
    expect(saved.review.summary).toBe("Nhận xét đã giữ");
    h.dispose();
  });

  it("loads reminder off/on with Vietnam time from nextRunAt when opening settings", async () => {
    const hOff = createJournalHarness({
      schedulerListHandler: () => "[]",
    });
    await hOff.boot();
    await hOff.dispatch("click", "journal.nav", "settings");
    expect(hOff.schedulerCalls.some((c) => c.op === "list" && c.script === "remindJournal")).toBe(true);
    const swOff = hOff.findNodes(hOff.getSchema().root, (n) => n.id === "journal.remind.enabled")[0] as { checked?: boolean };
    expect(swOff.checked).toBe(false);
    hOff.dispose();

    const hOn = createJournalHarness({
      // 2026-12-24T13:30:00Z = 20:30 Vietnam time (UTC+7)
      schedulerListHandler: () => JSON.stringify([
        { taskName: "daily", enabled: true, nextRunAt: "2026-12-24T13:30:00Z" },
      ]),
    });
    await hOn.boot();
    await hOn.dispatch("click", "journal.nav", "settings");
    const swOn = hOn.findNodes(hOn.getSchema().root, (n) => n.id === "journal.remind.enabled")[0] as { checked?: boolean };
    const tpOn = hOn.findNodes(hOn.getSchema().root, (n) => n.id === "journal.remind.time")[0] as { value?: string };
    expect(swOn.checked).toBe(true);
    expect(tpOn.value).toBe("20:30");
    hOn.dispose();
  });

  it("saves reminder on with cron, Asia/Ho_Chi_Minh timezone, autoDelete=false, and re-enables disabled task", async () => {
    const h = createJournalHarness({
      schedulerListHandler: () => JSON.stringify([
        { taskName: "daily", enabled: false, nextRunAt: "2026-12-24T13:00:00Z" },
      ]),
    });
    await h.boot();
    await h.dispatch("click", "journal.nav", "settings");

    await h.dispatch("change", "journal.remind.enabled", "1");
    await h.dispatch("change", "journal.remind.time", "21:15");
    await h.clickButtonByLabel("Lưu lịch nhắc");

    const execCall = h.schedulerCalls.find((c) => c.op === "execute:start");
    expect(execCall).toBeDefined();
    expect(execCall?.script).toBe("remindJournal");
    expect(execCall?.taskName).toBe("daily");
    expect(JSON.parse(execCall?.inputJson ?? "{}")).toEqual({ time: "21:15" });
    expect(JSON.parse(execCall?.triggerJson ?? "{}")).toEqual({
      type: "cron",
      cron: "15 21 * * *",
      timezone: "Asia/Ho_Chi_Minh",
    });
    expect(execCall?.autoDeleteMode).toBe("false");
    expect(h.schedulerCalls.some((c) => c.op === "enable" && c.script === "remindJournal" && c.taskName === "daily")).toBe(true);
    expect(JSON.stringify(h.getSchema())).toContain("Đã bật nhắc lúc 21:15 mỗi ngày.");
    h.dispose();
  });

  it("deletes reminder when turned off and treats FILE_NOT_FOUND as already off", async () => {
    const h = createJournalHarness({
      schedulerListHandler: () => JSON.stringify([
        { taskName: "daily", enabled: true, nextRunAt: "2026-12-24T13:00:00Z" },
      ]),
      schedulerDeleteHandler: () => {
        throw new Error("FILE_NOT_FOUND: daily");
      },
    });
    await h.boot();
    await h.dispatch("click", "journal.nav", "settings");

    await h.dispatch("change", "journal.remind.enabled", "0");
    await h.clickButtonByLabel("Lưu lịch nhắc");
    expect(h.schedulerCalls.some((c) => c.op === "delete" && c.script === "remindJournal" && c.taskName === "daily")).toBe(true);
    expect(JSON.stringify(h.getSchema())).toContain("Đã tắt nhắc.");
    h.dispose();
  });

  it("shows deploy guidance when server reports Schedule not found", async () => {
    const h = createJournalHarness({
      schedulerListHandler: () => "[]",
      schedulerExecuteHandler: () => {
        throw new Error("Không tìm thấy Schedule remindJournal");
      },
    });
    await h.boot();
    await h.dispatch("click", "journal.nav", "settings");

    await h.dispatch("change", "journal.remind.enabled", "1");
    await h.dispatch("change", "journal.remind.time", "20:00");
    await h.clickButtonByLabel("Lưu lịch nhắc");
    const json = JSON.stringify(h.getSchema());
    expect(json).toContain("Lịch nhắc chưa được triển khai");
    expect(json).toContain("Triển khai Schedule lên máy chủ");
    const sw = h.findNodes(h.getSchema().root, (n) => n.id === "journal.remind.enabled")[0] as { checked?: boolean };
    expect(sw.checked).toBe(false);
    h.dispose();
  });

  it("shows error with retry button when list fails and does not claim on or off", async () => {
    const h = createJournalHarness({
      schedulerListHandler: () => {
        throw new Error("NETWORK_ERROR: timeout");
      },
    });
    await h.boot();
    await h.dispatch("click", "journal.nav", "settings");
    const json = JSON.stringify(h.getSchema());
    expect(json).toContain("Chưa đọc được lịch nhắc:");
    expect(json).toContain("Thử lại");
    expect(h.findNodes(h.getSchema().root, (n) => n.id === "journal.remind.enabled")).toHaveLength(0);
    h.dispose();
  });

  it("keeps unsaved edits made while reminder list is loading", async () => {
    const h = createJournalHarness({
      schedulerListHandler: () => JSON.stringify([
        { taskName: "daily", enabled: false, nextRunAt: "2026-12-24T13:00:00Z" },
      ]),
    });
    await h.boot();
    // Open settings without flushing remind-list yet
    await h.dispatch("click", "journal.nav", "settings", false);
    await h.dispatch("change", "journal.remind.enabled", "1", false);
    await h.dispatch("change", "journal.remind.time", "22:45", false);

    // Now flush remind-list response
    await h.flushAsync();
    const sw = h.findNodes(h.getSchema().root, (n) => n.id === "journal.remind.enabled")[0] as { checked?: boolean };
    const tp = h.findNodes(h.getSchema().root, (n) => n.id === "journal.remind.time")[0] as { value?: string };
    expect(sw.checked).toBe(true);
    expect(tp.value).toBe("22:45");
    h.dispose();
  });
});

describe("Bài học tuần (journal)", () => {
  // 2026-12-24 là thứ Năm; tuần bắt đầu thứ Hai 2026-12-21.
  const WEEK = "2026-12-21";
  const LESSON = `lessons/${WEEK}.json`;
  const WRITING = `weekly/${WEEK}.json`;
  const lesson = (over: Record<string, unknown> = {}) => JSON.stringify({
    version: 1, week: WEEK, generatedAt: "2026-12-21T00:00:00Z", title: "Why we sleep",
    summary: "Sleep keeps the brain healthy.", summaryVi: "Ngủ giúp não khỏe.",
    sourceName: "NPR", sourceTitle: "Why we sleep", sourceUrl: "https://www.npr.org/sleep",
    vocabulary: [{ id: "v1", word: "restore", meaning: "phục hồi", example: "Sleep restores energy." }],
    structures: [{ id: "s1", pattern: "Not only ... but also ...", meaning: "không chỉ mà còn", example: "" }],
    prompt: "Describe your sleep habits.", promptVi: "Tả thói quen ngủ.", minWords: 50, nextKeywords: ["sleep"], ...over,
  });
  const writing = (over: Record<string, unknown> = {}) => JSON.stringify({
    version: 1, week: WEEK, text: "cloud text", words: 2, minWords: 50, status: "draft", revision: 3,
    updatedAt: "2026-12-22T10:00:00", completedAt: null, review: null, lessonUse: [], title: "Why we sleep", ...over,
  });
  const open = async (options: HarnessOptions = {}) => {
    const h = createJournalHarness({ ...options, initialCloud: { [LESSON]: lesson(), ...options.initialCloud } });
    await h.boot();
    await h.dispatch("click", "journal.nav", "weekly");
    return h;
  };
  type Harness = Awaited<ReturnType<typeof open>>;
  const screen = (h: Harness) => JSON.stringify(h.getSchema());
  const node = (h: Harness, id: string) =>
    h.findNodes(h.getSchema().root, (n) => n.id === id)[0] as unknown as Record<string, unknown> | undefined;
  const saved = (h: Harness, path = WRITING) => JSON.parse(h.cloud.get(path)!.content);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T04:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the lesson with its real source, and says so when the topic is not from the web", async () => {
    const h = await open();
    expect(screen(h)).toContain("https://www.npr.org/sleep");
    expect(screen(h)).toContain("restore");
    expect(screen(h)).not.toContain("Không lấy từ mạng");
    h.dispose();

    const offline = await open({ initialCloud: { [LESSON]: lesson({ sourceUrl: "", sourceName: "" }) } });
    expect(screen(offline)).toContain("Không lấy từ mạng");
    expect(screen(offline)).not.toContain("Đọc bài gốc");
    offline.dispose();
  });

  it("submits only with enough words, then grades and verifies lesson use against the text", async () => {
    const h = await open({
      aiHandler: () => JSON.stringify({
        score: 6.5, summary: "Khá tốt",
        lessonUse: [
          { id: "v1", used: true, correct: true, evidence: "restore", note: "Đúng" },
          { id: "s1", used: true, correct: true, evidence: "not only fast but also cheap", note: "" },
        ],
      }),
    });
    await h.dispatch("change", "journal.weekly.text", wordsOf(10));
    expect(node(h, "journal.weekly.submit")?.disabled).toBe(true);

    await h.dispatch("change", "journal.weekly.text", `restore ${wordsOf(60)}`);
    await h.dispatch("click", "journal.weekly.submit");
    expect(h.aiCalls).toHaveLength(1);
    expect(JSON.parse(h.aiCalls[0].cloudSnapshot.get(WRITING)!.content).status).toBe("done");
    const result = saved(h);
    expect(result.review.score).toBe(6.5);
    expect(result.lessonUse).toEqual([
      expect.objectContaining({ id: "v1", used: true, correct: true }),
      expect.objectContaining({ id: "s1", used: false, correct: false }),
    ]);
    expect(node(h, "journal.weekly.text")?.readOnly).toBe(true);
    expect(node(h, "journal.weekly.submit")).toBeUndefined();
    expect(h.cloud.has("entries/2026/2026-12-24.json")).toBe(false);
    h.dispose();
  });

  it("keeps the submitted text and allows a retry when grading fails", async () => {
    const h = await open({ aiHandler: () => { throw new Error("AI_UNAVAILABLE: down"); } });
    await h.dispatch("change", "journal.weekly.text", wordsOf(60));
    await h.dispatch("click", "journal.weekly.submit");
    expect(saved(h)).toMatchObject({ status: "done", text: wordsOf(60), review: null });
    h.setAiHandler(() => JSON.stringify({ score: 5, summary: "Ổn" }));
    await h.clickButtonByLabel("Nhận xét lại");
    expect(saved(h).review.score).toBe(5);
    h.dispose();
  });

  it("locks the week after Sunday and refuses a submit that crosses midnight", async () => {
    const h = await open();
    await h.dispatch("change", "journal.weekly.text", wordsOf(60));
    // The app counts days in the device time zone, so use local midnight (CI runs in UTC).
    const monday = new Date(2026, 11, 28, 0, 0, 30);
    vi.setSystemTime(monday);
    h.setServerClockUtc(monday.toISOString());
    await h.dispatch("click", "journal.weekly.submit");
    expect(h.aiCalls).toHaveLength(0);
    expect(saved(h)).toMatchObject({ status: "draft", text: wordsOf(60) });
    expect(screen(h)).toContain("Tuần này chưa có bài học");
    await h.dispatch("click", "journal.weekly.history");
    expect(screen(h)).toContain("Bỏ lỡ");
    await h.dispatch("click", `journal.weekly.open.${WEEK}`);
    expect(screen(h)).toContain("Tuần này đã khóa");
    expect(node(h, "journal.weekly.write")).toBeUndefined();
    await h.dispatch("change", "journal.weekly.text", "late");
    expect(saved(h).text).toBe(wordsOf(60));
    h.dispose();
  });

  it("autosaves, restores a local draft, and never overwrites a newer cloud copy silently", async () => {
    const h = await open({ initialCloud: { [WRITING]: writing() } });
    await h.dispatch("change", "journal.weekly.text", "my text");
    h.cloud.set(WRITING, { content: writing({ text: "other device", revision: 4 }), updatedAt: "2026-12-24T04:00:00.000Z" });
    await h.fireTimer("autosave_tick");
    expect(saved(h).text).toBe("other device");
    expect(screen(h)).toContain("Có hai bản khác nhau");
    await h.dispatch("click", "journal.weekly.keepMine");
    expect(saved(h)).toMatchObject({ text: "my text", revision: 5 });
    expect(h.data.has(`weekly-draft-${WEEK}.json`)).toBe(false);
    h.dispose();

    const again = await open({
      initialCloud: { [WRITING]: writing() },
      initialData: {
        [`weekly-draft-${WEEK}.json`]: JSON.stringify({ date: WEEK, topic: "", text: "offline text", baseRevision: 3, pending: true, updatedAt: "" }),
      },
    });
    expect(node(again, "journal.weekly.text")?.value).toBe("offline text");
    expect(screen(again)).not.toContain("Có hai bản khác nhau");
    again.dispose();
  });

  it("keeps unsaved text when the week is reopened before the save finishes", async () => {
    const h = await open();
    await h.dispatch("click", "journal.weekly.history");
    await h.dispatch("change", "journal.weekly.text", "half written", false);
    await h.fireTimer("autosave_tick", false);
    await h.dispatch("click", "journal.nav", "weekly", false);
    await h.flushAsync();
    expect(node(h, "journal.weekly.text")?.value).toBe("half written");
    expect(saved(h).text).toBe("half written");
    h.dispose();
  });

  it("offers this week's lesson on the Today screen until it is submitted, and finds a late lesson on focus", async () => {
    const h = createJournalHarness();
    await h.boot();
    expect(node(h, "journal.weekly.hint")).toBeUndefined();
    h.cloud.set(LESSON, { content: lesson(), updatedAt: "2026-12-24T04:00:00.000Z" });
    await h.dispatch("focus", "");
    await h.dispatch("click", "journal.weekly.hint");
    expect(node(h, "journal.weekly.submit")).toBeDefined();
    h.dispose();

    const done = createJournalHarness({ initialCloud: { [LESSON]: lesson(), [WRITING]: writing({ status: "done" }) } });
    await done.boot();
    expect(node(done, "journal.weekly.hint")).toBeUndefined();
    done.dispose();
  });

  it("writes through the Editor", async () => {
    const h = await open();
    await h.dispatch("click", "journal.weekly.write");
    expect(JSON.parse(h.intents[0].data)).toMatchObject({ title: "Why we sleep", minWords: 50 });
    expect(node(h, "journal.weekly.text")?.readOnly).toBe(true);
    await h.settleIntent({ ok: true, text: "from editor", error: "", code: "" });
    expect(node(h, "journal.weekly.text")?.value).toBe("from editor");
    h.dispose();
  });

  it("turns both weekly schedules on and off", async () => {
    const h = await open();
    expect(node(h, "journal.weekly.auto")?.checked).toBe(false);
    await h.dispatch("change", "journal.weekly.auto", "1");
    const started = h.schedulerCalls.filter((c) => c.op.startsWith("execute"));
    expect(started.map((c) => [c.script, c.taskName])).toEqual([["weeklyLesson", "weekly"], ["weeklyRemind", "weekly"]]);
    expect(started[0].triggerJson).toContain("0 7 * * 1");
    expect(started[1].triggerJson).toContain("0 9 * * 6");
    expect(started[0].triggerJson).toContain("Asia/Ho_Chi_Minh");
    expect(node(h, "journal.weekly.auto")?.checked).toBe(true);
    await h.dispatch("change", "journal.weekly.auto", "0");
    expect(h.schedulerCalls.filter((c) => c.op === "delete").map((c) => c.script)).toEqual(["weeklyLesson", "weeklyRemind"]);
    expect(node(h, "journal.weekly.auto")?.checked).toBe(false);
    h.dispose();
  });

  it("composes on demand and picks the lesson up when the server has written it", async () => {
    const h = createJournalHarness();
    await h.boot();
    await h.dispatch("click", "journal.nav", "weekly");
    await h.dispatch("click", "journal.weekly.compose");
    const start = h.schedulerCalls.find((c) => c.op.startsWith("execute"));
    expect(start).toMatchObject({ script: "weeklyLesson", taskName: "now" });
    h.cloud.set(LESSON, { content: lesson(), updatedAt: "2026-12-24T04:00:00.000Z" });
    await h.fireTimer("autosave_tick");
    expect(screen(h)).toContain("Why we sleep");
    h.dispose();
  });
});

describe("Dấu đã viết xong & Nhận chủ đề từ Trợ lý (journal)", () => {
  const TODAY = "2026-12-24";
  const MARKER_PATH = "shared/done/2026-12/24.txt";
  const ENTRY_PATH = `entries/2026/${TODAY}.json`;
  const TOPIC_KEY = "assistant:shared/journal-topic.json";

  const makeEntry = (over: Record<string, unknown> = {}) => JSON.stringify({
    date: TODAY,
    topic: "",
    text: wordsOf(22),
    words: 22,
    minWords: 20,
    status: "draft",
    revision: 1,
    updatedAt: "2026-12-24 09:00",
    completedAt: null,
    review: null,
    reviewStale: false,
    ...over,
  });

  const makeTopic = (over: Record<string, unknown> = {}) => JSON.stringify({
    id: "topic-1",
    date: TODAY,
    topic: "Một bài học hôm nay",
    ...over,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T04:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes done marker when completing and deletes it when reopening", async () => {
    const h = createJournalHarness({
      initialCloud: { "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }) },
    });
    await h.boot();

    await h.dispatch("change", "journal.text", wordsOf(22));
    await h.clickButtonByLabel("Hoàn thành");
    expect(h.cloud.get(MARKER_PATH)?.content).toBe("1");

    await h.clickButtonByLabel("Viết tiếp");
    expect(h.cloud.has(MARKER_PATH)).toBe(false);
    h.dispose();
  });

  it("deletes marker when reopening while the done marker write is still in flight", async () => {
    const h = createJournalHarness({
      initialCloud: {
        "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }),
        [ENTRY_PATH]: makeEntry({ status: "done", completedAt: "2026-12-24 09:00" }),
      },
    });
    await h.boot(false);

    // Manually deliver the cloud load for today so done-write starts without completing yet
    const origStart = h.asyncHost.start.bind(h.asyncHost);
    let releaseMarkerWrite: (() => void) | null = null;
    const heldMarkerPromise = new Promise<void>((resolve) => {
      releaseMarkerWrite = resolve;
    });
    h.asyncHost.start = (req) => {
      if (req.id === `done-write:${TODAY}`) {
        return origStart({
          ...req,
          call: async () => {
            await heldMarkerPromise;
            return req.call();
          },
        });
      }
      return origStart(req);
    };

    // Wait a couple ticks without resolving the marker write
    await vi.runOnlyPendingTimersAsync();
    await h.flushAsync(1);
    await vi.advanceTimersByTimeAsync(100);

    // Reopen while done-write is in flight (we use dispatch directly via adapter)
    await h.adapter.dispatchEvent({ type: "click", nodeId: "journal.reopen", value: "" } as never);
    // Wait until reopen saves entry as draft
    await vi.advanceTimersByTimeAsync(100);

    // Now release the in-flight done-write; tracker must immediately follow with done-delete
    (releaseMarkerWrite as (() => void) | null)?.();
    await h.flushAsync();

    expect(h.cloud.has(MARKER_PATH)).toBe(false);
    expect(h.cloudCalls.some((c) => c === `write:${MARKER_PATH}`)).toBe(true);
    expect(h.cloudCalls.some((c) => c === `delete:${MARKER_PATH}`)).toBe(true);
    h.dispose();
  });

  it("retries failed marker writes up to 5 times on autosave_tick without noisy notifications", async () => {
    const h = createJournalHarness({
      initialCloud: {
        "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }),
      },
      cloudWriteErrorPaths: new Set([MARKER_PATH]),
    });
    await h.boot();

    await h.dispatch("change", "journal.text", wordsOf(22));
    await h.clickButtonByLabel("Hoàn thành");
    expect(h.cloud.has(MARKER_PATH)).toBe(false);
    const writesAfterComplete = h.cloudCalls.filter((c) => c === `write:${MARKER_PATH}`).length;
    expect(writesAfterComplete).toBe(1);
    const noticeCountBefore = h.notices.length;

    // 5 autosave ticks: retries up to 5 total attempts (4 more retries)
    for (let i = 0; i < 6; i++) {
      await h.fireTimer("autosave_tick");
    }
    const writesAfterTicks = h.cloudCalls.filter((c) => c === `write:${MARKER_PATH}`).length;
    expect(writesAfterTicks).toBe(5);
    expect(h.notices.length).toBe(noticeCountBefore);

    // Focus resets retry budget and succeeds once error clears
    h.writeErrorPaths.clear();
    await h.dispatch("focus", "");
    expect(h.cloud.get(MARKER_PATH)?.content).toBe("1");
    h.dispose();
  });

  it("does not send extra marker requests on draft autosave", async () => {
    const h = createJournalHarness();
    await h.boot();

    const markerCallsBefore = h.cloudCalls.filter((c) => c.includes(MARKER_PATH)).length;
    await h.dispatch("change", "journal.text", "Nháp thứ nhất");
    await h.fireTimer("autosave_tick");
    await h.dispatch("change", "journal.text", "Nháp thứ hai");
    await h.fireTimer("autosave_tick");

    const markerCallsAfter = h.cloudCalls.filter((c) => c.includes(MARKER_PATH)).length;
    expect(markerCallsAfter).toBe(markerCallsBefore);
    h.dispose();
  });

  it("reconciles done marker when loading an already-done entry from cloud", async () => {
    const h = createJournalHarness({
      initialCloud: {
        [ENTRY_PATH]: makeEntry({ status: "done", completedAt: "2026-12-24 09:00" }),
      },
    });
    await h.boot();
    expect(h.cloud.get(MARKER_PATH)?.content).toBe("1");
    h.dispose();
  });

  it("fills empty topic from assistant without replacing journal text and switches to Today tab", async () => {
    const existingText = "Nội dung đang viết giữ nguyên";
    const h = createJournalHarness({
      initialCloud: {
        [ENTRY_PATH]: makeEntry({ topic: "", text: existingText, words: 6 }),
      },
      initialSharedCloud: {
        assistant: {
          "shared/journal-topic.json": makeTopic({ topic: "  Chủ đề\n   từ trợ lý  " }),
        },
      },
    });
    await h.boot();

    const topicNode = h.findNodes(h.getSchema().root, (n) => n.id === "journal.topic")[0] as { value?: string };
    const textNode = h.findNodes(h.getSchema().root, (n) => n.id === "journal.text")[0] as { value?: string };
    expect(topicNode.value).toBe("Chủ đề từ trợ lý");
    expect(textNode.value).toBe(existingText);
    expect(h.notices.some((n) => n.includes("Chủ đề") || n.includes("chủ đề"))).toBe(true);
    h.dispose();
  });

  it("prompts when a different topic already exists and keeps text intact on either choice", async () => {
    const existingText = "Bài viết không bị thay đổi";
    const h = createJournalHarness({
      initialCloud: {
        [ENTRY_PATH]: makeEntry({ topic: "Chủ đề cũ", text: existingText, words: 6 }),
      },
      initialSharedCloud: {
        assistant: {
          "shared/journal-topic.json": makeTopic({ id: "topic-2", topic: "Chủ đề mới" }),
        },
      },
    });
    await h.boot();

    const schemaJson = JSON.stringify(h.getSchema());
    expect(schemaJson).toContain("Dùng chủ đề này");
    expect(schemaJson).toContain("Giữ chủ đề cũ");

    await h.clickButtonByLabel("Dùng chủ đề này");
    const topicNode = h.findNodes(h.getSchema().root, (n) => n.id === "journal.topic")[0] as { value?: string };
    const textNode = h.findNodes(h.getSchema().root, (n) => n.id === "journal.text")[0] as { value?: string };
    expect(topicNode.value).toBe("Chủ đề mới");
    expect(textNode.value).toBe(existingText);

    // Next topic: choose to keep old topic
    h.sharedCloud.set(TOPIC_KEY, makeTopic({ id: "topic-3", topic: "Chủ đề khác nữa" }));
    await h.dispatch("focus", "");
    await h.clickButtonByLabel("Giữ chủ đề cũ");
    const topicAfterKeep = h.findNodes(h.getSchema().root, (n) => n.id === "journal.topic")[0] as { value?: string };
    expect(topicAfterKeep.value).toBe("Chủ đề mới");
    h.dispose();
  });

  it("ignores old date, already processed id, and corrupt JSON silently", async () => {
    const hOld = createJournalHarness({
      initialSharedCloud: {
        assistant: {
          "shared/journal-topic.json": makeTopic({ id: "old-1", date: "2026-12-23", topic: "Hôm qua" }),
        },
      },
    });
    await hOld.boot();
    expect((hOld.findNodes(hOld.getSchema().root, (n) => n.id === "journal.topic")[0] as { value?: string }).value).toBe("");
    hOld.dispose();

    const hProcessed = createJournalHarness({
      initialData: {
        "topic-inbox.json": JSON.stringify({ ids: ["done-id"] }),
      },
      initialSharedCloud: {
        assistant: {
          "shared/journal-topic.json": makeTopic({ id: "done-id", topic: "Đã dùng" }),
        },
      },
    });
    await hProcessed.boot();
    expect((hProcessed.findNodes(hProcessed.getSchema().root, (n) => n.id === "journal.topic")[0] as { value?: string }).value).toBe("");
    hProcessed.dispose();

    const hCorrupt = createJournalHarness({
      initialSharedCloud: {
        assistant: {
          "shared/journal-topic.json": "{not valid json",
        },
      },
    });
    await hCorrupt.boot();
    expect((hCorrupt.findNodes(hCorrupt.getSchema().root, (n) => n.id === "journal.topic")[0] as { value?: string }).value).toBe("");
    hCorrupt.dispose();
  });

  it("shows dismissible notice card when entry is already done", async () => {
    const h = createJournalHarness({
      initialCloud: {
        [ENTRY_PATH]: makeEntry({ status: "done", topic: "Đã xong", completedAt: "2026-12-24 09:00" }),
      },
      initialSharedCloud: {
        assistant: {
          "shared/journal-topic.json": makeTopic({ id: "topic-done", topic: "Chủ đề chiều" }),
        },
      },
    });
    await h.boot();

    const json = JSON.stringify(h.getSchema());
    expect(json).toContain("Hôm nay bạn đã viết xong. Mở lại bài nếu muốn viết về: Chủ đề chiều");
    await h.clickButtonByLabel("Đóng");
    expect(JSON.stringify(h.getSchema())).not.toContain("Hôm nay bạn đã viết xong. Mở lại bài nếu muốn viết về: Chủ đề chiều");
    h.dispose();
  });

  it("holds topic that arrives before today entry finishes loading and applies it once loaded", async () => {
    const h = createJournalHarness({
      initialCloud: {
        [ENTRY_PATH]: makeEntry({ topic: "", text: "Bài từ cloud", words: 3 }),
      },
      initialSharedCloud: {
        assistant: {
          "shared/journal-topic.json": makeTopic({ id: "early-1", topic: "Chủ đề đến sớm" }),
        },
      },
    });
    // Wait until boot finishes; even if topic-read finishes before today:<date>, it must wait and apply after load
    await h.boot();

    const topicNode = h.findNodes(h.getSchema().root, (n) => n.id === "journal.topic")[0] as { value?: string };
    const textNode = h.findNodes(h.getSchema().root, (n) => n.id === "journal.text")[0] as { value?: string };
    expect(topicNode.value).toBe("Chủ đề đến sớm");
    expect(textNode.value).toBe("Bài từ cloud");
    h.dispose();
  });
});

describe("Nhật ký week stats publisher", () => {
  const STATS_PATH = "shared/week-stats.json";

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-24T04:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function makeLearnState(overrides: Record<string, unknown> = {}) {
    return {
      version: 1,
      revision: 3,
      eventIds: [],
      evidence: [],
      dismissed: [],
      tracks: [],
      attempts: [],
      ...overrides,
    };
  }

  function makePracticeState(days: Array<{ date: string; total: number; correct: number; wpm: number }>) {
    return {
      version: 1,
      revision: 2,
      eventIds: [],
      doneSets: [],
      answered: [],
      flagged: [],
      review: [],
      stats: [],
      days,
    };
  }

  it("publishes accurate 14-day numeric stats without any user text", async () => {
    const secretJournalText = "SECRET_DIARY_CONTENT_XYZ";
    const secretTopic = "SECRET_TOPIC_ABC";
    const secretOriginal = "SECRET_WRONG_SENTENCE";
    const secretCorrected = "SECRET_RIGHT_SENTENCE";
    const secretPrompt = "SECRET_PROMPT_VI";
    const secretAnswer = "SECRET_USER_ANSWER";

    const h = createJournalHarness({
      initialCloud: {
        "index.json": JSON.stringify([
          { date: "2026-12-22", status: "done", words: 120, structuresUsed: ["because"], score: 7.5 },
          { date: "2026-12-23", status: "draft", words: 45, structuresUsed: [], score: null },
          { date: "2026-12-24", status: "done", words: 90, structuresUsed: [], score: 8.0 },
        ]),
        "entries/2026/2026-12-24.json": JSON.stringify({
          date: "2026-12-24",
          topic: secretTopic,
          text: secretJournalText,
          words: 90,
          minWords: 80,
          status: "done",
          revision: 1,
          updatedAt: "2026-12-24 10:00",
          completedAt: "2026-12-24 10:00",
          review: null,
          reviewStale: false,
        }),
        "practice/state.json": JSON.stringify(makePracticeState([
          { date: "2026-12-23", total: 10, correct: 7, wpm: 200 },
          { date: "2026-12-24", total: 5, correct: 4, wpm: 210 },
        ])),
        "learning/state.json": JSON.stringify(makeLearnState({
          dismissed: ["ev-dismissed"],
          evidence: [
            { id: "ev-1", sourceId: "entry:2026-12-22", date: "2026-12-22", skill: "articles", original: secretOriginal, corrected: secretCorrected, explanation: "exp", repaired: false },
            { id: "ev-2", sourceId: "entry:2026-12-22", date: "2026-12-22", skill: "articles", original: secretOriginal, corrected: secretCorrected, explanation: "exp", repaired: false },
            { id: "ev-dismissed", sourceId: "entry:2026-12-22", date: "2026-12-22", skill: "tense", original: secretOriginal, corrected: secretCorrected, explanation: "exp", repaired: false },
            { id: "ev-3", sourceId: "entry:2026-12-24", date: "2026-12-24", skill: "articles", original: secretOriginal, corrected: secretCorrected, explanation: "exp", repaired: false },
          ],
          attempts: [
            { id: "a1", date: "2026-12-24", skill: "articles", kind: "translate", prompt: secretPrompt, answer: secretAnswer, corrected: secretCorrected, note: "note", outcome: "pass", prevBox: 0, prevDue: "", gapDays: 0, evidenceId: "", nextVi: "" },
            { id: "a2", date: "2026-12-24", skill: "tense", kind: "own", prompt: secretPrompt, answer: secretAnswer, corrected: secretCorrected, note: "note", outcome: "fail", prevBox: 0, prevDue: "", gapDays: 0, evidenceId: "", nextVi: "" },
            { id: "a3", date: "2026-12-24", skill: "tense", kind: "repair", prompt: secretPrompt, answer: secretAnswer, corrected: secretCorrected, note: "note", outcome: "pass", prevBox: 0, prevDue: "", gapDays: 0, evidenceId: "ev-1", nextVi: "" },
            { id: "a4", date: "2026-12-24", skill: "number", kind: "translate", prompt: secretPrompt, answer: secretAnswer, corrected: secretCorrected, note: "note", outcome: "neutral", prevBox: 0, prevDue: "", gapDays: 0, evidenceId: "", nextVi: "" },
          ],
        })),
      },
    });
    await h.boot();

    const raw = h.cloud.get(STATS_PATH)?.content;
    expect(raw).toBeTruthy();
    expect(raw).not.toContain(secretJournalText);
    expect(raw).not.toContain(secretTopic);
    expect(raw).not.toContain(secretOriginal);
    expect(raw).not.toContain(secretCorrected);
    expect(raw).not.toContain(secretPrompt);
    expect(raw).not.toContain(secretAnswer);

    const file = JSON.parse(raw!);
    expect(file.version).toBe(1);
    expect(file.asOfDate).toBe("2026-12-24");
    expect(file.days.length).toBe(14);
    expect(file.days[0].date).toBe("2026-12-11");
    expect(file.days[13].date).toBe("2026-12-24");

    const day22 = file.days.find((d: { date: string }) => d.date === "2026-12-22");
    expect(day22.written).toBe(true);
    expect(day22.words).toBe(120);
    expect(day22.score).toBe(7.5);
    expect(day22.skills).toEqual([{ id: "articles", label: "Mạo từ (a / an / the)", count: 2 }]);

    const day23 = file.days.find((d: { date: string }) => d.date === "2026-12-23");
    expect(day23.written).toBe(false);
    expect(day23.words).toBe(45);
    expect(day23.score).toBeNull();
    expect(day23.practiceTotal).toBe(10);
    expect(day23.practiceCorrect).toBe(7);

    const day24 = file.days.find((d: { date: string }) => d.date === "2026-12-24");
    expect(day24.written).toBe(true);
    expect(day24.words).toBe(90);
    expect(day24.score).toBe(8);
    expect(day24.practiceTotal).toBe(5);
    expect(day24.practiceCorrect).toBe(4);
    expect(day24.sentenceTotal).toBe(2);
    expect(day24.sentenceCorrect).toBe(1);
    expect(day24.skills).toEqual([{ id: "articles", label: "Mạo từ (a / an / the)", count: 1 }]);
    h.dispose();
  });

  it("does not publish when index, practice, learning, or server clock is not ready or has errors/pending work", async () => {
    // Clock unavailable
    const hClock = createJournalHarness({ clockUnavailable: true });
    await hClock.boot();
    expect(hClock.cloud.has(STATS_PATH)).toBe(false);
    hClock.dispose();

    // Index read error where rebuild fails (entry unreadable) -> must NOT publish
    const hIdx = createJournalHarness({
      initialCloud: {
        "entries/2026/2026-12-24.json": JSON.stringify({
          date: "2026-12-24", topic: "", text: "old", words: 1, minWords: 80, status: "draft", revision: 1, updatedAt: "2026-12-24 09:00",
        }),
      },
      cloudReadErrorPaths: new Set(["index.json", "entries/2026/2026-12-24.json"]),
    });
    await hIdx.boot();
    expect(hIdx.cloud.has(STATS_PATH)).toBe(false);
    hIdx.dispose();

    // Index read error where rebuild save fails -> must NOT publish
    const hIdxSave = createJournalHarness({
      cloudReadErrorPaths: new Set(["index.json"]),
      cloudWriteErrorPaths: new Set(["index.json"]),
    });
    await hIdxSave.boot();
    expect(hIdxSave.cloud.has(STATS_PATH)).toBe(false);
    hIdxSave.dispose();

    // Practice read error
    const hPrac = createJournalHarness({
      initialCloud: { "index.json": "[]" },
      cloudReadErrorPaths: new Set(["practice/state.json"]),
    });
    await hPrac.boot();
    expect(hPrac.cloud.has(STATS_PATH)).toBe(false);
    hPrac.dispose();

    // Learning read error
    const hLearn = createJournalHarness({
      initialCloud: { "index.json": "[]" },
      cloudReadErrorPaths: new Set(["learning/state.json"]),
    });
    await hLearn.boot();
    expect(hLearn.cloud.has(STATS_PATH)).toBe(false);
    hLearn.dispose();

    // Pending learning event in local OsData that fails to flush
    const hPending = createJournalHarness({
      initialCloud: {
        "index.json": "[]",
        "learning/state.json": JSON.stringify(makeLearnState()),
      },
      initialData: {
        "learning-pending.json": JSON.stringify([
          { id: "ev-p1", date: "2026-12-24", type: "dismiss", targetId: "x", evidence: [], attempts: [] },
        ]),
      },
      cloudWriteErrorPaths: new Set(["learning/state.json"]),
    });
    await hPending.boot();
    expect(hPending.cloud.has(STATS_PATH)).toBe(false);
    hPending.dispose();
  });

  it("merges with cloud stats, skips writing when cloud is newer or equal, and preserves larger groups", async () => {
    // Newer cloud asOfDate -> do NOT overwrite
    const newerCloud = {
      version: 1,
      asOfDate: "2026-12-25",
      days: [],
    };
    const hNewer = createJournalHarness({
      initialCloud: {
        "index.json": "[]",
        [STATS_PATH]: JSON.stringify(newerCloud),
      },
    });
    await hNewer.boot();
    expect(hNewer.cloudCalls.filter((c) => c === `write:${STATS_PATH}`).length).toBe(0);
    expect(JSON.parse(hNewer.cloud.get(STATS_PATH)!.content).asOfDate).toBe("2026-12-25");
    hNewer.dispose();

    // Same date merge: cloud has written day 22 & bigger practice/sentence/skills on 23
    const days = Array.from({ length: 14 }, (_, idx) => {
      const dayNum = 11 + idx;
      const date = `2026-12-${String(dayNum).padStart(2, "0")}`;
      if (date === "2026-12-22") {
        return { date, written: true, words: 150, score: 7.0, practiceTotal: 0, practiceCorrect: 0, sentenceTotal: 0, sentenceCorrect: 0, skills: [] };
      }
      if (date === "2026-12-23") {
        return {
          date, written: false, words: 0, score: null,
          practiceTotal: 12, practiceCorrect: 9,
          sentenceTotal: 4, sentenceCorrect: 3,
          skills: [{ id: "tense", label: "Thì của động từ", count: 3 }],
        };
      }
      return { date, written: false, words: 0, score: null, practiceTotal: 0, practiceCorrect: 0, sentenceTotal: 0, sentenceCorrect: 0, skills: [] };
    });
    const hMerge = createJournalHarness({
      initialCloud: {
        "index.json": JSON.stringify([
          { date: "2026-12-24", status: "done", words: 100, structuresUsed: [], score: 8.5 },
        ]),
        "practice/state.json": JSON.stringify(makePracticeState([
          { date: "2026-12-23", total: 5, correct: 4, wpm: 200 },
        ])),
        "learning/state.json": JSON.stringify(makeLearnState({
          attempts: [
            { id: "a1", date: "2026-12-23", skill: "tense", kind: "translate", prompt: "p", answer: "a", corrected: "c", note: "", outcome: "pass", prevBox: 0, prevDue: "", gapDays: 0, evidenceId: "", nextVi: "" },
          ],
          evidence: [
            { id: "e1", sourceId: "entry:2026-12-23", date: "2026-12-23", skill: "tense", original: "o", corrected: "c", explanation: "", repaired: false },
          ],
        })),
        [STATS_PATH]: JSON.stringify({ version: 1, asOfDate: "2026-12-24", days }),
      },
    });
    await hMerge.boot();
    const merged = JSON.parse(hMerge.cloud.get(STATS_PATH)!.content);
    const m22 = merged.days.find((d: { date: string }) => d.date === "2026-12-22");
    const m23 = merged.days.find((d: { date: string }) => d.date === "2026-12-23");
    const m24 = merged.days.find((d: { date: string }) => d.date === "2026-12-24");
    expect(m22.written).toBe(true);
    expect(m22.words).toBe(150);
    expect(m22.score).toBe(7.0);
    expect(m23.practiceTotal).toBe(12);
    expect(m23.practiceCorrect).toBe(9);
    expect(m23.sentenceTotal).toBe(4);
    expect(m23.sentenceCorrect).toBe(3);
    expect(m23.skills).toEqual([{ id: "tense", label: "Thì của động từ", count: 3 }]);
    expect(m24.written).toBe(true);
    expect(m24.words).toBe(100);
    expect(m24.score).toBe(8.5);

    // Equal merged content -> skip write completely
    const hSame = createJournalHarness({
      initialCloud: {
        "index.json": JSON.stringify([
          { date: "2026-12-24", status: "done", words: 100, structuresUsed: [], score: 8.5 },
        ]),
        "practice/state.json": JSON.stringify(makePracticeState([
          { date: "2026-12-23", total: 5, correct: 4, wpm: 200 },
        ])),
        "learning/state.json": JSON.stringify(makeLearnState({
          attempts: [
            { id: "a1", date: "2026-12-23", skill: "tense", kind: "translate", prompt: "p", answer: "a", corrected: "c", note: "", outcome: "pass", prevBox: 0, prevDue: "", gapDays: 0, evidenceId: "", nextVi: "" },
          ],
          evidence: [
            { id: "e1", sourceId: "entry:2026-12-23", date: "2026-12-23", skill: "tense", original: "o", corrected: "c", explanation: "", repaired: false },
          ],
        })),
        [STATS_PATH]: JSON.stringify(merged),
      },
    });
    await hSame.boot();
    expect(hSame.cloudCalls.filter((c) => c === `write:${STATS_PATH}`).length).toBe(0);
    hSame.dispose();
    hMerge.dispose();
  });

  it("replaces a corrupt stats file", async () => {
    const h = createJournalHarness({
      initialCloud: { "index.json": "[]", [STATS_PATH]: "{corrupt" },
    });
    await h.boot();
    expect(JSON.parse(h.cloud.get(STATS_PATH)!.content).asOfDate).toBe("2026-12-24");
    h.dispose();
  });

  it("caps write retries at 5 on failure and resets attempts on focus", async () => {
    const writeErrs = new Set<string>([STATS_PATH]);
    const h = createJournalHarness({
      initialCloud: { "index.json": "[]" },
      cloudWriteErrorPaths: writeErrs,
    });
    await h.boot();
    expect(h.cloudCalls.filter((c) => c === `write:${STATS_PATH}`).length).toBe(1);

    for (let i = 0; i < 6; i++) {
      await h.fireTimer("autosave_tick");
    }
    expect(h.cloudCalls.filter((c) => c === `write:${STATS_PATH}`).length).toBe(5);

    // Focus resets attempts and allows publishing once cloud recovers
    writeErrs.delete(STATS_PATH);
    await h.dispatch("focus", "");
    expect(h.cloudCalls.filter((c) => c === `write:${STATS_PATH}`).length).toBe(6);
    expect(h.cloud.has(STATS_PATH)).toBe(true);
    h.dispose();
  });
});
