export interface AutolangSourcePosition {
  /** 1-based line number */
  line: number;
  /** 1-based Unicode code point column */
  column: number;
}

export interface AutolangSourceRange {
  startLine: number;
  startColumn: number;
  endLine?: number;
  endColumn?: number;
}

export interface Utf16Range {
  /** 0-based inclusive UTF-16 offset */
  start: number;
  /** 0-based exclusive UTF-16 offset */
  end: number;
  /** 1-based line number */
  line: number;
  /** 1-based UTF-16 column */
  column: number;
  /** 1-based end line number */
  endLine: number;
  /** 1-based exclusive UTF-16 end column */
  endColumn: number;
}

/**
 * Converts a 1-based Unicode code point column on a single line (without trailing LF)
 * into a 0-based UTF-16 code unit offset relative to the start of that line.
 * Handles surrogate pairs (emoji outside BMP), tabs, ASCII, and Vietnamese text safely.
 */
export function codePointColumnToUtf16OffsetInLine(lineText: string, column1Based: number): number {
  const safeCol = Math.max(1, Math.trunc(Number.isFinite(column1Based) ? column1Based : 1));
  // Strip trailing CR from CRLF lines so positions never land after `\r`.
  const effectiveLen =
    lineText.length > 0 && lineText.charCodeAt(lineText.length - 1) === 13
      ? lineText.length - 1
      : lineText.length;

  let codePointsSeen = 0;
  let utf16Index = 0;
  const targetIndex = safeCol - 1;

  while (utf16Index < effectiveLen && codePointsSeen < targetIndex) {
    const code = lineText.codePointAt(utf16Index);
    if (code === undefined) break;
    utf16Index += code > 0xffff ? 2 : 1;
    codePointsSeen += 1;
  }
  return utf16Index;
}

/**
 * Converts a 0-based UTF-16 code unit offset relative to line start into a 1-based
 * Unicode code point column.
 */
export function utf16OffsetToCodePointColumnInLine(lineText: string, utf16Offset: number): number {
  const safeOffset = Math.max(0, Math.min(Math.trunc(utf16Offset), lineText.length));
  let codePoints = 0;
  let i = 0;
  while (i < safeOffset) {
    const code = lineText.codePointAt(i);
    if (code === undefined) break;
    i += code > 0xffff ? 2 : 1;
    codePoints += 1;
  }
  return codePoints + 1;
}

function splitLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function getLineSlice(text: string, starts: number[], line1Based: number): {
  start: number;
  end: number;
  text: string;
} {
  const maxLine = Math.max(1, starts.length);
  const clampedLine = Math.max(1, Math.min(Math.trunc(line1Based), maxLine));
  const start = starts[clampedLine - 1];
  const nextStart = clampedLine < starts.length ? starts[clampedLine] : text.length;
  const rawEnd = clampedLine < starts.length ? nextStart - 1 : nextStart;
  const end = rawEnd > start && text.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
  return { start, end, text: text.slice(start, end) };
}

/**
 * Converts an Autolang compiler position (1-based line, 1-based Unicode code point column)
 * into a safe 0-based UTF-16 offset within `source`. Never throws on out-of-range inputs.
 */
export function autolangPositionToUtf16Offset(source: string, line: number, column = 1): number {
  if (!source) return 0;
  const starts = splitLineStarts(source);
  const safeLine = Number.isFinite(line) ? Math.trunc(line) : 1;
  if (safeLine > starts.length) return source.length;
  const slice = getLineSlice(source, starts, safeLine);
  return slice.start + codePointColumnToUtf16OffsetInLine(slice.text, column);
}

/**
 * Converts an Autolang compiler diagnostic range (1-based line/col, Unicode code points,
 * exclusive end position) into a clamped UTF-16 offset range and 1-based UTF-16 coordinates.
 */
export function autolangRangeToUtf16Range(source: string, range: AutolangSourceRange): Utf16Range {
  const starts = splitLineStarts(source);
  const maxLine = Math.max(1, starts.length);

  const safeStartLine = Math.max(1, Math.min(Math.trunc(Number.isFinite(range.startLine) ? range.startLine : 1), maxLine));
  const safeStartCol = Math.max(1, Math.trunc(Number.isFinite(range.startColumn) ? range.startColumn : 1));
  const startSlice = getLineSlice(source, starts, safeStartLine);
  const startColOffset = codePointColumnToUtf16OffsetInLine(startSlice.text, safeStartCol);
  const startOffset = Math.min(source.length, startSlice.start + startColOffset);

  const hasEnd =
    range.endLine !== undefined &&
    Number.isFinite(range.endLine) &&
    range.endColumn !== undefined &&
    Number.isFinite(range.endColumn);

  let endLine = safeStartLine;
  let endColOffset = startColOffset;
  let endOffset = startOffset;

  if (hasEnd) {
    endLine = Math.max(safeStartLine, Math.min(Math.trunc(range.endLine!), maxLine));
    const endSlice = getLineSlice(source, starts, endLine);
    endColOffset = codePointColumnToUtf16OffsetInLine(endSlice.text, range.endColumn!);
    endOffset = Math.max(startOffset, Math.min(source.length, endSlice.start + endColOffset));
  }

  return {
    start: startOffset,
    end: endOffset,
    line: safeStartLine,
    column: startColOffset + 1,
    endLine,
    endColumn: endColOffset + 1,
  };
}

/**
 * Converts a 0-based UTF-16 offset in `source` into an Autolang compiler
 * position (1-based line, 1-based Unicode code point column).
 */
export function utf16OffsetToAutolangPosition(source: string, offset: number): AutolangSourcePosition {
  const safe = Math.max(0, Math.min(Math.trunc(Number.isFinite(offset) ? offset : 0), source.length));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < safe; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  const lineText = source.slice(lineStart, safe);
  return {
    line,
    column: utf16OffsetToCodePointColumnInLine(lineText, lineText.length),
  };
}
