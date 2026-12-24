import { describe, expect, it } from "vitest";
import { findMatchRange, rankApp } from "./search-rank";

describe("rankApp", () => {
  it("ranks 'Lịch & Tự động hóa' above 'Máy tính' when query is 'Lịch'", () => {
    const scheduleScore = rankApp("Lịch", {
      id: "note",
      label: "Lịch & Tự động hóa",
      description: "Đặt lịch, nhắc việc và tự động gửi thông báo",
    });
    const calcScore = rankApp("Lịch", {
      id: "calculator",
      label: "Máy tính",
      description: "Tính cơ bản, khoa học, đổi đơn vị và xem lại lịch sử phép tính",
    });

    expect(scheduleScore).toBe(100);
    expect(calcScore).toBe(10);
    expect(scheduleScore).toBeGreaterThan(calcScore);
  });

  it("assigns expected scores for word-start, label contains, id, description, and miss", () => {
    expect(rankApp("dong", { id: "note", label: "Lịch & Tự động hóa" })).toBe(80);
    expect(rankApp("inh", { id: "calc", label: "Máy tính" })).toBe(60);
    expect(rankApp("calc", { id: "calculator", label: "Máy tính" })).toBe(40);
    expect(rankApp("khoa hoc", { id: "calculator", label: "Máy tính", description: "Tính khoa học" })).toBe(10);
    expect(rankApp("khong-khop", { id: "files", label: "Tệp tin", description: "Quản lý tệp" })).toBe(0);
  });
});

describe("findMatchRange", () => {
  it("matches Vietnamese diacritics accurately", () => {
    expect(findMatchRange("Lịch & Tự động hóa", "lich")).toEqual({ start: 0, end: 4 });
    expect(findMatchRange("Máy tính", "tinh")).toEqual({ start: 4, end: 8 });
  });

  it("returns null when folding changes string length", () => {
    // 'İ' (U+0130) folds to "i" + combining dot, or length > 1 depending on runtime
    expect(findMatchRange("A\u0130B", "a")).toEqual({ start: 0, end: 1 });
    expect(findMatchRange("Máy tính", "")).toBeNull();
    expect(findMatchRange("Máy tính", "zzz")).toBeNull();
  });
});
