import { describe, expect, it } from "vitest";
import type { LogEntry } from "@/lib/system-log";
import {
  DEFAULT_LOG_FILTER,
  WEBOS_APP_FILTER,
  collectAppIds,
  filterLogEntries,
  formatLogTime,
  precedingEntries,
} from "./system-log-model";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function makeEntry(overrides: Partial<LogEntry> & { id: string }): LogEntry {
  const at = overrides.at ?? overrides.lastAt ?? 1_700_000_000_000;
  return {
    user: "u1",
    at,
    lastAt: overrides.lastAt ?? at,
    count: 1,
    level: "info",
    source: "system",
    event: "system.info",
    message: "Thông điệp",
    ...overrides,
  };
}

describe("filterLogEntries", () => {
  const now = new Date(2026, 11, 24, 12, 0, 0).getTime();

  it("filters by level, appId, time range, and query newest first", () => {
    const entries = [
      makeEntry({ id: "old", lastAt: now - 8 * DAY, level: "error", appId: "editor", message: "Cũ" }),
      makeEntry({ id: "e1", lastAt: now - 2 * HOUR, level: "error", appId: "editor", message: "Lỗi lưu tệp", where: "main.ts:10:2" }),
      makeEntry({ id: "e2", lastAt: now - 30 * MINUTE, level: "warn", appId: "files", message: "Cảnh báo bộ nhớ" }),
      makeEntry({ id: "sys", lastAt: now - 10 * MINUTE, level: "error", event: "network.offline", message: "Mất mạng", detail: "fetch failed" }),
    ];

    expect(filterLogEntries(entries, DEFAULT_LOG_FILTER, now).map((e) => e.id)).toEqual(["sys", "e2", "e1"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, level: "error" }, now).map((e) => e.id)).toEqual(["sys", "e1"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, appId: "editor" }, now).map((e) => e.id)).toEqual(["e1"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, appId: WEBOS_APP_FILTER }, now).map((e) => e.id)).toEqual(["sys"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, range: "1h" }, now).map((e) => e.id)).toEqual(["sys", "e2"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, query: "MAIN.TS:10" }, now).map((e) => e.id)).toEqual(["e1"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, query: "fetch failed" }, now).map((e) => e.id)).toEqual(["sys"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, query: "network.offline" }, now).map((e) => e.id)).toEqual(["sys"]);
    expect(filterLogEntries(entries, { ...DEFAULT_LOG_FILTER, query: "files" }, now).map((e) => e.id)).toEqual(["e2"]);
  });
});

describe("precedingEntries", () => {
  const base = new Date(2026, 11, 24, 12, 0, 0).getTime();

  it("returns up to 10 entries within 5 minutes before target, newest first, ignoring target itself", () => {
    const target = makeEntry({ id: "target", lastAt: base, level: "error", appId: "editor" });
    const tooOld = makeEntry({ id: "too-old", lastAt: base - 5 * MINUTE - 1 });
    const tooNew = makeEntry({ id: "too-new", lastAt: base + 1 });
    const within = Array.from({ length: 12 }, (_, i) =>
      makeEntry({ id: `p${i}`, lastAt: base - (i + 1) * 10_000, level: i % 2 === 0 ? "info" : "warn", appId: i % 3 === 0 ? "files" : undefined }),
    );

    const result = precedingEntries([target, tooOld, tooNew, ...within], target);
    expect(result).toHaveLength(10);
    expect(result.map((e) => e.id)).toEqual(["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
  });
});

describe("formatLogTime", () => {
  it("shows only HH:mm:ss for today and adds dd/MM for earlier days", () => {
    const now = new Date(2026, 11, 24, 15, 30, 0).getTime();
    const today = new Date(2026, 11, 24, 9, 5, 7).getTime();
    const yesterday = new Date(2026, 11, 23, 23, 59, 59).getTime();

    expect(formatLogTime(today, now)).toBe("09:05:07");
    expect(formatLogTime(yesterday, now)).toBe("23/12 23:59:59");
  });
});

describe("collectAppIds", () => {
  it("lists unique appIds sorted and detects entries without appId", () => {
    const entries = [
      makeEntry({ id: "1", appId: "terminal" }),
      makeEntry({ id: "2", appId: "editor" }),
      makeEntry({ id: "3", appId: "editor" }),
      makeEntry({ id: "4" }),
    ];
    expect(collectAppIds(entries)).toEqual({
      appIds: ["editor", "terminal"],
      hasSystemEntries: true,
    });
  });
});
