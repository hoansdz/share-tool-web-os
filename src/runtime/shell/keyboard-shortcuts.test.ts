import { describe, expect, it } from "vitest";
import { findMatchingShortcut, matchesShortcutEvent, parseShortcut } from "./keyboard-shortcuts";

function makeEvent(
  overrides: Partial<Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "target" | "isComposing">>,
) {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    target: null,
    isComposing: false,
    ...overrides,
  };
}

describe("keyboard-shortcuts", () => {
  it("parses modifiers and aliases", () => {
    expect(parseShortcut("Ctrl+S")).toMatchObject({ ctrl: true, alt: false, shift: false, key: "s", hasModifier: true });
    expect(parseShortcut("Ctrl+Shift+E")).toMatchObject({ ctrl: true, shift: true, key: "e", hasModifier: true });
    expect(parseShortcut("Alt+1")).toMatchObject({ alt: true, key: "1", hasModifier: true });
    expect(parseShortcut("Esc")).toMatchObject({ hasModifier: false, key: "escape" });
    expect(parseShortcut("Enter")).toMatchObject({ hasModifier: false, key: "enter" });
    expect(parseShortcut("   ")).toBeNull();
  });

  it("matches keyboard events including Digit/Key code fallbacks", () => {
    expect(matchesShortcutEvent(makeEvent({ key: "s", ctrlKey: true }), "Ctrl+S")).toBe(true);
    expect(matchesShortcutEvent(makeEvent({ key: "S", metaKey: true }), "Ctrl+S")).toBe(true);
    expect(matchesShortcutEvent(makeEvent({ key: "e", ctrlKey: true, shiftKey: true }), "Ctrl+Shift+E")).toBe(true);
    expect(matchesShortcutEvent(makeEvent({ key: "e", ctrlKey: true }), "Ctrl+Shift+E")).toBe(false);
    expect(matchesShortcutEvent(makeEvent({ key: "¡", code: "Digit1", altKey: true }), "Alt+1")).toBe(true);
    expect(matchesShortcutEvent(makeEvent({ key: "Escape" }), "Escape")).toBe(true);
  });

  it("ignores IME composition and bare shortcuts inside editable fields", () => {
    const shortcuts = [
      { id: "calc.eval", shortcut: "Enter" },
      { id: "note.new", shortcut: "Ctrl+N" },
    ];
    const inputTarget = { tagName: "INPUT", isContentEditable: false } as unknown as EventTarget;
    const textarea = { tagName: "TEXTAREA", isContentEditable: false } as unknown as EventTarget;
    const chipInput = {
      tagName: "INPUT", type: "text", isContentEditable: false, hasAttribute: (name: string) => name === "data-handles-enter",
    } as unknown as EventTarget;
    const bare = [...shortcuts, { id: "clear", shortcut: "Escape" }, { id: "next", shortcut: "n" }];

    // Enter submits a one-line field; every other bare key stays with the field.
    expect(findMatchingShortcut(makeEvent({ key: "Enter", target: inputTarget }), bare)?.id).toBe("calc.eval");
    expect(findMatchingShortcut(makeEvent({ key: "Enter", target: textarea }), bare)).toBeNull();
    expect(findMatchingShortcut(makeEvent({ key: "Enter", target: chipInput }), bare)).toBeNull();
    expect(findMatchingShortcut(makeEvent({ key: "Escape", target: inputTarget }), bare)).toBeNull();
    expect(findMatchingShortcut(makeEvent({ key: "n", target: inputTarget }), bare)).toBeNull();
    expect(findMatchingShortcut(makeEvent({ key: "Enter", target: null }), shortcuts)?.id).toBe("calc.eval");
    expect(findMatchingShortcut(makeEvent({ key: "n", ctrlKey: true, target: inputTarget }), shortcuts)?.id).toBe("note.new");
    expect(findMatchingShortcut(makeEvent({ key: "n", ctrlKey: true, isComposing: true }), shortcuts)).toBeNull();
  });
});
