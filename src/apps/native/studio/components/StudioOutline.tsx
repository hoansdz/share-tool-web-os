"use client";

import { memo, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import type { AScriptSymbols, ASourceRange } from "autolang-compiler";
import { cn } from "@/lib/cn";
import { basename } from "@/lib/path";

export interface OutlineSymbolNode {
  id: string;
  name: string;
  kind: "class" | "enum" | "function" | "method" | "property" | "variable";
  detail?: string;
  range?: ASourceRange;
  selectionRange?: ASourceRange;
  children?: OutlineSymbolNode[];
}

interface StudioOutlineProps {
  activeFile: string | null;
  symbols: AScriptSymbols | null;
  cursorLine: number;
  onJumpToRange(line: number, column?: number, length?: number): void;
}

const KIND_BADGE: Record<OutlineSymbolNode["kind"], { label: string; className: string }> = {
  class: { label: "C", className: "bg-[#7c3aed]/15 text-[#7c3aed]" },
  enum: { label: "E", className: "bg-[#b45309]/15 text-[#b45309]" },
  function: { label: "F", className: "bg-[#2563eb]/15 text-[#2563eb]" },
  method: { label: "M", className: "bg-[#0284c7]/15 text-[#0284c7]" },
  property: { label: "P", className: "bg-[#0f766e]/15 text-[#0f766e]" },
  variable: { label: "V", className: "bg-slate-200 text-slate-700" },
};

function matchesFile(modulePath: string | undefined, activeFile: string | null): boolean {
  if (!modulePath || !activeFile) return true;
  const normMod = modulePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const normActive = activeFile.replace(/\\/g, "/").replace(/^\/+/, "");
  return normActive === normMod || normActive.endsWith(`/${normMod}`) || basename(normActive) === basename(normMod);
}

export function buildOutlineTree(
  symbols: AScriptSymbols | null,
  activeFile: string | null,
): OutlineSymbolNode[] {
  if (!symbols) return [];
  const nodes: OutlineSymbolNode[] = [];

  for (const cls of symbols.classes ?? []) {
    if (cls.library) continue;
    if (cls.module && !matchesFile(cls.module, activeFile)) continue;
    const isEnum = (cls.enumEntries?.length ?? 0) > 0 || cls.kind === "enum";
    const children: OutlineSymbolNode[] = [];

    for (const entry of cls.enumEntries ?? []) {
      children.push({
        id: `${cls.symbolId ?? cls.name}:enum:${entry}`,
        name: entry,
        kind: "variable",
      });
    }

    for (const prop of cls.properties ?? []) {
      const typeLabel = prop.type?.name ? `${prop.type.name}${prop.type.nullable ? "?" : ""}` : undefined;
      children.push({
        id: prop.id ?? `${cls.symbolId ?? cls.name}:prop:${prop.name}`,
        name: prop.name,
        kind: "property",
        detail: typeLabel,
        range: prop.range,
        selectionRange: prop.selectionRange,
      });
    }

    const methodMap = cls.functions ?? {};
    for (const overloads of Object.values(methodMap)) {
      for (const fn of overloads ?? []) {
        const paramsText = (fn.params ?? []).map((p) => p.name).join(", ");
        const retText = fn.returnType?.name ? `: ${fn.returnType.name}` : "";
        children.push({
          id: fn.symbolId ?? `${cls.symbolId ?? cls.name}:fn:${fn.id}:${fn.name}`,
          name: `${fn.name}(${paramsText})`,
          kind: "method",
          detail: retText ? retText.slice(2) : undefined,
          range: fn.range,
          selectionRange: fn.selectionRange,
        });
      }
    }

    nodes.push({
      id: cls.symbolId ?? `cls:${cls.classId}:${cls.name}`,
      name: cls.name,
      kind: isEnum ? "enum" : "class",
      range: cls.range,
      selectionRange: cls.selectionRange,
      children,
    });
  }

  for (const fn of symbols.functions ?? []) {
    if (fn.library || fn.ownerClassId !== null) continue;
    if (fn.module && !matchesFile(fn.module, activeFile)) continue;
    const paramsText = (fn.params ?? []).map((p) => p.name).join(", ");
    nodes.push({
      id: fn.symbolId ?? `fn:${fn.id}:${fn.name}`,
      name: `${fn.name}(${paramsText})`,
      kind: "function",
      detail: fn.returnType?.name || undefined,
      range: fn.range,
      selectionRange: fn.selectionRange,
    });
  }

  for (const g of symbols.globals ?? []) {
    if (g.module && !matchesFile(g.module, activeFile)) continue;
    nodes.push({
      id: g.id ?? `global:${g.name}`,
      name: g.name,
      kind: "variable",
      detail: g.type?.name ? `${g.type.name}${g.type.nullable ? "?" : ""}` : undefined,
      range: g.range,
      selectionRange: g.selectionRange,
    });
  }

  return nodes;
}

function isLineInRange(range: ASourceRange | undefined, line: number): boolean {
  if (!range || range.line <= 0) return false;
  const endLine = range.endLine >= range.line ? range.endLine : range.line;
  return line >= range.line && line <= endLine;
}

export const StudioOutline = memo(function StudioOutline({
  activeFile,
  symbols,
  cursorLine,
  onJumpToRange,
}: StudioOutlineProps) {
  const [filter, setFilter] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const tree = useMemo(() => buildOutlineTree(symbols, activeFile), [activeFile, symbols]);

  const filteredTree = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return tree;
    const result: OutlineSymbolNode[] = [];
    for (const node of tree) {
      const selfMatch = node.name.toLowerCase().includes(q);
      const matchingChildren = (node.children ?? []).filter((c) => c.name.toLowerCase().includes(q));
      if (selfMatch || matchingChildren.length > 0) {
        result.push({
          ...node,
          children: selfMatch ? node.children : matchingChildren,
        });
      }
    }
    return result;
  }, [filter, tree]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (node: OutlineSymbolNode, depth: number) => {
    const hasChildren = (node.children?.length ?? 0) > 0;
    const collapsed = collapsedIds.has(node.id);
    const targetRange = node.selectionRange ?? node.range;
    const canJump = Boolean(targetRange && targetRange.line > 0);
    const active = isLineInRange(node.range ?? node.selectionRange, cursorLine);
    const badge = KIND_BADGE[node.kind];

    return (
      <div key={node.id}>
        <div
          className={cn(
            "flex items-center gap-1 rounded px-1.5 py-1 text-[11px] transition-colors",
            active ? "bg-[var(--os-accent)]/12 text-[var(--os-fg)]" : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
          )}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-label={collapsed ? `Mở rộng ${node.name}` : `Thu gọn ${node.name}`}
              onClick={() => toggleCollapse(node.id)}
              className="grid size-4 shrink-0 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line)]"
            >
              {collapsed ? (
                <ChevronRight className="size-3" aria-hidden />
              ) : (
                <ChevronDown className="size-3" aria-hidden />
              )}
            </button>
          ) : (
            <span className="size-4 shrink-0" />
          )}

          <button
            type="button"
            disabled={!canJump}
            onClick={() => {
              if (!targetRange) return;
              const length =
                targetRange.endLine === targetRange.line && targetRange.endCol > targetRange.col
                  ? targetRange.endCol - targetRange.col
                  : undefined;
              onJumpToRange(targetRange.line, targetRange.col, length);
            }}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-1.5 text-left",
              !canJump && "cursor-default opacity-85",
            )}
            title={canJump ? `${node.name} (Dòng ${targetRange!.line})` : node.name}
          >
            <span className={cn("grid size-4 shrink-0 place-items-center rounded font-mono text-[9px] font-bold", badge.className)}>
              {badge.label}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono">{node.name}</span>
            {node.detail ? (
              <span className="shrink-0 truncate max-w-20 font-mono text-[10px] text-[var(--os-muted)]">
                {node.detail}
              </span>
            ) : null}
          </button>
        </div>

        {hasChildren && !collapsed ? (
          <div>{node.children!.map((child) => renderNode(child, depth + 1))}</div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--os-line-soft)] px-2.5 py-2">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-[var(--os-muted)]">
            Cấu trúc tệp
          </div>
          {activeFile ? (
            <div className="truncate font-mono text-[10px] text-[var(--os-muted)]">{basename(activeFile)}</div>
          ) : null}
        </div>
        <span className="shrink-0 font-mono text-[10px] text-[var(--os-muted)]">{tree.length}</span>
      </div>

      <div className="shrink-0 border-b border-[var(--os-line-soft)] p-2">
        <div className="relative flex items-center">
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Lọc biểu tượng..."
            aria-label="Lọc biểu tượng trong tệp"
            className="os-field w-full rounded px-2 py-1 pr-6 text-[11px]"
          />
          {filter ? (
            <button
              type="button"
              aria-label="Xóa bộ lọc"
              onClick={() => setFilter("")}
              className="absolute right-1 grid size-4 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]"
            >
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <div className="os-scroll min-h-0 flex-1 overflow-auto p-1.5">
        {!activeFile ? (
          <p className="px-2 py-3 text-[11px] text-[var(--os-muted)]">Mở một tệp .atl để xem cấu trúc.</p>
        ) : filteredTree.length === 0 ? (
          <p className="px-2 py-3 text-[11px] text-[var(--os-muted)]">
            {filter.trim() ? "Không tìm thấy biểu tượng phù hợp." : "Chưa có biểu tượng trong tệp này."}
          </p>
        ) : (
          filteredTree.map((node) => renderNode(node, 0))
        )}
      </div>
    </div>
  );
});
