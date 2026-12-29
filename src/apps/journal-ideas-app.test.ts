import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJournalHarness, type HarnessOptions } from "./journal-harness";

const TODAY = "2026-12-25";
const PATH = `ideas/entry/${TODAY}.json`;
const TEXT =
  "Yesterday I went to the market with my mother. I was very tired but I was happy. " +
  "We bought many vegetables and we cooked dinner together at home.";

const idea = (kind: string, from: string, to: string, pattern: string) => ({
  kind, from, to, pattern, note: `Khi nào dùng ${pattern}`, others: ["worn out", "", "shattered"],
});
const IDEAS = [
  idea("word_choice", "I was very tired", "I was exhausted", "very tired -> exhausted"),
  idea("structure", "I was very tired but I was happy.", "Tired as I was, I was happy.", "adjective + as + subject + be"),
  idea("tense", "we cooked dinner", "we had been cooking dinner", "had been + V-ing"),
  idea("preposition", "with my mother", "in the company of my mother", "in the company of + noun"),
  idea("tense", "a sentence that is not there", "whatever", "invented"),
  idea("made_up", "with my mother", "along with my mother", "unknown kind"),
  idea("collocation", "bought many vegetables", "Bought many vegetables", "same as before"),
];
/** Trả đúng 6 mảng được hỏi trong từng lượt, như AI thật. */
const answer = (prompt: string, used?: unknown) =>
  JSON.stringify({ ideas: IDEAS.filter((i) => i.kind === "made_up" || prompt.includes(`- ${i.kind}:`)), used });
const isIdeas = (prompt: string) => prompt.includes("Suggest new ways to express phrases");
const doneEntry = (date: string, text = TEXT) =>
  JSON.stringify({
    date, topic: "", text, words: 28, minWords: 20, status: "done", revision: 1,
    updatedAt: `${date} 10:00`, completedAt: `${date} 10:00`, reviewStale: false,
    review: {
      score: 6, summary: "Ổn", mistakes: [], style: [], rewritten: "", structuresUsed: [], structuresToTry: [],
      synonyms: [{ word: "happy", alternatives: ["pleased"] }],
    },
  });

describe("Cách viết mới (journal)", () => {
  const open = async (options: HarnessOptions = {}) => {
    const utcIso = `${TODAY}T04:00:00.000Z`;
    vi.setSystemTime(new Date(utcIso));
    const h = createJournalHarness({
      serverClockUtc: utcIso,
      aiHandler: (prompt) => (isIdeas(prompt) ? answer(prompt) : JSON.stringify({ score: 7, summary: "Tốt" })),
      ...options,
      initialCloud: { "settings.json": JSON.stringify({ minWords: 20, reviewLanguage: "Tiếng Việt" }), ...options.initialCloud },
    });
    await h.boot();
    return h;
  };
  type Harness = Awaited<ReturnType<typeof open>>;
  const screen = (h: Harness) => JSON.stringify(h.getSchema());
  const ideaCalls = (h: Harness) => h.aiCalls.filter((c) => isIdeas(c.prompt));

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("costs an AI turn only when asked, then shows and stores suggestions grouped by area", async () => {
    const h = await open();
    await h.dispatch("change", "journal.text", TEXT);
    await h.clickButtonByLabel("Hoàn thành");
    expect(ideaCalls(h)).toHaveLength(0);
    expect(screen(h)).toContain("Gợi ý cách viết mới");

    await h.dispatch("click", "ideas.make");
    const calls = ideaCalls(h);
    expect(calls.map((c) => c.maxTokens)).toEqual([4000, 4000]);
    const areas = calls.map((c) => [...c.prompt.matchAll(/^- (\w+):/gm)].map((m) => m[1]));
    expect(areas.map((a) => a.length)).toEqual([6, 6]);
    expect(new Set(areas.flat()).size).toBe(12);
    const ui = screen(h);
    for (const label of ["Cấu trúc câu", "Thì của động từ", "Giới từ", "Từ thay thế"]) expect(ui).toContain(label);
    expect(ui).toContain("Thử viết: I was exhausted");
    expect(ui).toContain("Cách khác: worn out · shattered");

    // Câu trích bịa, mảng lạ và gợi ý giống hệt câu gốc bị bỏ.
    const set = JSON.parse(h.cloud.get(PATH)!.content);
    expect(set.ideas.map((i: { kind: string }) => i.kind)).toEqual(["structure", "tense", "preposition", "word_choice"]);
    const recent = JSON.parse(h.cloud.get("ideas/recent.json")!.content);
    expect(recent.patterns).toHaveLength(4);
    expect(recent.tries).toHaveLength(3);
    expect(screen(h)).not.toContain("chưa lưu xong");
    h.dispose();
  });

  it("reminds yesterday's patterns while writing, avoids them next time and credits the ones used", async () => {
    const recent = {
      version: 1, source: "entry:2026-12-24",
      tries: [idea("tense", "a", "I used to go there", "used to + verb")],
      patterns: ["used to + verb", "I was + adjective", "never used"],
    };
    const h = await open({
      initialCloud: { "ideas/recent.json": JSON.stringify(recent) },
      aiHandler: (prompt) =>
        isIdeas(prompt)
          ? answer(prompt, prompt.includes("Also return used")
              ? [{ id: "p2", evidence: "I was very tired" }, { id: "p3", evidence: "not in the text" }, { id: "p9", evidence: "I was" }]
              : undefined)
          : JSON.stringify({ score: 7, summary: "Tốt" }),
    });
    expect(screen(h)).toContain("Thử dùng trong bài hôm nay");
    expect(screen(h)).toContain("used to + verb");
    await h.dispatch("change", "journal.text", TEXT);
    await h.clickButtonByLabel("Hoàn thành");
    expect(screen(h)).not.toContain("Thử dùng trong bài hôm nay");

    await h.dispatch("click", "ideas.make");
    expect(ideaCalls(h)[0].prompt).toContain("p1: used to + verb");
    expect(screen(h)).toContain("Bạn đã dùng được 1 gợi ý lần trước");
    expect(JSON.parse(h.cloud.get(PATH)!.content).used).toEqual([{ pattern: "I was + adjective", evidence: "I was very tired" }]);
    expect(JSON.parse(h.cloud.get("ideas/recent.json")!.content).patterns).toHaveLength(7);
    h.dispose();
  });

  it("reads saved suggestions of a past day once, without AI, and still opens old reviews", async () => {
    const day = "2026-12-22";
    const set = { version: 1, source: `entry:${day}`, createdAt: "", ideas: [{ ...IDEAS[0], others: [] }], used: [] };
    const h = await open({
      initialCloud: {
        [`entries/2026/${day}.json`]: doneEntry(day),
        "index.json": JSON.stringify([{ date: day, status: "done", words: 28, structuresUsed: [], score: 6 }]),
        [`ideas/entry/${day}.json`]: JSON.stringify(set),
      },
    });
    await h.dispatch("click", "journal.nav", "calendar");
    await h.dispatch("click", "journal.calendar", day);
    expect(screen(h)).toContain("happy: pleased");
    expect(screen(h)).toContain("Thử viết: I was exhausted");
    await h.dispatch("click", "journal.nav", "today");
    await h.dispatch("click", "journal.nav", "calendar");
    expect(h.cloudCalls.filter((c) => c === `read:ideas/entry/${day}.json`)).toHaveLength(1);
    expect(h.aiCalls).toHaveLength(0);
    h.dispose();
  });

  it("keeps suggestions that could not be saved and saves them on request", async () => {
    const cloudWriteErrorPaths = new Set([PATH]);
    const h = await open({ cloudWriteErrorPaths, initialCloud: { [`entries/2026/${TODAY}.json`]: doneEntry(TODAY) } });
    await h.dispatch("click", "ideas.make");
    expect(screen(h)).toContain("Thử viết: I was exhausted");
    expect(screen(h)).toContain("chưa lưu xong");
    cloudWriteErrorPaths.clear();
    await h.dispatch("click", "ideas.save");
    expect(h.cloud.has(PATH)).toBe(true);
    expect(screen(h)).not.toContain("chưa lưu xong");
    h.dispose();
  });

  it.each([
    ["structure", ["collocation"]],
    ["collocation", ["structure", "tense", "preposition", "word_choice"]],
  ])("keeps the half that arrived when the half with %s fails", async (broken, kept) => {
    const extra = idea("collocation", "cooked dinner", "made dinner", "make dinner");
    const h = await open({
      initialCloud: { [`entries/2026/${TODAY}.json`]: doneEntry(TODAY) },
      aiHandler: (prompt) => {
        if (prompt.includes(`- ${broken}:`)) return "{}";
        return prompt.includes("- collocation:") ? JSON.stringify({ ideas: [extra] }) : answer(prompt);
      },
    });
    await h.dispatch("click", "ideas.make");
    expect(screen(h)).toContain("Mới có một phần gợi ý");
    expect(JSON.parse(h.cloud.get(PATH)!.content).ideas.map((i: { kind: string }) => i.kind)).toEqual(kept);
    h.dispose();
  });

  it("does not offer to overwrite suggestions it could not read, and explains a bad answer", async () => {
    const cloudReadErrorPaths = new Set([PATH]);
    const h = await open({
      cloudReadErrorPaths,
      aiHandler: () => "{}",
      initialCloud: { [`entries/2026/${TODAY}.json`]: doneEntry(TODAY) },
    });
    expect(screen(h)).toContain("Chưa tải được gợi ý cũ");
    expect(screen(h)).not.toContain("ideas.make");
    cloudReadErrorPaths.clear();
    await h.dispatch("click", "ideas.reload");
    await h.dispatch("click", "ideas.make");
    expect(screen(h)).toContain("Chưa có gợi ý dùng được");
    expect(h.cloud.has(PATH)).toBe(false);
    h.dispose();
  });
});
