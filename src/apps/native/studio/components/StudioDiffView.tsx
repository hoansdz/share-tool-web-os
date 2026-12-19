"use client";

import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { computeLineDiff } from "../studio-diff";

interface StudioDiffViewProps {
  beforeLabel: string;
  afterLabel: string;
  beforeText: string;
  afterText: string;
  maxHeightClass?: string;
}

export function StudioDiffView({
  beforeLabel,
  afterLabel,
  beforeText,
  afterText,
  maxHeightClass = "max-h-80",
}: StudioDiffViewProps) {
  const diff = useMemo(() => computeLineDiff(beforeText, afterText), [beforeText, afterText]);

  return (
    <div className="overflow-hidden rounded-md border border-[var(--os-line)] bg-[var(--os-field-bg)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-2.5 py-1.5 text-[11px]">
        <div className="flex items-center gap-2 text-[var(--os-muted)]">
          <span className="font-medium text-[#9f1239]">{beforeLabel}</span>
          <span>→</span>
          <span className="font-medium text-[#0f766e]">{afterLabel}</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10px]">
          <span className="text-[#0f766e]">+{diff.added}</span>
          <span className="text-[#be123c]">-{diff.removed}</span>
        </div>
      </div>

      <div className={cn("os-scroll overflow-auto font-mono text-[11px] leading-5", maxHeightClass)}>
        {diff.lines.length === 0 ? (
          <p className="p-3 text-[var(--os-muted)]">Hai phiên bản đều trống.</p>
        ) : (
          diff.lines.map((line, idx) => (
            <div
              key={idx}
              className={cn(
                "grid grid-cols-[2.75rem_2.75rem_1rem_minmax(0,1fr)] whitespace-pre px-1",
                line.kind === "added" && "bg-[#dcfce7]/70 text-[#14532d]",
                line.kind === "removed" && "bg-[#ffe4e6]/75 text-[#881337]",
                line.kind === "equal" && "text-[var(--os-fg)]",
              )}
            >
              <span className="select-none pr-1.5 text-right text-[10px] text-[var(--os-muted)]">
                {line.oldLine ?? ""}
              </span>
              <span className="select-none pr-1.5 text-right text-[10px] text-[var(--os-muted)]">
                {line.newLine ?? ""}
              </span>
              <span className="select-none text-center text-[10px]">
                {line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " "}
              </span>
              <span className="pr-3">{line.text || "\u00a0"}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
