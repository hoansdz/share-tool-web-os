import { describe, expect, it } from "vitest";
import { hasUnsavedDraft, hasUnsavedWindow, warnBeforeUnload } from "./unsaved-guard";

describe("unsaved guard", () => {
  it("asks only while something is unsaved, and stops after cleanup", () => {
    const target = new EventTarget();
    let unsaved = false;
    const stop = warnBeforeUnload(() => unsaved, target);
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    unsaved = true;
    expect(leave()).toBe(true);
    stop();
    expect(leave()).toBe(false);
  });

  it("detects dirty windows and drafts", () => {
    expect(hasUnsavedWindow({ a: {}, b: { dirty: false } })).toBe(false);
    expect(hasUnsavedWindow({ a: {}, b: { dirty: true } })).toBe(true);
    expect(hasUnsavedDraft({ "/a": "x" }, { "/a": "x", "/b": "y" })).toBe(false);
    expect(hasUnsavedDraft({ "/a": "x2" }, { "/a": "x" })).toBe(true);
  });
});
