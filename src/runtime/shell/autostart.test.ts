import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appsToAutoStart, MAX_AUTOSTART_APPS, startsWithWebos } from "./autostart";
import { rememberedWindowSize, rememberWindowSize } from "./window-size";

describe("apps that open with WebOS", () => {
  it("follows the manifest until the user chooses otherwise", () => {
    expect(startsWithWebos({ id: "a" }, {})).toBe(false);
    expect(startsWithWebos({ id: "a", autoStart: true }, {})).toBe(true);
    expect(startsWithWebos({ id: "a", autoStart: true }, { a: false })).toBe(false);
    expect(startsWithWebos({ id: "a" }, { a: true })).toBe(true);
    expect(startsWithWebos({ id: "a", mode: "cli", autoStart: true }, { a: true })).toBe(false);
  });

  it("skips apps that are gone and stops at the limit", () => {
    const apps = Object.fromEntries(
      Array.from({ length: MAX_AUTOSTART_APPS + 3 }, (_, i) => [`app-${i}`, { id: `app-${i}`, autoStart: true }]),
    );
    expect(appsToAutoStart({ ...apps, gone: undefined }, { removed: true })).toHaveLength(MAX_AUTOSTART_APPS);
  });
});

describe("remembered window sizes", () => {
  const saved = new Map<string, string>();
  beforeEach(() => {
    saved.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns the last size, and nothing for unknown apps or damaged data", () => {
    rememberWindowSize("note", 800.4, 600);
    rememberWindowSize("note", 900, 610);
    expect(rememberedWindowSize("note")).toEqual({ width: 900, height: 610 });
    expect(rememberedWindowSize("constructor")).toBeNull();
    rememberWindowSize("note", 5, Number.NaN);
    expect(rememberedWindowSize("note")).toEqual({ width: 900, height: 610 });
    saved.set([...saved.keys()][0], "{oops");
    expect(rememberedWindowSize("note")).toBeNull();
  });
});
