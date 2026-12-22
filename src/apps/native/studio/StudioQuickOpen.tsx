"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { basename, displayPath } from "@/lib/path";
import { cn } from "@/lib/cn";
import { Dialog } from "../ui";
import { collectWorkspaceFiles, scoreFileQuickOpen, toRelativePath } from "./studio-search";

interface StudioQuickOpenProps {
  workspaceRoot: string;
  openTabs: readonly string[];
  onSelectFile(path: string): void;
  onClose(): void;
}

export const StudioQuickOpen = memo(function StudioQuickOpen({
  workspaceRoot,
  openTabs,
  onSelectFile,
  onClose,
}: StudioQuickOpenProps) {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void collectWorkspaceFiles(workspaceRoot)
      .then((list) => {
        if (!cancelled) {
          setFiles(list);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  const openSet = useMemo(() => new Set(openTabs), [openTabs]);

  const ranked = useMemo(() => {
    const merged = [...new Set([...openTabs, ...files])];
    const scored: Array<{ path: string; rel: string; score: number; isOpen: boolean }> = [];
    for (const path of merged) {
      const rel = toRelativePath(path, workspaceRoot);
      const score = scoreFileQuickOpen(rel, query);
      if (score === null) continue;
      const isOpen = openSet.has(path);
      scored.push({
        path,
        rel,
        score: score + (isOpen ? 50 : 0),
        isOpen,
      });
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.rel.localeCompare(b.rel, "vi");
    });
    return scored.slice(0, 60);
  }, [files, openSet, openTabs, query, workspaceRoot]);

  const safeIndex = ranked.length > 0 ? Math.min(selectedIndex, ranked.length - 1) : -1;

  const selectedRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [safeIndex]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const confirmSelection = () => {
    if (safeIndex < 0) return;
    const item = ranked[safeIndex];
    if (!item) return;
    onSelectFile(item.path);
    onClose();
  };

  return (
    <Dialog title="Mở nhanh tệp (Ctrl+P)" onClose={onClose} width="max-w-lg">
      <div className="space-y-2">
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (ranked.length > 0) setSelectedIndex((prev) => (prev + 1) % ranked.length);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              if (ranked.length > 0) setSelectedIndex((prev) => (prev - 1 + ranked.length) % ranked.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              confirmSelection();
            }
          }}
          placeholder="Nhập tên hoặc đường dẫn tệp..."
          aria-label="Tìm tên tệp để mở"
          spellCheck={false}
          className="os-field w-full rounded-md px-2.5 py-1.5 font-mono text-[12px] text-[var(--os-fg)]"
        />

        <div className="os-scroll max-h-64 overflow-auto rounded-md border border-[var(--os-line)] bg-[var(--os-field-bg)] p-1">
          {loading && ranked.length === 0 ? (
            <p className="px-2 py-4 text-center text-[11px] text-[var(--os-muted)]">Đang quét danh sách tệp...</p>
          ) : ranked.length === 0 ? (
            <p className="px-2 py-4 text-center text-[11px] text-[var(--os-muted)]">Không tìm thấy tệp phù hợp.</p>
          ) : (
            ranked.map((item, idx) => (
              <button
                key={item.path}
                type="button"
                onClick={() => {
                  onSelectFile(item.path);
                  onClose();
                }}
                ref={idx === safeIndex ? selectedRef : undefined}
                onMouseMove={(event) => {
                  // The list scrolling under a still pointer must not steal the selection.
                  if (event.movementX || event.movementY) setSelectedIndex(idx);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11px]",
                  idx === safeIndex
                    ? "bg-[var(--os-accent)]/14 text-[var(--os-accent)]"
                    : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
                )}
              >
                <span className="shrink-0 font-medium">{basename(item.path)}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[var(--os-muted)]">
                  {displayPath(item.path)}
                </span>
                {item.isOpen ? (
                  <span className="shrink-0 rounded bg-[var(--os-line-soft)] px-1.5 py-0.5 text-[9px] text-[var(--os-muted)]">
                    Đang mở
                  </span>
                ) : null}
              </button>
            ))
          )}
        </div>
      </div>
    </Dialog>
  );
});
