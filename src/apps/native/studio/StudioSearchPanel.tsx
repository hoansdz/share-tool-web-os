"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, MoreHorizontal, RefreshCw, Replace, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { osFs } from "@/lib/os-fs";
import { displayPath } from "@/lib/path";
import { ToolButton } from "../ui";
import {
  replaceAllMatchesInText,
  searchWorkspace,
  type SearchOptions,
  type TextMatch,
  type WorkspaceFileResult,
  type WorkspaceSearchResult,
} from "./studio-search";

interface StudioSearchPanelProps {
  workspaceRoot: string;
  canWrite: boolean;
  focusSeq: number;
  /** Changes when a file gains or loses unsaved text, so results follow the drafts. */
  draftKey: string;
  getDraftText(path: string): string | undefined;
  isFileOpen(path: string): boolean;
  onReplaceOpenFileText(path: string, nextText: string): void;
  onOpenMatch(path: string, line: number, column: number, length: number): void;
}

const EMPTY_RESULT: WorkspaceSearchResult = {
  files: [],
  totalMatches: 0,
  scannedFiles: 0,
  skippedLargeFiles: 0,
  truncated: false,
  error: null,
};

function renderSnippet(match: TextMatch) {
  const maxPreview = 120;
  const line = match.lineText;
  let start = 0;
  while (start < line.length && (line[start] === " " || line[start] === "\t") && start < match.matchInLineStart) {
    start += 1;
  }
  if (match.matchInLineStart - start > 32) {
    start = Math.max(start, match.matchInLineStart - 24);
  }
  const end = Math.min(line.length, start + maxPreview);
  const relStart = Math.max(0, match.matchInLineStart - start);
  const relEnd = Math.min(end - start, Math.max(relStart, match.matchInLineEnd - start));
  const slice = line.slice(start, end);

  return (
    <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
      {start > 0 ? "…" : ""}
      <span>{slice.slice(0, relStart)}</span>
      <mark className="rounded-[2px] bg-[#fde047]/60 px-0.5 text-[var(--os-fg)]">
        {slice.slice(relStart, relEnd)}
      </mark>
      <span>{slice.slice(relEnd)}</span>
      {end < line.length ? "…" : ""}
    </span>
  );
}

export const StudioSearchPanel = memo(function StudioSearchPanel({
  workspaceRoot,
  canWrite,
  focusSeq,
  draftKey,
  getDraftText,
  isFileOpen,
  onReplaceOpenFileText,
  onOpenMatch,
}: StudioSearchPanelProps) {
  const [query, setQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [includePattern, setIncludePattern] = useState("");
  const [excludePattern, setExcludePattern] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<WorkspaceSearchResult>(EMPTY_RESULT);
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(() => new Set());
  const [confirmReplaceAll, setConfirmReplaceAll] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const searchSeqRef = useRef(0);

  const searchOptions: SearchOptions = useMemo(
    () => ({ caseSensitive, wholeWord, useRegex }),
    [caseSensitive, useRegex, wholeWord],
  );

  useEffect(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [focusSeq]);

  const runSearch = useCallback(async () => {
    const seq = ++searchSeqRef.current;
    if (!query) {
      setResult(EMPTY_RESULT);
      setSearching(false);
      return;
    }
    setSearching(true);
    try {
      const next = await searchWorkspace({
        rootDir: workspaceRoot,
        query,
        options: searchOptions,
        includePattern,
        excludePattern,
        getDraftText,
      });
      if (seq === searchSeqRef.current) {
        setResult(next);
      }
    } finally {
      if (seq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  }, [excludePattern, getDraftText, includePattern, query, searchOptions, workspaceRoot]);

  // Only a different search cancels the question; the parent re-rendering must not.
  useEffect(() => {
    setConfirmReplaceAll(false);
  }, [excludePattern, includePattern, query, searchOptions, workspaceRoot]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void runSearch();
    }, 160);
    return () => clearTimeout(timer);
  }, [runSearch, refreshTick, draftKey]);

  useEffect(() => {
    if (!query) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = osFs.subscribe(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setRefreshTick((v) => v + 1), 250);
    });
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.includes("Không thay được") ? 10_000 : 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  const toggleFileCollapsed = (path: string) => {
    setCollapsedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const allCollapsed =
    result.files.length > 0 && result.files.every((file) => collapsedFiles.has(file.path));

  const toggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedFiles(new Set());
    } else {
      setCollapsedFiles(new Set(result.files.map((file) => file.path)));
    }
  };

  const replaceInFiles = async (targets: readonly WorkspaceFileResult[]) => {
    if (!canWrite || !query || targets.length === 0) return;
    let replacedMatches = 0;
    let updatedFiles = 0;
    const failed: string[] = [];
    for (const file of targets) {
      const draft = getDraftText(file.path);
      const source = draft !== undefined ? draft : await osFs.readText(file.path).catch(() => null);
      if (source === null) {
        failed.push(file.name);
        continue;
      }
      const res = replaceAllMatchesInText(source, query, replaceQuery, searchOptions);
      if (res.error || res.count === 0) continue;
      if (isFileOpen(file.path)) {
        onReplaceOpenFileText(file.path, res.nextText);
      } else {
        try {
          await osFs.writeText(file.path, res.nextText);
        } catch {
          failed.push(file.name);
          continue;
        }
      }
      replacedMatches += res.count;
      updatedFiles += 1;
    }
    setConfirmReplaceAll(false);
    setNotice(
      `Đã thay ${replacedMatches} vị trí trong ${updatedFiles} tệp` +
        (failed.length > 0 ? `. Không thay được: ${failed.join(", ")}` : ""),
    );
    setRefreshTick((v) => v + 1);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-1.5 border-b border-[var(--os-line-soft)] p-2">
        <div className="flex items-center justify-between gap-1">
          <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-[var(--os-muted)]">
            Tìm trong: {displayPath(workspaceRoot)}
          </span>
          <div className="flex items-center gap-0.5">
            <ToolButton title="Làm mới kết quả" onClick={() => setRefreshTick((v) => v + 1)}>
              <RefreshCw className="size-3" aria-hidden />
            </ToolButton>
            <ToolButton
              title={allCollapsed ? "Mở rộng tất cả" : "Thu gọn tất cả"}
              disabled={result.files.length === 0}
              onClick={toggleCollapseAll}
            >
              {allCollapsed ? <ChevronRight className="size-3" aria-hidden /> : <ChevronDown className="size-3" aria-hidden />}
            </ToolButton>
            <ToolButton
              title="Bộ lọc tệp"
              active={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <MoreHorizontal className="size-3" aria-hidden />
            </ToolButton>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title={replaceOpen ? "Ẩn thay thế" : "Hiện thay thế trong dự án"}
            aria-label={replaceOpen ? "Ẩn thay thế" : "Hiện thay thế"}
            onClick={() => setReplaceOpen((v) => !v)}
            className="grid size-6 shrink-0 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
          >
            {replaceOpen ? <ChevronDown className="size-3" aria-hidden /> : <ChevronRight className="size-3" aria-hidden />}
          </button>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                setRefreshTick((v) => v + 1);
              } else if (event.key === "Escape" && query) {
                event.preventDefault();
                setQuery("");
              }
            }}
            placeholder="Tìm trong dự án..."
            aria-label="Tìm trong dự án"
            spellCheck={false}
            className="os-field min-w-0 flex-1 rounded px-2 py-1 font-mono text-[11px]"
          />
          {query ? (
            <button
              type="button"
              aria-label="Xóa từ khóa tìm kiếm"
              onClick={() => setQuery("")}
              className="grid size-6 shrink-0 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]"
            >
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>

        {replaceOpen ? (
          <div className="flex items-center gap-1 pl-7">
            <input
              value={replaceQuery}
              onChange={(event) => setReplaceQuery(event.target.value)}
              placeholder="Thay thế bằng..."
              aria-label="Thay thế trong dự án"
              spellCheck={false}
              className="os-field min-w-0 flex-1 rounded px-2 py-1 font-mono text-[11px]"
            />
            <ToolButton
              title="Thay thế tất cả trong dự án"
              disabled={!canWrite || result.totalMatches === 0}
              onClick={() => {
                if (result.files.length <= 1) {
                  void replaceInFiles(result.files);
                } else {
                  setConfirmReplaceAll(true);
                }
              }}
            >
              <Replace className="size-3" aria-hidden />
            </ToolButton>
          </div>
        ) : null}

        <div className="flex items-center gap-1 pl-7">
          <ToolButton title="Phân biệt chữ hoa/thường" active={caseSensitive} onClick={() => setCaseSensitive((v) => !v)}>
            <span className="font-mono text-[10px]">Aa</span>
          </ToolButton>
          <ToolButton title="Khớp toàn bộ từ" active={wholeWord} onClick={() => setWholeWord((v) => !v)}>
            <span className="font-mono text-[10px] underline decoration-dotted">ab</span>
          </ToolButton>
          <ToolButton title="Biểu thức chính quy" active={useRegex} onClick={() => setUseRegex((v) => !v)}>
            <span className="font-mono text-[10px]">.*</span>
          </ToolButton>
        </div>

        {filtersOpen ? (
          <div className="space-y-1 pt-1 pl-7">
            <input
              value={includePattern}
              onChange={(event) => setIncludePattern(event.target.value)}
              placeholder="Bao gồm (vd: *.atl, *.ts)"
              aria-label="Tệp bao gồm"
              spellCheck={false}
              className="os-field w-full rounded px-2 py-1 font-mono text-[10px]"
            />
            <input
              value={excludePattern}
              onChange={(event) => setExcludePattern(event.target.value)}
              placeholder="Loại trừ (vd: *.json, dist)"
              aria-label="Tệp loại trừ"
              spellCheck={false}
              className="os-field w-full rounded px-2 py-1 font-mono text-[10px]"
            />
          </div>
        ) : null}

        {confirmReplaceAll ? (
          <div className="rounded border border-[#f59e0b]/40 bg-[#fffbeb] p-2 text-[10px] text-[#92400e]">
            <p className="mb-1.5 font-medium">
              {result.truncated
                ? `Thay mọi vị trí trong ${result.files.length} tệp đang hiện? Danh sách chưa đủ, các tệp khác giữ nguyên.`
                : `Thay ${result.totalMatches} vị trí trong ${result.files.length} tệp?`}
            </p>
            <div className="flex justify-end gap-1">
              <ToolButton onClick={() => setConfirmReplaceAll(false)}>Huỷ</ToolButton>
              <ToolButton tone="primary" onClick={() => void replaceInFiles(result.files)}>
                Xác nhận
              </ToolButton>
            </div>
          </div>
        ) : null}

        {notice ? (
          <div className="rounded bg-[var(--os-accent)]/12 px-2 py-1 text-[10px] text-[var(--os-accent)]">
            {notice}
          </div>
        ) : null}
      </div>

      <div className="border-b border-[var(--os-line-soft)] px-2.5 py-1 text-[10px] text-[var(--os-muted)]">
        {result.error ? (
          <span className="text-[#be123c]">{result.error}</span>
        ) : searching ? (
          <span>Đang tìm kiếm...</span>
        ) : query ? (
          <span>
            {result.totalMatches}
            {result.truncated ? "+" : ""} kết quả trong {result.files.length} tệp
            {result.truncated ? ". Còn nữa: hãy thu hẹp từ khóa hoặc bộ lọc tệp" : ""}
            {result.skippedLargeFiles > 0 ? `. Bỏ qua ${result.skippedLargeFiles} tệp quá lớn` : ""}
          </span>
        ) : (
          <span>Nhập từ khóa để tìm trong toàn bộ thư mục</span>
        )}
      </div>

      <div className="os-scroll min-h-0 flex-1 overflow-auto p-1">
        {query && !searching && !result.error && result.files.length === 0 ? (
          <p className="px-2 py-4 text-center text-[11px] text-[var(--os-muted)]">
            Không tìm thấy kết quả phù hợp.
          </p>
        ) : null}

        {result.files.map((file) => {
          const isCollapsed = collapsedFiles.has(file.path);
          const slashIdx = file.relativePath.lastIndexOf("/");
          const dirLabel = slashIdx > 0 ? file.relativePath.slice(0, slashIdx) : "";
          const hasParentDir = dirLabel.length > 0;
          return (
            <div key={file.path} className="mb-0.5">
              <div className="group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[var(--os-line-soft)]">
                <button
                  type="button"
                  onClick={() => toggleFileCollapsed(file.path)}
                  className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px]"
                  title={displayPath(file.path)}
                >
                  {isCollapsed ? (
                    <ChevronRight className="size-3 shrink-0 text-[var(--os-muted)]" aria-hidden />
                  ) : (
                    <ChevronDown className="size-3 shrink-0 text-[var(--os-muted)]" aria-hidden />
                  )}
                  <span className="truncate font-medium text-[var(--os-fg)]">{file.name}</span>
                  {hasParentDir ? (
                    <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--os-muted)]">{dirLabel}</span>
                  ) : null}
                  <span className="ml-auto shrink-0 rounded-full bg-[var(--os-line-soft)] px-1.5 text-[9px] font-semibold text-[var(--os-muted)]">
                    {file.matches.length}
                    {file.truncated ? "+" : ""}
                  </span>
                </button>
                {replaceOpen && canWrite ? (
                  <button
                    type="button"
                    title={`Thay tất cả trong ${file.name}`}
                    aria-label={`Thay tất cả trong ${file.name}`}
                    onClick={() => void replaceInFiles([file])}
                    className="grid size-5 shrink-0 place-items-center rounded text-[var(--os-muted)] opacity-0 hover:bg-[var(--os-line)] hover:text-[var(--os-fg)] group-hover:opacity-100"
                  >
                    <Replace className="size-3" aria-hidden />
                  </button>
                ) : null}
              </div>

              {!isCollapsed ? (
                <div className="space-y-0.5 pl-4">
                  {file.matches.map((match, idx) => (
                    <button
                      key={`${file.path}-${match.start}-${idx}`}
                      type="button"
                      onClick={() =>
                        onOpenMatch(file.path, match.line, match.column, match.end - match.start)
                      }
                      className="flex w-full items-baseline gap-2 rounded px-1.5 py-0.5 text-left text-[var(--os-fg)] hover:bg-[var(--os-accent)]/12"
                    >
                      <span className="w-7 shrink-0 text-right font-mono text-[10px] text-[var(--os-muted)]">
                        {match.line}
                      </span>
                      {renderSnippet(match)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
});
