import { describe, expect, it } from "vitest";
import {
  clearIntentDraft,
  countWords,
  formatDraftTime,
  INTENT_DRAFT_MAX_AGE_MS,
  intentDraftKey,
  pruneIntentDrafts,
  readIntentDraft,
  saveIntentDraft,
} from "./intent-draft";

function createMemoryStorage(options?: { throwOnSet?: boolean; throwOnGet?: boolean }): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      if (options?.throwOnGet) throw new Error("Storage blocked");
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      if (options?.throwOnSet) throw new Error("QuotaExceededError");
      map.set(key, value);
    },
  };
}

describe("intent-draft keys", () => {
  it("builds stable key", () => {
    const key = intentDraftKey("user-1", "journal", "write:2026-12-24");
    expect(key).toBe("webos.intent-draft.user-1.journal.write:2026-12-24");
  });
});

describe("intent-draft storage", () => {
  it("saves only when text differs from base and removes when reverted", () => {
    const storage = createMemoryStorage();
    const key = intentDraftKey("u1", "journal", "r1");

    expect(saveIntentDraft(storage, key, { base: "hello", text: "hello", at: 1000 })).toBe(true);
    expect(storage.getItem(key)).toBeNull();

    expect(saveIntentDraft(storage, key, { base: "hello", text: "hello world", at: 2000 })).toBe(true);
    expect(readIntentDraft(storage, key)).toEqual({ base: "hello", text: "hello world", at: 2000 });

    expect(saveIntentDraft(storage, key, { base: "hello", text: "hello", at: 3000 })).toBe(true);
    expect(readIntentDraft(storage, key)).toBeNull();
  });

  it("returns false when storage throws on save", () => {
    const storage = createMemoryStorage({ throwOnSet: true });
    const key = intentDraftKey("u1", "journal", "r2");
    expect(saveIntentDraft(storage, key, { base: "", text: "abc", at: 1000 })).toBe(false);
  });

  it("returns null on missing, corrupt, or invalid shape drafts", () => {
    const storage = createMemoryStorage();
    expect(readIntentDraft(storage, "webos.intent-draft.missing")).toBeNull();

    storage.setItem("webos.intent-draft.bad-json", "{");
    expect(readIntentDraft(storage, "webos.intent-draft.bad-json")).toBeNull();

    storage.setItem("webos.intent-draft.bad-shape", JSON.stringify({ base: "a", text: 123, at: 1 }));
    expect(readIntentDraft(storage, "webos.intent-draft.bad-shape")).toBeNull();

    storage.setItem("webos.intent-draft.bad-at", JSON.stringify({ base: "a", text: "b", at: null }));
    expect(readIntentDraft(storage, "webos.intent-draft.bad-at")).toBeNull();

    const blocked = createMemoryStorage({ throwOnGet: true });
    expect(readIntentDraft(blocked, "webos.intent-draft.u.a.r")).toBeNull();
  });

  it("clears drafts cleanly", () => {
    const storage = createMemoryStorage();
    const key = intentDraftKey("u1", "journal", "r3");
    saveIntentDraft(storage, key, { base: "", text: "draft", at: 1000 });
    clearIntentDraft(storage, key);
    expect(readIntentDraft(storage, key)).toBeNull();
  });

  it("prunes drafts older than 30 days and malformed drafts without touching other keys", () => {
    const storage = createMemoryStorage();
    const now = 1_700_000_000_000;
    const freshKey = intentDraftKey("u1", "journal", "fresh");
    const oldKey = intentDraftKey("u1", "journal", "old");
    const badKey = intentDraftKey("u1", "journal", "bad");

    storage.setItem("other.app.key", "keep me");
    saveIntentDraft(storage, freshKey, { base: "", text: "fresh", at: now - INTENT_DRAFT_MAX_AGE_MS + 1000 });
    saveIntentDraft(storage, oldKey, { base: "", text: "old", at: now - INTENT_DRAFT_MAX_AGE_MS - 1 });
    storage.setItem(badKey, "not-json");

    expect(pruneIntentDrafts(storage, now)).toBe(2);
    expect(storage.getItem("other.app.key")).toBe("keep me");
    expect(readIntentDraft(storage, freshKey)?.text).toBe("fresh");
    expect(readIntentDraft(storage, oldKey)).toBeNull();
    expect(storage.getItem(badKey)).toBeNull();
  });
});

describe("countWords", () => {
  it("counts Vietnamese, English, hyphenated, apostrophe, and numeric tokens", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   \n\t  ")).toBe(0);
    expect(countWords("Xin chào thế giới")).toBe(4);
    expect(countWords("Hôm nay, trời đẹp quá! — 2026")).toBe(6);
    expect(countWords("don't it’s well-known")).toBe(3);
    expect(countWords("Cà phê sữa đá ở Sài Gòn.")).toBe(7);
  });
});

describe("formatDraftTime", () => {
  it("formats local time and day", () => {
    const sample = new Date(2026, 11, 24, 9, 5, 0).getTime();
    expect(formatDraftTime(sample)).toBe("09:05 ngày 24/12");
  });
});
