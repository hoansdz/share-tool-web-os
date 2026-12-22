export type LineEnding = "\n" | "\r\n" | "\r";

/** The line ending used most in `text`; `"\n"` when there is none. */
export function detectLineEnding(text: string): LineEnding {
  if (!text.includes("\r")) return "\n";
  let crlf = 0;
  let cr = 0;
  let lf = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf += 1;
        i += 1;
      } else cr += 1;
    } else if (code === 10) lf += 1;
  }
  if (crlf > lf && crlf >= cr) return "\r\n";
  return cr > lf ? "\r" : "\n";
}

/** A textarea only holds `\n`, so its offsets match this text and not a CRLF file. */
export function toEditorText(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

/** Writes editor text back with the line ending the file had. */
export function fromEditorText(text: string, ending: LineEnding): string {
  return ending === "\n" ? text : text.replace(/\n/g, ending);
}

/** Maps an offset in the file's text to the same place in the editor text. */
export function toEditorOffset(fileText: string, offset: number): number {
  let removed = 0;
  for (let i = fileText.indexOf("\r\n"); i >= 0 && i + 1 < offset; i = fileText.indexOf("\r\n", i + 2)) removed += 1;
  return offset - removed;
}

/** Maps an offset in the editor text to the same place in the file's text. */
export function toFileOffset(fileText: string, offset: number): number {
  let result = offset;
  for (let i = fileText.indexOf("\r\n"); i >= 0 && i < result; i = fileText.indexOf("\r\n", i + 2)) result += 1;
  return result;
}

/** Same as `toEditorOffset` for sorted ranges, in one pass. */
export function toEditorRanges<T extends { start: number; end: number }>(fileText: string, ranges: readonly T[]): readonly T[] {
  let next = fileText.indexOf("\r\n");
  if (next < 0) return ranges;
  let removed = 0;
  return ranges.map((range) => {
    while (next >= 0 && next + 1 < range.start) {
      removed += 1;
      next = fileText.indexOf("\r\n", next + 2);
    }
    let inside = 0;
    for (let i = next; i >= 0 && i + 1 < range.end; i = fileText.indexOf("\r\n", i + 2)) inside += 1;
    return { ...range, start: range.start - removed, end: range.end - removed - inside };
  });
}
