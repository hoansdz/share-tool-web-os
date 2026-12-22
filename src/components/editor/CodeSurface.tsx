"use client";

import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { detectLanguage, tokenizeLine, type CodeLanguage, type CodeToken, type TokenKind } from "@/lib/code-formatter";
import { cn } from "@/lib/cn";
import { applyEnterEdit, applyTabEdit, detectIndentUnit, EditHistoryStore, type EditSnapshot } from "./editing";
import { detectLineEnding, fromEditorText, toEditorRanges, toEditorText, toFileOffset } from "./line-endings";

const MAX_HIGHLIGHT_WRAP_CHARS = 80_000;
const MAX_HIGHLIGHT_VIRTUAL_CHARS = 500_000;
const OVERSCAN_LINES = 16;

const TOKEN_CLASS: Record<TokenKind, string> = {
  plain: "text-[var(--os-fg)]",
  keyword: "font-semibold text-[#7c3aed]",
  string: "text-[#0f766e]",
  comment: "italic text-[#64748b]",
  number: "text-[#c2410c]",
  tag: "font-medium text-[#2563eb]",
  attr: "text-[#0369a1]",
  operator: "text-[#475569]",
};

function caretPosition(text: string, index: number): { line: number; col: number } {
  const safe = Math.max(0, Math.min(index, text.length));
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < safe; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastBreak = i;
    }
  }
  return { line, col: safe - lastBreak };
}

export function lineColumnToOffset(text: string, targetLine: number, targetColumn = 1): number {
  const safeLine = Math.max(1, Math.trunc(targetLine));
  const safeCol = Math.max(1, Math.trunc(targetColumn));
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < text.length && line < safeLine; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  let lineEnd = text.indexOf("\n", lineStart);
  if (lineEnd < 0) lineEnd = text.length;
  return Math.min(lineEnd, lineStart + safeCol - 1);
}

export interface CodeLineDiagnostic {
  line: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  code?: string;
  severity: "error" | "warn" | "info";
  message: string;
}

interface CodeDiagnosticRange {
  start: number;
  end: number;
  severity: "error" | "warn" | "info";
}

export interface CodeRevealTarget {
  line: number;
  column?: number;
  length?: number;
  focus?: boolean;
  seq: number;
}

export interface CodeSearchRange {
  start: number;
  end: number;
}

export interface CodeSurfaceHandle {
  replaceRange(start: number, end: number, insertText: string): void;
  undo(): void;
  redo(): void;
}

const UNDO_COALESCE_MS = 400;

function findFirstMatchIndex(matches: readonly CodeSearchRange[], offset: number): number {
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (matches[mid].end <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function findDiagnosticSeverity(
  diagRanges: readonly CodeDiagnosticRange[] | undefined,
  offset: number,
): "error" | "warn" | "info" | null {
  if (!diagRanges || diagRanges.length === 0) return null;
  let best: "error" | "warn" | "info" | null = null;
  const rank: Record<"error" | "warn" | "info", number> = { info: 1, warn: 2, error: 3 };
  for (let i = 0; i < diagRanges.length; i += 1) {
    const d = diagRanges[i];
    if (d.start <= offset && offset < d.end) {
      if (!best || rank[d.severity] > rank[best]) {
        best = d.severity;
      }
    }
  }
  return best;
}

function diagnosticUnderlineClass(severity: "error" | "warn" | "info" | null): string {
  if (severity === "error") return "underline decoration-wavy decoration-[#e11d48] underline-offset-2";
  if (severity === "warn") return "underline decoration-wavy decoration-[#d97706] underline-offset-2";
  if (severity === "info") return "underline decoration-wavy decoration-[#2563eb] underline-offset-2";
  return "";
}

function renderLineTokens(
  tokens: readonly CodeToken[],
  lineStart: number,
  lineEnd: number,
  searchMatches: readonly CodeSearchRange[] | undefined,
  activeSearchIndex: number,
  diagRanges?: readonly CodeDiagnosticRange[],
): ReactNode {
  const hasDiagOnLine = Boolean(
    diagRanges && diagRanges.some((d) => d.end > lineStart && d.start < lineEnd),
  );
  const hasSearchOnLine = (() => {
    if (!searchMatches || searchMatches.length === 0) return false;
    const matchIdx = findFirstMatchIndex(searchMatches, lineStart);
    return matchIdx < searchMatches.length && searchMatches[matchIdx].start < lineEnd;
  })();

  if (!hasSearchOnLine && !hasDiagOnLine) {
    return tokens.map((tok, tokIdx) => (
      <span key={tokIdx} className={TOKEN_CLASS[tok.kind]}>
        {tok.text}
      </span>
    ));
  }

  const lineDiags = hasDiagOnLine
    ? diagRanges!.filter((d) => d.end > lineStart && d.start < lineEnd)
    : undefined;

  let matchIdx = searchMatches ? findFirstMatchIndex(searchMatches, lineStart) : 0;
  const nodes: ReactNode[] = [];
  let cursor = lineStart;

  for (let tokIdx = 0; tokIdx < tokens.length; tokIdx += 1) {
    const tok = tokens[tokIdx];
    const tokEnd = cursor + tok.text.length;
    let segStart = cursor;

    while (segStart < tokEnd) {
      let nextCut = tokEnd;
      let isMatch = false;
      let isActive = false;

      if (searchMatches && matchIdx < searchMatches.length) {
        while (matchIdx < searchMatches.length && searchMatches[matchIdx].end <= segStart) {
          matchIdx += 1;
        }
        if (matchIdx < searchMatches.length) {
          const m = searchMatches[matchIdx];
          if (m.start <= segStart && m.end > segStart) {
            nextCut = Math.min(nextCut, m.end);
            isMatch = true;
            isActive = matchIdx === activeSearchIndex;
          } else if (m.start < nextCut) {
            nextCut = m.start;
          }
        }
      }

      if (lineDiags) {
        for (let dIdx = 0; dIdx < lineDiags.length; dIdx += 1) {
          const d = lineDiags[dIdx];
          if (d.start > segStart && d.start < nextCut) nextCut = d.start;
          if (d.end > segStart && d.end < nextCut) nextCut = d.end;
        }
      }

      const slice = tok.text.slice(segStart - cursor, nextCut - cursor);
      const sev = findDiagnosticSeverity(lineDiags, segStart);
      nodes.push(
        <span
          key={`${tokIdx}-${segStart}`}
          className={cn(
            TOKEN_CLASS[tok.kind],
            isMatch && (isActive ? "rounded-[2px] bg-[#fb923c]/55 ring-1 ring-[#ea580c]" : "rounded-[2px] bg-[#fde047]/45"),
            diagnosticUnderlineClass(sev),
          )}
        >
          {slice}
        </span>,
      );
      segStart = nextCut;
    }

    cursor = tokEnd;
  }

  return nodes;
}

export interface CodeSurfaceProps {
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  surfaceRef?: React.RefObject<CodeSurfaceHandle | null>;
  bufferKey: string;
  initialText: string;
  language?: string;
  fontSize?: number;
  wrap?: boolean;
  readOnly?: boolean;
  lineNumbers?: boolean;
  highlight?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
  lineDiagnostics?: readonly CodeLineDiagnostic[];
  revealTarget?: CodeRevealTarget | null;
  searchMatches?: readonly CodeSearchRange[];
  activeSearchIndex?: number;
  onChangeText(next: string): void;
  onCursorChange?(caret: { line: number; col: number; lineCount: number }): void;
  onCaretOffsetChange?(info: {
    text: string;
    offset: number;
    line: number;
    col: number;
    topPx: number;
    leftPx: number;
    reason: "edit" | "select";
  }): void;
  onKeyDownIntercept?(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean;
  onBlur?(): void;
  onCompleteShortcut?(info: {
    text: string;
    offset: number;
    line: number;
    col: number;
    topPx: number;
    leftPx: number;
  }): void;
  onDefinitionShortcut?(offset: number): void;
  onReferencesShortcut?(offset: number): void;
  onRenameShortcut?(offset: number): void;
  onSaveShortcut?(): void;
  onFormatShortcut?(): void;
  onFindShortcut?(selectedText?: string): void;
  onReplaceShortcut?(selectedText?: string): void;
  overlay?: ReactNode;
}

/**
 * Shared high-performance code editor surface with synchronized line-number
 * gutter and pure-React per-line syntax highlighting.
 */
export const CodeSurface = memo(function CodeSurface({
  inputRef,
  surfaceRef,
  bufferKey,
  initialText: fileText,
  language = "txt",
  fontSize = 12,
  wrap = false,
  readOnly = false,
  lineNumbers = true,
  highlight = true,
  placeholder,
  ariaLabel = "Trình soạn thảo mã nguồn",
  className,
  style,
  lineDiagnostics,
  revealTarget,
  searchMatches: fileSearchMatches,
  activeSearchIndex = -1,
  onChangeText,
  onCursorChange,
  onCaretOffsetChange,
  onKeyDownIntercept,
  onBlur,
  onCompleteShortcut,
  onDefinitionShortcut,
  onReferencesShortcut,
  onRenameShortcut,
  onSaveShortcut,
  onFormatShortcut,
  onFindShortcut,
  onReplaceShortcut,
  overlay,
}: CodeSurfaceProps) {
  // Everything in here works on `\n` text, like the textarea; callers keep the file's own line endings.
  const initialText = useMemo(() => toEditorText(fileText), [fileText]);
  const lineEndingRef = useRef(detectLineEnding(fileText));
  const searchMatches = useMemo(
    () => fileSearchMatches && toEditorRanges(fileText, fileSearchMatches),
    [fileSearchMatches, fileText],
  );
  const [text, setText] = useState(initialText);
  const [stateBufferKey, setStateBufferKey] = useState(bufferKey);
  const [scrollTop, setScrollTop] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(560);
  const containerRef = useRef<HTMLDivElement>(null);
  const localRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? localRef;
  const focusedRef = useRef(false);
  const bufferKeyChangedRef = useRef(false);
  const lastLocalRef = useRef(initialText);
  const lastRevealSeqRef = useRef(-1);
  const [history] = useState(() => new EditHistoryStore(bufferKey.split(":")[0]));
  const lastTypingAtRef = useRef(0);
  const lastSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const pendingSelectionRef = useRef<{ start: number; end: number; focus?: boolean } | null>(null);
  const activeFileIdRef = useRef(bufferKey.split(":")[0]);

  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    pendingSelectionRef.current = null;
    const el = textareaRef.current;
    if (!el) return;
    if (pending.focus !== false) {
      el.focus();
    }
    const safeStart = Math.max(0, Math.min(pending.start, el.value.length));
    const safeEnd = Math.max(0, Math.min(pending.end, el.value.length));
    el.setSelectionRange(safeStart, safeEnd);
    lastSelectionRef.current = { start: safeStart, end: safeEnd };
  }, [text]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h && h > 0) setViewportHeight(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const nextFileId = bufferKey.split(":")[0];
    const sameFile = nextFileId === activeFileIdRef.current;
    const shownText = lastLocalRef.current;
    const shownInput = textareaRef.current;
    // A selection set by code (jump to a match) may not have reached `onSelect` yet.
    const { start, end } =
      shownInput && shownInput.value === shownText
        ? { start: shownInput.selectionStart, end: shownInput.selectionEnd }
        : lastSelectionRef.current;
    history.load(nextFileId, initialText, { text: shownText, start, end });
    activeFileIdRef.current = nextFileId;
    lineEndingRef.current = detectLineEnding(fileText);
    lastTypingAtRef.current = 0;
    bufferKeyChangedRef.current = true;
    lastLocalRef.current = initialText;
    setText(initialText);
    setStateBufferKey(bufferKey);
    // A new revision of the open file (replace all, format, reload) keeps the caret in place.
    const caret = sameFile ? Math.min(start, initialText.length) : 0;
    if (sameFile && initialText !== shownText) {
      pendingSelectionRef.current = { start: caret, end: caret, focus: false };
    }
    if (!sameFile) {
      if (initialText !== shownText) pendingSelectionRef.current = { start: 0, end: 0, focus: false };
      lastSelectionRef.current = { start: 0, end: 0 };
      // The textarea is reused, so another file would open at the previous file's scroll position.
      if (textareaRef.current) {
        textareaRef.current.scrollTop = 0;
        textareaRef.current.scrollLeft = 0;
      }
      setScrollTop(0);
      setScrollLeft(0);
    }
    const pos = caretPosition(initialText, caret);
    onCursorChange?.({ line: pos.line, col: pos.col, lineCount: initialText.split("\n").length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bufferKey]);

  useEffect(() => {
    // Text without line breaks says nothing: clearing the file must not change its line ending.
    if (/[\r\n]/.test(fileText)) lineEndingRef.current = detectLineEnding(fileText);
  }, [fileText]);

  useEffect(() => {
    if (initialText === lastLocalRef.current) return;
    if (!focusedRef.current || bufferKeyChangedRef.current) {
      bufferKeyChangedRef.current = false;
      lastLocalRef.current = initialText;
      setText(initialText);
      onCursorChange?.({ line: 1, col: 1, lineCount: initialText.split("\n").length });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialText]);

  const lang: CodeLanguage = useMemo(() => detectLanguage(language), [language]);
  const lines = useMemo(() => text.split("\n"), [text]);
  const lineStartOffsets = useMemo(() => {
    const offsets = new Array<number>(lines.length);
    let pos = 0;
    for (let i = 0; i < lines.length; i += 1) {
      offsets[i] = pos;
      pos += lines[i].length + 1;
    }
    return offsets;
  }, [lines]);
  const virtualized = !wrap;
  const maxHighlightChars = virtualized ? MAX_HIGHLIGHT_VIRTUAL_CHARS : MAX_HIGHLIGHT_WRAP_CHARS;
  const showHighlight = highlight && lang !== "txt" && text.length <= maxHighlightChars;
  const hasSearchHighlights = Boolean(searchMatches && searchMatches.length > 0 && text.length <= maxHighlightChars);
  const lineHeightPx = Math.round(fontSize * 1.6 * 10) / 10;

  const diagnosticRanges = useMemo<CodeDiagnosticRange[]>(() => {
    if (!lineDiagnostics || lineDiagnostics.length === 0) return [];
    const ranges: CodeDiagnosticRange[] = [];
    for (const item of lineDiagnostics) {
      if (item.column === undefined) continue;
      const start = lineColumnToOffset(text, item.line, item.column);
      let end = start;
      if (item.endLine !== undefined && item.endColumn !== undefined) {
        end = lineColumnToOffset(text, item.endLine, item.endColumn);
      }
      if (end <= start) {
        end = Math.min(text.length, start + 1);
      }
      if (end > start) {
        ranges.push({ start, end, severity: item.severity });
      }
    }
    return ranges;
  }, [lineDiagnostics, text]);

  const diagnosticByLine = useMemo(() => {
    const map = new Map<number, "error" | "warn" | "info">();
    if (!lineDiagnostics) return map;
    const rank: Record<"error" | "warn" | "info", number> = { info: 1, warn: 2, error: 3 };
    for (const item of lineDiagnostics) {
      const existing = map.get(item.line);
      if (!existing || rank[item.severity] > rank[existing]) {
        map.set(item.line, item.severity);
      }
    }
    return map;
  }, [lineDiagnostics]);

  useEffect(() => {
    if (stateBufferKey !== bufferKey) return;
    if (!revealTarget || revealTarget.seq === lastRevealSeqRef.current) return;
    lastRevealSeqRef.current = revealTarget.seq;
    const el = textareaRef.current;
    if (!el) return;

    const offset = lineColumnToOffset(text, revealTarget.line, revealTarget.column ?? 1);
    const endOffset = Math.min(text.length, offset + Math.max(0, revealTarget.length ?? 0));
    const targetTop = Math.max(0, (revealTarget.line - 1) * lineHeightPx - viewportHeight * 0.35);

    requestAnimationFrame(() => {
      if (revealTarget.focus !== false) {
        el.focus();
        el.setSelectionRange(offset, endOffset);
      }
      el.scrollTop = targetTop;
      if (!wrap) {
        const approxColX = Math.max(0, ((revealTarget.column ?? 1) - 1) * fontSize * 0.6);
        if (approxColX < el.scrollLeft || approxColX > el.scrollLeft + el.clientWidth - 80) {
          el.scrollLeft = Math.max(0, approxColX - el.clientWidth * 0.35);
        }
      } else {
        el.scrollLeft = 0;
      }
      setScrollTop(el.scrollTop);
      setScrollLeft(el.scrollLeft);
      const pos = caretPosition(text, offset);
      onCursorChange?.({ line: pos.line, col: pos.col, lineCount: lines.length });
    });
  }, [bufferKey, fontSize, lineHeightPx, lines.length, onCursorChange, revealTarget, stateBufferKey, text, viewportHeight, wrap]);

  const { startLine, endLine, offsetTop } = useMemo(() => {
    if (!virtualized) {
      return { startLine: 0, endLine: lines.length, offsetTop: 0 };
    }
    const start = Math.max(0, Math.floor(Math.max(0, scrollTop - 12) / lineHeightPx) - OVERSCAN_LINES);
    const count = Math.ceil(viewportHeight / lineHeightPx) + OVERSCAN_LINES * 2;
    const end = Math.min(lines.length, start + count);
    return { startLine: start, endLine: end, offsetTop: start * lineHeightPx };
  }, [lineHeightPx, lines.length, scrollTop, viewportHeight, virtualized]);

  const visibleLineIndices = useMemo(() => {
    const count = Math.max(0, endLine - startLine);
    return Array.from({ length: count }, (_, idx) => startLine + idx);
  }, [endLine, startLine]);

  const tokenizedVisible = useMemo(() => {
    if (!showHighlight && !hasSearchHighlights) return null;
    const slice = lines.slice(startLine, endLine);
    if (showHighlight) {
      return slice.map((line) => tokenizeLine(line, lang));
    }
    return slice.map((line) => (line ? [{ kind: "plain" as TokenKind, text: line }] : []));
  }, [endLine, hasSearchHighlights, lang, lines, showHighlight, startLine]);

  const syncScroll = () => {
    const el = textareaRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    setScrollLeft(el.scrollLeft);
  };

  /** Caret last reported; lets `onSelect` tell a real move from the echo after typing. */
  const reportedCaretRef = useRef<{ text: string; offset: number } | null>(null);

  const computeCaretInfo = (sourceText: string, offset: number) => {
    const pos = caretPosition(sourceText, offset);
    const el = textareaRef.current;
    const st = el?.scrollTop ?? scrollTop;
    const sl = el?.scrollLeft ?? scrollLeft;
    const topPx = 12 + pos.line * lineHeightPx - st;
    const leftPx = gutterWidth + 12 + Math.max(0, pos.col - 1) * fontSize * 0.6 - sl;
    return {
      text: sourceText,
      offset,
      line: pos.line,
      col: pos.col,
      topPx,
      leftPx,
    };
  };

  const emitCaretInfo = (sourceText: string, offset: number, reason: "edit" | "select") => {
    const reported = reportedCaretRef.current;
    if (reason === "select" && reported?.offset === offset && reported.text === sourceText) return;
    reportedCaretRef.current = { text: sourceText, offset };
    if (!onCaretOffsetChange) return;
    onCaretOffsetChange({
      ...computeCaretInfo(sourceText, offset),
      reason,
    });
  };

  const pushUndoSnapshot = (snapshot: EditSnapshot, force: boolean) => {
    const now = Date.now();
    if (!force && now - lastTypingAtRef.current < UNDO_COALESCE_MS && history.undoStack.length > 0) {
      lastTypingAtRef.current = now;
      return;
    }
    history.push(snapshot);
    lastTypingAtRef.current = force ? 0 : now;
  };

  const applyEdit = (
    next: string,
    caretIndex: number,
    options?: {
      forceUndo?: boolean;
      selection?: { start: number; end: number; focus?: boolean };
      skipUndo?: boolean;
      emitReason?: "edit" | "select";
    },
  ) => {
    if (!options?.skipUndo && next !== text) {
      const el = textareaRef.current;
      const prevStart = el ? el.selectionStart : lastSelectionRef.current.start;
      const prevEnd = el ? el.selectionEnd : lastSelectionRef.current.end;
      pushUndoSnapshot({ text, start: prevStart, end: prevEnd }, Boolean(options?.forceUndo));
    }
    if (options?.selection) {
      pendingSelectionRef.current = options.selection;
    }
    lastSelectionRef.current = { start: caretIndex, end: caretIndex };
    lastLocalRef.current = next;
    setText(next);
    onChangeText(fromEditorText(next, lineEndingRef.current));
    const pos = caretPosition(next, caretIndex);
    onCursorChange?.({ line: pos.line, col: pos.col, lineCount: next.split("\n").length });
    emitCaretInfo(next, caretIndex, options?.emitReason ?? "edit");
  };

  /** Callers look symbols up in the file's own text. */
  const fileOffset = (offset: number) =>
    toFileOffset(text === initialText ? fileText : fromEditorText(text, lineEndingRef.current), offset);

  const handleUndo = () => {
    if (readOnly) return;
    const prev = history.undoStack.pop();
    if (!prev) return;
    const el = textareaRef.current;
    history.redoStack.push({
      text,
      start: el ? el.selectionStart : lastSelectionRef.current.start,
      end: el ? el.selectionEnd : lastSelectionRef.current.end,
    });
    lastTypingAtRef.current = 0;
    applyEdit(prev.text, prev.start, {
      skipUndo: true,
      selection: { start: prev.start, end: prev.end, focus: true },
    });
  };

  const handleRedo = () => {
    if (readOnly) return;
    const next = history.redoStack.pop();
    if (!next) return;
    const el = textareaRef.current;
    history.undoStack.push({
      text,
      start: el ? el.selectionStart : lastSelectionRef.current.start,
      end: el ? el.selectionEnd : lastSelectionRef.current.end,
    });
    lastTypingAtRef.current = 0;
    applyEdit(next.text, next.start, {
      skipUndo: true,
      selection: { start: next.start, end: next.end, focus: true },
    });
  };

  useImperativeHandle(surfaceRef, () => ({
    replaceRange(start: number, end: number, insertText: string) {
      if (readOnly) return;
      const safeStart = Math.max(0, Math.min(start, text.length));
      const safeEnd = Math.max(safeStart, Math.min(end, text.length));
      const next = text.slice(0, safeStart) + insertText + text.slice(safeEnd);
      const nextCaret = safeStart + insertText.length;
      applyEdit(next, nextCaret, {
        forceUndo: true,
        selection: { start: nextCaret, end: nextCaret, focus: true },
      });
    },
    undo: handleUndo,
    redo: handleRedo,
  }));

  const gutterWidth = lineNumbers ? 48 : 0;

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative min-h-0 flex-1 overflow-hidden bg-[var(--os-field-bg)]",
        className,
      )}
      style={style}
    >
      {lineNumbers ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-12 overflow-hidden border-r border-[var(--os-line-soft)] bg-[var(--os-bg)] bg-[linear-gradient(var(--os-card-bg),var(--os-card-bg))] pr-2 text-right font-mono text-[var(--os-muted)] select-none"
          style={{ fontSize, lineHeight: `${lineHeightPx}px` }}
        >
          <div style={{ transform: `translate3d(0, ${12 + offsetTop - scrollTop}px, 0)` }}>
            {visibleLineIndices.map((lineIdx) => {
              const lineNum = lineIdx + 1;
              const sev = diagnosticByLine.get(lineNum);
              return (
                <div
                  key={lineIdx}
                  style={{ height: lineHeightPx }}
                  className={cn(
                    sev === "error" && "bg-[#ffe4e6] font-semibold text-[#be123c]",
                    sev === "warn" && "bg-[#fef3c7] font-semibold text-[#b45309]",
                  )}
                >
                  {lineNum}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {tokenizedVisible ? (
        <pre
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 m-0 overflow-hidden font-mono",
            wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre",
          )}
          style={{
            fontSize,
            lineHeight: `${lineHeightPx}px`,
            padding: `12px 16px 12px ${gutterWidth + 12}px`,
            tabSize: 2,
          }}
        >
          <div
            style={{
              transform: `translate3d(${wrap ? 0 : -scrollLeft}px, ${offsetTop - scrollTop}px, 0)`,
            }}
          >
            {tokenizedVisible.map((tokens, i) => {
              const lineIndex = startLine + i;
              const lineNum = lineIndex + 1;
              const lineStart = lineStartOffsets[lineIndex] ?? 0;
              const lineEnd = lineStart + (lines[lineIndex]?.length ?? 0);
              const sev = diagnosticByLine.get(lineNum);
              return (
                <div
                  key={lineIndex}
                  style={{ minHeight: lineHeightPx }}
                  className={cn(
                    sev === "error" && "bg-[#fb7185]/14",
                    sev === "warn" && "bg-[#f59e0b]/14",
                  )}
                >
                  {tokens.length === 0
                    ? "\u00a0"
                    : renderLineTokens(tokens, lineStart, lineEnd, searchMatches, activeSearchIndex, diagnosticRanges)}
                </div>
              );
            })}
          </div>
        </pre>
      ) : null}

      <textarea
        ref={textareaRef}
        value={text}
        readOnly={readOnly}
        placeholder={placeholder}
        aria-label={ariaLabel}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap={wrap ? "soft" : "off"}
        onChange={(event) => {
          const val = event.target.value;
          const caret = event.currentTarget.selectionStart;
          const isNewlineOrPaste = Math.abs(val.length - text.length) > 1 || val[caret - 1] === "\n";
          applyEdit(val, caret, { forceUndo: isNewlineOrPaste });
        }}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onBlur={() => {
          focusedRef.current = false;
          onBlur?.();
          if (initialText !== lastLocalRef.current && text === lastLocalRef.current) {
            /* preserve user edit until external explicitly replaces */
          }
        }}
        onScroll={syncScroll}
        onSelect={(event) => {
          const start = event.currentTarget.selectionStart;
          const end = event.currentTarget.selectionEnd;
          lastSelectionRef.current = { start, end };
          const pos = caretPosition(text, start);
          onCursorChange?.({ line: pos.line, col: pos.col, lineCount: lines.length });
          emitCaretInfo(text, start, "select");
        }}
        onClick={(event) => {
          if ((event.ctrlKey || event.metaKey) && onDefinitionShortcut) {
            event.preventDefault();
            onDefinitionShortcut(fileOffset(event.currentTarget.selectionStart));
          }
        }}
        onKeyDown={(event) => {
          if (onKeyDownIntercept?.(event)) {
            return;
          }
          const isComposing = Boolean(event.nativeEvent.isComposing || event.keyCode === 229);
          const mod = event.ctrlKey || event.metaKey;
          if (mod && event.key.toLowerCase() === "z" && !readOnly) {
            event.preventDefault();
            if (event.shiftKey) handleRedo();
            else handleUndo();
          } else if (mod && event.key.toLowerCase() === "y" && !event.shiftKey && !readOnly) {
            event.preventDefault();
            handleRedo();
          } else if (mod && event.code === "Space" && onCompleteShortcut) {
            event.preventDefault();
            const offset = event.currentTarget.selectionStart;
            reportedCaretRef.current = { text, offset };
            onCompleteShortcut(computeCaretInfo(text, offset));
          } else if (event.key === "F12" && event.shiftKey && onReferencesShortcut) {
            event.preventDefault();
            onReferencesShortcut(fileOffset(event.currentTarget.selectionStart));
          } else if (event.key === "F12" && onDefinitionShortcut) {
            event.preventDefault();
            onDefinitionShortcut(fileOffset(event.currentTarget.selectionStart));
          } else if (event.key === "F2" && onRenameShortcut) {
            event.preventDefault();
            onRenameShortcut(fileOffset(event.currentTarget.selectionStart));
          } else if (event.key === "Tab" && !event.altKey && !readOnly && !isComposing) {
            event.preventDefault();
            const target = event.currentTarget;
            const indentUnit = detectIndentUnit(text, lang);
            const edit = applyTabEdit(text, target.selectionStart, target.selectionEnd, indentUnit, event.shiftKey);
            applyEdit(edit.text, edit.selectionEnd, {
              forceUndo: true,
              selection: { start: edit.selectionStart, end: edit.selectionEnd, focus: true },
              emitReason: "edit",
            });
          } else if (event.key === "Enter" && !mod && !event.altKey && !readOnly && !isComposing) {
            event.preventDefault();
            const target = event.currentTarget;
            const indentUnit = detectIndentUnit(text, lang);
            const edit = applyEnterEdit(text, target.selectionStart, target.selectionEnd, indentUnit);
            applyEdit(edit.text, edit.selectionEnd, {
              forceUndo: true,
              selection: { start: edit.selectionStart, end: edit.selectionEnd, focus: true },
              emitReason: "edit",
            });
          } else if (mod && event.key.toLowerCase() === "s" && onSaveShortcut) {
            event.preventDefault();
            onSaveShortcut();
          } else if (event.shiftKey && event.altKey && event.key.toLowerCase() === "f" && onFormatShortcut) {
            event.preventDefault();
            onFormatShortcut();
          } else if (mod && event.key.toLowerCase() === "f" && onFindShortcut) {
            event.preventDefault();
            const target = event.currentTarget;
            const selected =
              target.selectionEnd > target.selectionStart ? text.slice(target.selectionStart, target.selectionEnd) : "";
            onFindShortcut(selected.includes("\n") ? undefined : selected);
          } else if (mod && event.key.toLowerCase() === "h" && onReplaceShortcut) {
            event.preventDefault();
            const target = event.currentTarget;
            const selected =
              target.selectionEnd > target.selectionStart ? text.slice(target.selectionStart, target.selectionEnd) : "";
            onReplaceShortcut(selected.includes("\n") ? undefined : selected);
          }
        }}
        className={cn(
          "os-scroll relative z-0 h-full w-full resize-none overflow-auto bg-transparent font-mono outline-none",
          tokenizedVisible ? "text-transparent caret-[var(--os-fg)] selection:bg-[var(--os-accent)]/25" : "text-[var(--os-fg)]",
          wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre",
        )}
        style={{
          fontSize,
          lineHeight: `${lineHeightPx}px`,
          padding: `12px 16px 12px ${gutterWidth + 12}px`,
          tabSize: 2,
        }}
      />
      {overlay}
    </div>
  );
});
