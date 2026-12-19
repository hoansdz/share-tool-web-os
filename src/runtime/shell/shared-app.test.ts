import { describe, expect, it, vi } from "vitest";
import {
  assertValidSharedAppId,
  navigateToMobileApp,
  takeMobileFile,
  buildSharedAppPath,
  buildSharedAppUrl,
  buildSharedQueryPath,
  isValidSharedAppId,
  parseSharedAppId,
} from "./shared-app";

describe("shared app links", () => {
  it("builds /share and query links", () => {
    expect(buildSharedAppPath("note")).toBe("/share/note");
    expect(buildSharedQueryPath("focus-clock")).toBe("/?shared=focus-clock");
    expect(buildSharedAppUrl("calculator", "https://webos.example")).toBe(
      "https://webos.example/share/calculator",
    );
    expect(buildSharedAppUrl("calculator", "https://webos.example/")).toBe(
      "https://webos.example/share/calculator",
    );
  });

  it("validates app ids used in public links", () => {
    expect(isValidSharedAppId("note")).toBe(true);
    expect(isValidSharedAppId("focus-clock-2")).toBe(true);
    expect(isValidSharedAppId("a")).toBe(false);
    expect(isValidSharedAppId("Note")).toBe(false);
    expect(isValidSharedAppId("../secret")).toBe(false);
    expect(isValidSharedAppId("note/extra")).toBe(false);
    expect(() => assertValidSharedAppId(" bad id ")).toThrow("Mã ứng dụng chia sẻ không hợp lệ.");
  });

  it("parses repeated or single search params", () => {
    expect(parseSharedAppId("note")).toBe("note");
    expect(parseSharedAppId(["note", "other"])).toBe("note");
    expect(parseSharedAppId(" note ")).toBe("note");
    expect(parseSharedAppId("Note")).toBeNull();
    expect(parseSharedAppId(undefined)).toBeNull();
  });
});

it("navigates by URL and hands a file to the new app once without exposing its path", () => {
  const items = new Map<string, string>();
  const location = { hash: "", assign: vi.fn() };
  vi.stubGlobal("window", { location });
  vi.stubGlobal("sessionStorage", {
    setItem: (k: string, v: string) => items.set(k, v),
    getItem: (k: string) => items.get(k),
    removeItem: (k: string) => items.delete(k),
  });
  try {
    navigateToMobileApp("note", "me");
    expect(location.assign).toHaveBeenCalledWith("/share/note");
    navigateToMobileApp("editor", "me", "/home/private.txt");
    const url = location.assign.mock.calls[1][0];
    expect(url).toMatch(/^\/share\/editor#launch=[a-f0-9-]{36}$/);
    location.hash = url.slice(url.indexOf("#"));
    expect(takeMobileFile("editor", "me")).toBe("/home/private.txt");
    expect(takeMobileFile("editor", "me")).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
