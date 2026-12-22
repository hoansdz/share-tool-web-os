export interface RegisteredShortcut {
  id: string;
  shortcut: string;
}

export interface ParsedShortcut {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  mod: boolean;
  key: string;
  hasModifier: boolean;
}

const KEY_ALIASES: Record<string, string> = {
  esc: "escape",
  escape: "escape",
  return: "enter",
  enter: "enter",
  space: " ",
  spacebar: " ",
  del: "delete",
  delete: "delete",
  bs: "backspace",
  backspace: "backspace",
  tab: "tab",
  up: "arrowup",
  arrowup: "arrowup",
  down: "arrowdown",
  arrowdown: "arrowdown",
  left: "arrowleft",
  arrowleft: "arrowleft",
  right: "arrowright",
  arrowright: "arrowright",
  plus: "+",
  minus: "-",
};

function normalizeKey(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return KEY_ALIASES[lower] ?? lower;
}

export function parseShortcut(shortcut: string): ParsedShortcut | null {
  const cleaned = shortcut.trim();
  if (!cleaned) return null;

  const parts = cleaned
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let mod = false;
  let key = "";

  for (const part of parts) {
    const token = part.toLowerCase();
    if (token === "ctrl" || token === "control") {
      ctrl = true;
    } else if (token === "alt" || token === "option") {
      alt = true;
    } else if (token === "shift") {
      shift = true;
    } else if (token === "meta" || token === "cmd" || token === "command" || token === "super") {
      meta = true;
    } else if (token === "mod") {
      mod = true;
    } else {
      key = normalizeKey(part);
    }
  }

  // Handle literal "+" as the key (e.g. "Ctrl++" or "+")
  if (!key && cleaned.endsWith("+")) {
    key = "+";
  }
  if (!key) return null;

  return {
    ctrl,
    alt,
    shift,
    meta,
    mod,
    key,
    hasModifier: ctrl || alt || meta || mod,
  };
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown };
  const tag = typeof el.tagName === "string" ? el.tagName.toLowerCase() : "";
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function") {
    try {
      if (el.closest('[contenteditable="true"], [role="textbox"]')) return true;
    } catch {
      /* ignore non-DOM targets */
    }
  }
  return false;
}

const NON_TEXT_INPUT_TYPES = new Set(["button", "submit", "reset", "file", "image", "color", "checkbox", "radio"]);

/**
 * Enter does nothing by itself in a one-line text field, so an app may use it to
 * submit. Fields that handle Enter themselves opt out with `data-handles-enter`.
 */
function acceptsEnterShortcut(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; type?: string; hasAttribute?: (name: string) => boolean } | null;
  if (typeof el?.tagName !== "string" || el.tagName.toLowerCase() !== "input") return false;
  if (NON_TEXT_INPUT_TYPES.has(el.type ?? "text")) return false;
  return !el.hasAttribute?.("data-handles-enter");
}

export function matchesShortcutEvent(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">,
  shortcut: string,
): boolean {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return false;

  const eventKey = normalizeKey(event.key);
  const eventCode = event.code ? event.code.toLowerCase() : "";

  const wantsCtrlOrMeta = parsed.ctrl || parsed.mod;
  if (wantsCtrlOrMeta) {
    if (!(event.ctrlKey || event.metaKey)) return false;
  } else if (parsed.meta) {
    if (!event.metaKey) return false;
  } else if (event.ctrlKey || event.metaKey) {
    return false;
  }

  if (parsed.alt !== event.altKey) return false;
  if (parsed.shift !== event.shiftKey) return false;

  if (eventKey === parsed.key) return true;
  // Support Digit1..Digit9 and KeyA..KeyZ when Alt/Ctrl produces composed symbols on some layouts.
  if (parsed.key.length === 1 && parsed.key >= "0" && parsed.key <= "9" && eventCode === `digit${parsed.key}`) {
    return true;
  }
  if (parsed.key.length === 1 && parsed.key >= "a" && parsed.key <= "z" && eventCode === `key${parsed.key}`) {
    return true;
  }
  if (parsed.key === " " && eventCode === "space") return true;
  return false;
}

export function findMatchingShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "target" | "isComposing">,
  shortcuts: readonly RegisteredShortcut[],
): RegisteredShortcut | null {
  if (event.isComposing || shortcuts.length === 0) return null;
  const editable = isEditableTarget(event.target);

  for (const entry of shortcuts) {
    const parsed = parseShortcut(entry.shortcut);
    if (!parsed) continue;
    // Bare keys (e.g. Escape, letters) must not hijack text inputs.
    if (editable && !parsed.hasModifier && !(parsed.key === "enter" && acceptsEnterShortcut(event.target))) continue;
    if (matchesShortcutEvent(event, entry.shortcut)) {
      return entry;
    }
  }
  return null;
}
