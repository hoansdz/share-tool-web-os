"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import {
  AUTOLANG_DOC_SECTIONS,
  type AutolangDocBlock,
  type AutolangDocSection,
} from "../autolang-docs";
import { Dialog, ToolButton } from "../../ui";

function DocBlock({ block }: { block: AutolangDocBlock }) {
  if (block.kind === "paragraph") {
    return <p className="text-[12px] leading-relaxed text-[var(--os-fg)]">{block.text}</p>;
  }
  if (block.kind === "bullets") {
    return (
      <ul className="list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-[var(--os-fg)]">
        {block.items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    );
  }
  if (block.kind === "code") {
    return (
      <div className="overflow-hidden rounded-lg border border-[var(--os-line)] bg-[var(--os-field-bg)]">
        <div className="border-b border-[var(--os-line-soft)] px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-[var(--os-muted)]">
          {block.language ?? "text"}
        </div>
        <pre className="os-scroll overflow-x-auto px-2.5 py-2 text-[11px] leading-relaxed text-[var(--os-fg)]">
          <code>{block.code}</code>
        </pre>
      </div>
    );
  }
  return (
    <div className="os-scroll overflow-x-auto rounded-lg border border-[var(--os-line)]">
      <table className="w-full border-collapse text-[11px]">
        <thead className="bg-[var(--os-line-soft)] text-left text-[var(--os-fg)]">
          <tr>
            {block.columns.map((column, index) => (
              <th key={index} className="whitespace-nowrap px-2.5 py-1.5 font-semibold">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-[var(--os-line-soft)] align-top">
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="min-w-24 whitespace-pre-line px-2.5 py-1.5 leading-relaxed text-[var(--os-fg)]">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AutolangDocsDialog({ onClose }: { onClose(): void }) {
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState(AUTOLANG_DOC_SECTIONS[0]?.id ?? "");

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return AUTOLANG_DOC_SECTIONS;
    return AUTOLANG_DOC_SECTIONS.filter((section) => {
      const hay = [section.title, section.summary, ...section.blocks.flatMap((block) => {
        if (block.kind === "paragraph") return [block.text];
        if (block.kind === "bullets") return block.items;
        if (block.kind === "code") return [block.code];
        return [...block.columns, ...block.rows.flatMap((row) => row)];
      })].join("\n").toLowerCase();
      return hay.includes(needle);
    });
  }, [query]);

  const active: AutolangDocSection | undefined =
    sections.find((section) => section.id === activeId) ?? sections[0];

  return (
    <Dialog title="Tài liệu Autolang trong App Studio" onClose={onClose} width="max-w-5xl">
      <div className="flex h-[min(70vh,620px)] min-h-0 flex-col gap-3">
        <div className="flex shrink-0 items-center gap-2">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm trong tài liệu (ví dụ: supportsMobile, /share/, C5)"
            aria-label="Tìm trong tài liệu Autolang"
            spellCheck={false}
            className="os-field min-w-0 flex-1 rounded-md px-2.5 py-1.5 text-[11px] text-[var(--os-fg)]"
          />
          <ToolButton onClick={onClose}>Đóng</ToolButton>
        </div>

        <div className="flex min-h-0 flex-1 gap-3">
          <nav
            aria-label="Mục tài liệu Autolang"
            className="os-scroll flex w-48 shrink-0 flex-col gap-0.5 overflow-y-auto rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-1.5"
          >
            {sections.length === 0 ? (
              <p className="px-2 py-3 text-[11px] text-[var(--os-muted)]">Không tìm thấy mục phù hợp.</p>
            ) : (
              sections.map((section) => (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => setActiveId(section.id)}
                  aria-current={active?.id === section.id ? "true" : undefined}
                  className={cn(
                    "rounded-md px-2 py-1.5 text-left text-[11px] transition-colors",
                    active?.id === section.id
                      ? "bg-[var(--os-accent)]/14 font-medium text-[var(--os-accent)]"
                      : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
                  )}
                >
                  {section.title}
                </button>
              ))
            )}
          </nav>

          <article className="os-scroll min-h-0 flex-1 space-y-3 overflow-y-auto rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-3.5">
            {active ? (
              <>
                <header className="space-y-1 border-b border-[var(--os-line-soft)] pb-2.5">
                  <h3 className="text-[15px] font-semibold text-[var(--os-fg)]">{active.title}</h3>
                  <p className="text-[11px] leading-relaxed text-[var(--os-muted)]">{active.summary}</p>
                </header>
                {active.blocks.map((block, index) => (
                  <DocBlock key={index} block={block} />
                ))}
              </>
            ) : (
              <p className="text-[12px] text-[var(--os-muted)]">Chọn một mục hoặc đổi từ khóa tìm kiếm.</p>
            )}
          </article>
        </div>
      </div>
    </Dialog>
  );
}
