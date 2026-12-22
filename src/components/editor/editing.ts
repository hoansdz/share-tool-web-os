export interface EditResult {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

/**
 * Detect the dominant indentation unit (`"\t"`, `"    "`, or `"  "`) from document text.
 * Defaults to 4 spaces for Autolang (`.atl` / `atl`) and 2 spaces otherwise.
 */
export function detectIndentUnit(text: string, language?: string): string {
  const isAtl = Boolean(language && (language.toLowerCase() === "atl" || language.toLowerCase().endsWith(".atl")));
  const fallback = isAtl ? "    " : "  ";

  let tabLines = 0;
  let twoSpaceHits = 0;
  let fourSpaceHits = 0;
  let prevSpaces = 0;

  const lines = text.split("\n");
  const limit = Math.min(lines.length, 200);
  for (let i = 0; i < limit; i += 1) {
    const line = lines[i];
    if (!line || line.trim().length === 0) continue;

    if (line.charCodeAt(0) === 9) {
      tabLines += 1;
      prevSpaces = 0;
      continue;
    }

    let spaces = 0;
    while (spaces < line.length && line.charCodeAt(spaces) === 32) {
      spaces += 1;
    }

    if (spaces > 0) {
      const diff = spaces - prevSpaces;
      if (diff === 2) twoSpaceHits += 1;
      else if (diff === 4) fourSpaceHits += 1;
      else if (spaces % 4 === 0) fourSpaceHits += 0.5;
      else if (spaces % 2 === 0) twoSpaceHits += 0.5;
    }
    prevSpaces = spaces;
  }

  if (tabLines > 0 && tabLines >= twoSpaceHits && tabLines >= fourSpaceHits) {
    return "\t";
  }
  if (fourSpaceHits > twoSpaceHits) return "    ";
  if (twoSpaceHits > fourSpaceHits) return "  ";
  return fallback;
}

function getLineStart(text: string, offset: number): number {
  const idx = text.lastIndexOf("\n", Math.max(0, offset - 1));
  return idx < 0 ? 0 : idx + 1;
}

function getLineEnd(text: string, offset: number): number {
  const idx = text.indexOf("\n", offset);
  return idx < 0 ? text.length : idx;
}

function getLeadingWhitespace(line: string): string {
  let end = 0;
  while (end < line.length && (line.charCodeAt(end) === 32 || line.charCodeAt(end) === 9)) {
    end += 1;
  }
  return line.slice(0, end);
}

function computeOutdentLength(line: string, indentUnit: string): number {
  if (line.length === 0) return 0;
  if (indentUnit === "\t") {
    if (line.startsWith("\t")) return 1;
    let spaces = 0;
    while (spaces < 2 && spaces < line.length && line.charCodeAt(spaces) === 32) {
      spaces += 1;
    }
    return spaces;
  }
  if (line.startsWith(indentUnit)) return indentUnit.length;
  if (line.startsWith("\t")) return 1;
  let spaces = 0;
  while (spaces < indentUnit.length && spaces < line.length && line.charCodeAt(spaces) === 32) {
    spaces += 1;
  }
  return spaces;
}

/**
 * Apply Tab / Shift+Tab indentation to a text range.
 * - Single caret + Tab: inserts one `indentUnit`.
 * - Single caret + Shift+Tab: outdents the current line.
 * - Selection: indents/outdents all touched lines while keeping the selection.
 *   Does not touch a final line whose selection ends at column 1 (right after `\n`).
 */
export function applyTabEdit(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  indentUnit: string,
  shift: boolean,
): EditResult {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));

  // Single caret Tab inserts one indent unit directly at caret.
  if (start === end && !shift) {
    const next = text.slice(0, start) + indentUnit + text.slice(end);
    const caret = start + indentUnit.length;
    return { text: next, selectionStart: caret, selectionEnd: caret };
  }

  const blockStart = getLineStart(text, start);
  let effectiveEnd = end;
  if (end > start && text.charCodeAt(end - 1) === 10) {
    // Selection ends at column 1 of the next line; exclude that trailing line.
    effectiveEnd = end - 1;
  }
  const blockEnd = getLineEnd(text, effectiveEnd);
  const block = text.slice(blockStart, blockEnd);
  const lines = block.split("\n");

  let newStart = start;
  let newEnd = end;
  let runningOffset = blockStart;
  const transformedLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineStart = runningOffset;
    const lineEnd = lineStart + line.length;

    if (!shift) {
      transformedLines.push(indentUnit + line);
      const added = indentUnit.length;
      if (lineStart < start) {
        newStart += added;
      }
      if (lineStart < end || (start === end && lineStart === start)) {
        newEnd += added;
      }
    } else {
      const removed = computeOutdentLength(line, indentUnit);
      transformedLines.push(line.slice(removed));
      if (removed > 0) {
        if (lineStart < start) {
          newStart -= Math.min(removed, start - lineStart);
        }
        if (lineStart < end) {
          newEnd -= Math.min(removed, end - lineStart);
        }
      }
    }

    runningOffset = lineEnd + 1;
  }

  const nextText = text.slice(0, blockStart) + transformedLines.join("\n") + text.slice(blockEnd);
  const clampedStart = Math.max(blockStart, Math.min(newStart, nextText.length));
  const clampedEnd = Math.max(clampedStart, Math.min(newEnd, nextText.length));
  return {
    text: nextText,
    selectionStart: clampedStart,
    selectionEnd: clampedEnd,
  };
}

/**
 * Apply smart Enter indentation:
 * - Preserves current line's leading whitespace.
 * - Adds one `indentUnit` when the text before the caret ends with `{`, `[`, or `(`.
 * - Splits `{|}` over three lines with the caret on the indented middle line.
 */
export function applyEnterEdit(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  indentUnit: string,
): EditResult {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));

  const lineStart = getLineStart(text, start);
  const beforeCaretOnLine = text.slice(lineStart, start);
  const baseIndent = getLeadingWhitespace(beforeCaretOnLine);
  const trimmedBefore = beforeCaretOnLine.trimEnd();
  const prevChar = trimmedBefore.length > 0 ? trimmedBefore[trimmedBefore.length - 1] : "";
  const nextChar = end < text.length ? text[end] : "";

  if (prevChar === "{" && nextChar === "}") {
    const insert = `\n${baseIndent}${indentUnit}\n${baseIndent}`;
    const caret = start + 1 + baseIndent.length + indentUnit.length;
    return {
      text: text.slice(0, start) + insert + text.slice(end),
      selectionStart: caret,
      selectionEnd: caret,
    };
  }

  const shouldIndent = prevChar === "{" || prevChar === "[" || prevChar === "(";
  const nextIndent = shouldIndent ? baseIndent + indentUnit : baseIndent;
  const insert = `\n${nextIndent}`;
  const caret = start + insert.length;
  return {
    text: text.slice(0, start) + insert + text.slice(end),
    selectionStart: caret,
    selectionEnd: caret,
  };
}

export interface EditSnapshot {
  text: string;
  start: number;
  end: number;
}

export const MAX_UNDO_HISTORY = 200;
const MAX_TRACKED_BUFFERS = 24;

interface BufferHistory {
  undo: EditSnapshot[];
  redo: EditSnapshot[];
  /** Text on screen when the buffer was last left. */
  text: string;
}

/**
 * Undo/redo stacks kept per file, so switching tabs doesn't lose them. Text replaced from
 * outside the editor (replace all, format, rename, reload from disk) becomes one undo step.
 */
export class EditHistoryStore {
  private readonly buffers = new Map<string, BufferHistory>();
  private current: BufferHistory = { undo: [], redo: [], text: "" };

  constructor(private fileId: string) {
    this.buffers.set(fileId, this.current);
  }

  get undoStack(): EditSnapshot[] {
    return this.current.undo;
  }

  get redoStack(): EditSnapshot[] {
    return this.current.redo;
  }

  push(snapshot: EditSnapshot): void {
    this.current.undo.push(snapshot);
    if (this.current.undo.length > MAX_UNDO_HISTORY) this.current.undo.shift();
    this.current.redo = [];
  }

  /** Shows `nextText` for `fileId`; `shown` is what the editor displayed until now. */
  load(fileId: string, nextText: string, shown: EditSnapshot): void {
    let previous = shown;
    if (fileId !== this.fileId) {
      this.current.text = shown.text;
      const known = this.buffers.get(fileId);
      this.fileId = fileId;
      this.current = known ?? { undo: [], redo: [], text: nextText };
      // Re-inserting keeps the map ordered by last use.
      this.buffers.delete(fileId);
      this.buffers.set(fileId, this.current);
      if (this.buffers.size > MAX_TRACKED_BUFFERS) {
        this.buffers.delete(this.buffers.keys().next().value as string);
      }
      previous = { text: this.current.text, start: 0, end: 0 };
    }
    // An untouched empty editor is a file still loading; undo must not go back to it.
    const stillLoading = previous.text === "" && this.current.undo.length === 0 && this.current.redo.length === 0;
    if (previous.text !== nextText && !stillLoading) this.push(previous);
  }
}
