import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOG_MAX_AGE_MS, LOG_MAX_ENTRIES, appErrorMessage, clearLog, expiredEntries, formatLogReport, logAppError,
  logEvent, readLog, readTempLog, redact, safePath, setLogUser, type LogEntry,
} from "./system-log";

beforeEach(async () => {
  setLogUser("u1");
  await clearLog();
});

describe("redaction", () => {
  it("removes quoted text, addresses, query strings and keys", () => {
    expect(redact(`Unexpected token 'h', "hôm nay "tôi" buồn" is not valid JSON`)).toBe(`Unexpected token 'h', "…" is not valid JSON`);
    expect(redact("Can't read 'hôm nay tôi buồn' of undefined (reading 'size')")).toBe("Can't read '…' of undefined (reading 'size')");
    expect(redact("GET https://a.vn/x/y?token=abc failed")).toBe("GET https://a.vn/x/y?… failed");
    expect(redact("user me@example.com")).toBe("user <email>");
    expect(redact("key sk-proj-a1B2c3D4e5F6g7H8i9J0 bad")).toBe("key … bad");
    expect(redact("Authorization: Bearer abc")).not.toContain("abc");
    expect(redact("Phản hồi quá chậm (504)")).toBe("Phản hồi quá chậm (504)");
  });

  it("hides file names and text that an app wrote itself", () => {
    expect(redact("Không đọc được ~/Documents/thư tình cũ.md: hỏng")).toBe("Không đọc được ~/Documents/….md: hỏng");
    expect(safePath("~/Documents/Bí mật/thư tình.md")).toBe("~/Documents/….md");
    expect(appErrorMessage({ kind: "runtime", message: "hôm nay tôi buồn" })).not.toContain("buồn");
    expect(appErrorMessage({ kind: "runtime", message: "Json.parse: hôm nay" })).toBe("Json.parse");
    expect(appErrorMessage({ kind: "runtime", message: "AI_LIMIT: hôm nay" })).toBe("AI_LIMIT");
    expect(appErrorMessage({ kind: "runtime", message: "Array.remove: index out of range: 5" })).toBe("Array.remove: index out of range: 5");
  });
});

describe("log", () => {
  it("keeps the position of an app error and counts repeats", async () => {
    const error = {
      kind: "runtime" as const,
      message: "bí mật",
      exception: { message: "bí mật", type: "Exception", file: "main.atl", line: 12, col: 3, stackTrace: [{ functionName: "App.save", file: "main.atl", line: 12 }] },
    };
    logAppError("journal", error);
    logAppError("journal", error);
    const entries = await readLog();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ appId: "journal", count: 2, where: "main.atl:12:3" });
    const report = formatLogReport(entries, ["Máy: thử"]);
    expect(report).toContain("at App.save (main.atl:12)");
    expect(report).toContain("lặp 2 lần");
    expect(report).not.toContain("bí mật");
  });

  it("starts a new line when the same event comes back much later", async () => {
    vi.useFakeTimers();
    try {
      const event = { level: "warn", source: "network", event: "network.offline", message: "Mất kết nối mạng" } as const;
      logEvent(event);
      vi.setSystemTime(Date.now() + 11 * 60 * 1000);
      logEvent(event);
      expect(await readLog()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("buffers info events temporarily and promotes them only when a warn or error occurs", async () => {
    logEvent({ level: "info", source: "app", event: "app.open", message: "Mở app" });
    logEvent({ level: "info", source: "app", event: "app.open", message: "Mở app" });
    expect(await readLog()).toEqual([]);
    expect(readTempLog()).toHaveLength(1);
    expect(readTempLog()[0].count).toBe(2);

    logEvent({ level: "warn", source: "network", event: "network.offline", message: "Mất kết nối mạng" });
    expect(readTempLog()).toEqual([]);
    const entries = await readLog();
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.event)).toEqual(
      expect.arrayContaining(["app.open", "network.offline"]),
    );
  });

  it("shows and clears only the events of the current account", async () => {
    logEvent({ level: "warn", source: "app", event: "app.warn", message: "Cảnh báo app" });
    await readLog();
    setLogUser("u2");
    expect(await readLog()).toEqual([]);
    await clearLog();
    setLogUser("u1");
    expect(await readLog()).toHaveLength(1);
  });

  it("drops entries that are too old, beyond the count limit, or beyond the size limit", () => {
    const entry = (id: string, lastAt: number): LogEntry => ({
      id, user: "u1", at: lastAt, lastAt, count: 1, level: "info", source: "app", event: "x", message: "y",
    });
    const now = LOG_MAX_AGE_MS * 3;
    expect(expiredEntries([entry("old", now - LOG_MAX_AGE_MS - 1), entry("new", now)], now)).toEqual(["old"]);
    expect(expiredEntries([entry("a", now - 2), entry("b", now - 1), entry("c", now)], now, 500)).toEqual(["a"]);
    const overLimit = Array.from({ length: LOG_MAX_ENTRIES + 5 }, (_, i) => entry(`e${i}`, now - i));
    expect(expiredEntries(overLimit, now)).toEqual(["e1000", "e1001", "e1002", "e1003", "e1004"]);
  });
});
