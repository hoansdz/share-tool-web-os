"use client";

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { detectLanguage, tokenizeLine, type CodeLanguage, type CodeToken, type TokenKind } from "@/lib/code-formatter";
import { cn } from "@/lib/cn";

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
  severity: "error" | "warn";
  message: string;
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

function renderLineTokens(
  tokens: readonly CodeToken[],
  lineStart: number,
  lineEnd: number,
  searchMatches: readonly CodeSearchRange[] | undefined,
  activeSearchIndex: number,
): ReactNode {
  if (!searchMatches || searchMatches.length === 0) {
    return tokens.map((tok, tokIdx) => (
      <span key={tokIdx} className={TOKEN_CLASS[tok.kind]}>
        {tok.text}
      </span>
    ));
  }

  let matchIdx = findFirstMatchIndex(searchMatches, lineStart);
  if (matchIdx >= searchMatches.length || searchMatches[matchIdx].start >= lineEnd) {
    return tokens.map((tok, tokIdx) => (
      <span key={tokIdx} className={TOKEN_CLASS[tok.kind]}>
        {tok.text}
      </span>
    ));
  }

  const nodes: ReactNode[] = [];
  let cursor = lineStart;

  for (let tokIdx = 0; tokIdx < tokens.length; tokIdx += 1) {
    const tok = tokens[tokIdx];
    const tokEnd = cursor + tok.text.length;
    let segStart = cursor;

    while (segStart < tokEnd && matchIdx < searchMatches.length) {
      const m = searchMatches[matchIdx];
      if (m.end <= segStart) {
        matchIdx += 1;
        continue;
      }
      if (m.start >= tokEnd) break;

      if (m.start > segStart) {
        const slice = tok.text.slice(segStart - cursor, m.start - cursor);
        nodes.push(
          <span key={`${tokIdx}-${segStart}`} className={TOKEN_CLASS[tok.kind]}>
            {slice}
          </span>,
        );
        segStart = m.start;
      }

      const hiEnd = Math.min(tokEnd, m.end);
      const hiSlice = tok.text.slice(segStart - cursor, hiEnd - cursor);
      const isActive = matchIdx === activeSearchIndex;
      nodes.push(
        <span
          key={`${tokIdx}-${segStart}-hi`}
          className={cn(
            TOKEN_CLASS[tok.kind],
            isActive ? "rounded-[2px] bg-[#fb923c]/55 ring-1 ring-[#ea580c]" : "rounded-[2px] bg-[#fde047]/45",
          )}
        >
          {hiSlice}
        </span>,
      );
      segStart = hiEnd;
      if (m.end <= tokEnd) {
        matchIdx += 1;
      }
    }

    if (segStart < tokEnd) {
      nodes.push(
        <span key={`${tokIdx}-${segStart}`} className={TOKEN_CLASS[tok.kind]}>
          {tok.text.slice(segStart - cursor)}
        </span>,
      );
    }

    cursor = tokEnd;
  }

  return nodes;
}

export interface CodeSurfaceProps {
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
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
  }): void;
  onKeyDownIntercept?(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean;
  onCompleteShortcut?(offset: number): void;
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
  bufferKey,
  initialText,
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
  searchMatches,
  activeSearchIndex = -1,
  onChangeText,
  onCursorChange,
  onCaretOffsetChange,
  onKeyDownIntercept,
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
    bufferKeyChangedRef.current = true;
    lastLocalRef.current = initialText;
    setText(initialText);
    setStateBufferKey(bufferKey);
    onCursorChange?.({ line: 1, col: 1, lineCount: initialText.split("\n").length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bufferKey]);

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

  const diagnosticByLine = useMemo(() => {
    const map = new Map<number, "error" | "warn">();
    if (!lineDiagnostics) return map;
    for (const item of lineDiagnostics) {
      const existing = map.get(item.line);
      if (existing !== "error") {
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

  const emitCaretInfo = (sourceText: string, offset: number) => {
    if (!onCaretOffsetChange) return;
    const pos = caretPosition(sourceText, offset);
    const el = textareaRef.current;
    const st = el?.scrollTop ?? scrollTop;
    const sl = el?.scrollLeft ?? scrollLeft;
    const topPx = 12 + pos.line * lineHeightPx - st;
    const leftPx = gutterWidth + 12 + Math.max(0, pos.col - 1) * fontSize * 0.6 - sl;
    onCaretOffsetChange({
      text: sourceText,
      offset,
      line: pos.line,
      col: pos.col,
      topPx,
      leftPx,
    });
  };

  const applyEdit = (next: string, caretIndex: number) => {
    lastLocalRef.current = next;
    setText(next);
    onChangeText(next);
    const pos = caretPosition(next, caretIndex);
    onCursorChange?.({ line: pos.line, col: pos.col, lineCount: next.split("\n").length });
    emitCaretInfo(next, caretIndex);
  };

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
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-12 overflow-hidden border-r border-[var(--os-line-soft)] bg-[var(--os-card-bg)] pr-2 text-right font-mono text-[var(--os-muted)] select-none"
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
                    : renderLineTokens(tokens, lineStart, lineEnd, searchMatches, activeSearchIndex)}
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
        onChange={(event) => applyEdit(event.target.value, event.currentTarget.selectionStart)}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onBlur={() => {
          focusedRef.current = false;
          if (initialText !== lastLocalRef.current && text === lastLocalRef.current) {
            /* preserve user edit until external explicitly replaces */
          }
        }}
        onScroll={syncScroll}
        onSelect={(event) => {
          const offset = event.currentTarget.selectionStart;
          const pos = caretPosition(text, offset);
          onCursorChange?.({ line: pos.line, col: pos.col, lineCount: lines.length });
          emitCaretInfo(text, offset);
        }}
        onClick={(event) => {
          if ((event.ctrlKey || event.metaKey) && onDefinitionShortcut) {
            event.preventDefault();
            onDefinitionShortcut(event.currentTarget.selectionStart);
          }
        }}
        onKeyDown={(event) => {
          if (onKeyDownIntercept?.(event)) {
            return;
          }
          const mod = event.ctrlKey || event.metaKey;
          if (mod && event.code === "Space" && onCompleteShortcut) {
            event.preventDefault();
            onCompleteShortcut(event.currentTarget.selectionStart);
          } else if (event.key === "F12" && event.shiftKey && onReferencesShortcut) {
            event.preventDefault();
            onReferencesShortcut(event.currentTarget.selectionStart);
          } else if (event.key === "F12" && onDefinitionShortcut) {
            event.preventDefault();
            onDefinitionShortcut(event.currentTarget.selectionStart);
          } else if (event.key === "F2" && onRenameShortcut) {
            event.preventDefault();
            onRenameShortcut(event.currentTarget.selectionStart);
          } else if (event.key === "Tab" && !readOnly) {
            event.preventDefault();
            const target = event.currentTarget;
            const start = target.selectionStart;
            const end = target.selectionEnd;
            const next = `${text.slice(0, start)}  ${text.slice(end)}`;
            applyEdit(next, start + 2);
            requestAnimationFrame(() => target.setSelectionRange(start + 2, start + 2));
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
