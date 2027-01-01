"use client";

import { childKey } from "../child-key";
import { memo, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Copy, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { UICalendarEvent, UIContextMenuItem, UINode } from "@/runtime/contracts/ui";
import { dispatchToolEvent } from "@/runtime/shell/app-host-manager";
import { modifierStyle } from "../modifier-style";

type OpenMenuFn = (event: ReactMouseEvent<HTMLElement>, items: UIContextMenuItem[], targetValue: string) => void;

const WEEKDAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function toIsoDate(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function buildMonthGrid(monthStr: string) {
  const [yStr, mStr] = monthStr.split("-");
  const year = Number(yStr) || new Date().getFullYear();
  const monthIdx = Math.max(0, Math.min(11, (Number(mStr) || 1) - 1));
  const first = new Date(year, monthIdx, 1);
  const startOffset = (first.getDay() + 6) % 7; // Monday = 0
  const gridStart = new Date(year, monthIdx, 1 - startOffset);
  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      iso: toIsoDate(d),
      day: d.getDate(),
      inMonth: d.getMonth() === monthIdx,
    });
  }
  return { year, monthIdx, cells };
}

function shiftMonth(monthStr: string, delta: number) {
  const [yStr, mStr] = monthStr.split("-");
  const d = new Date(Number(yStr) || 2026, (Number(mStr) || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export const DataGridNodeView = memo(function DataGridNodeView({
  node,
  instanceId,
  onOpenMenu,
}: {
  node: Extract<UINode, { type: "datagrid" }>;
  instanceId: string;
  onOpenMenu: OpenMenuFn;
}) {
  const [query, setQuery] = useState("");
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const pageSize = node.pageSize ?? 25;

  const processed = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = node.rows.map((cells, originalIndex) => ({ originalIndex, cells }));
    if (q) {
      list = list.filter((row) => row.cells.some((c) => c.toLowerCase().includes(q)));
    }
    if (sortCol !== null) {
      list = [...list].sort((a, b) => {
        const av = a.cells[sortCol] ?? "";
        const bv = b.cells[sortCol] ?? "";
        const cmp = av.localeCompare(bv, "vi", { numeric: true });
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    return list;
  }, [node.rows, query, sortCol, sortDir]);

  const totalPages = Math.max(1, Math.ceil(processed.length / pageSize));
  const safePage = Math.min(totalPages, page);
  const visible = processed.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (colIdx: number) => {
    if (sortCol === colIdx) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(colIdx);
      setSortDir("asc");
    }
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.filterable !== false ? (
        <div className="flex items-center gap-2">
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Lọc dữ liệu..."
            aria-label="Lọc bảng dữ liệu"
            className="os-field flex-1"
          />
          <span className="text-[11px] text-[var(--os-theme-text-muted)]">
            {processed.length} dòng
          </span>
        </div>
      ) : null}
      <div
        className="os-scroll overflow-auto rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)]"
        style={node.height ? { maxHeight: node.height } : undefined}
      >
        <table className="os-table">
          {node.caption ? <caption className="os-table-caption">{node.caption}</caption> : null}
          <thead>
            <tr>
              {node.columns.map((col, idx) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  aria-sort={sortCol === idx ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                >
                  {node.sortable !== false && col.sortable !== false ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(idx)}
                      className="inline-flex items-center gap-1 font-semibold hover:text-[var(--os-theme-primary)]"
                    >
                      <span>{col.label}</span>
                      {sortCol === idx ? (
                        sortDir === "asc" ? (
                          <ArrowUp className="size-3" aria-hidden />
                        ) : (
                          <ArrowDown className="size-3" aria-hidden />
                        )
                      ) : null}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr
                key={row.originalIndex}
                onClick={() => dispatchToolEvent(instanceId, "click", node.id, String(row.originalIndex))}
                tabIndex={0}
                onKeyDown={(event) => {
                  // Keys typed inside an editable cell belong to that cell.
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    dispatchToolEvent(instanceId, "click", node.id, String(row.originalIndex));
                  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    const next = event.key === "ArrowDown"
                      ? event.currentTarget.nextElementSibling
                      : event.currentTarget.previousElementSibling;
                    if (next instanceof HTMLElement) {
                      event.preventDefault();
                      next.focus();
                    }
                  }
                }}
                onContextMenu={
                  node.contextMenu?.length
                    ? (event) => onOpenMenu(event, node.contextMenu!, String(row.originalIndex))
                    : node.rightClick
                      ? (event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          dispatchToolEvent(instanceId, "contextmenu", node.id, String(row.originalIndex));
                        }
                      : undefined
                }
                className="cursor-pointer hover:bg-[var(--os-theme-secondary)] focus-visible:bg-[var(--os-theme-secondary)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--os-theme-primary)]"
              >
                {node.columns.map((col, ci) => {
                  const val = row.cells[ci] ?? "";
                  return (
                    <td key={col.key}>
                      {node.editable && col.editable !== false ? (
                        <input
                          // Remounts when the app changes the cell, otherwise it keeps showing the old text.
                          key={val}
                          defaultValue={val}
                          aria-label={col.label}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
                          }}
                          onBlur={(e) => {
                            if (e.target.value !== val) {
                              dispatchToolEvent(
                                instanceId,
                                "change",
                                node.id,
                                JSON.stringify({ row: row.originalIndex, col: col.key, value: e.target.value }),
                              );
                            }
                          }}
                          className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 focus:border-[var(--os-theme-primary)] focus:outline-none"
                        />
                      ) : (
                        val
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr>
                <td colSpan={node.columns.length} className="text-center text-[var(--os-theme-text-muted)]">
                  {query.trim() ? "Không có dòng nào khớp." : "Chưa có dữ liệu."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {totalPages > 1 ? (
        <div className="flex items-center justify-between text-[11.5px] text-[var(--os-theme-text-muted)]">
          <span>Trang {safePage} / {totalPages}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              aria-label="Trang trước"
              onClick={() => setPage(safePage - 1)}
              className="os-button os-button-outline os-button-sm"
            >
              <ChevronLeft className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              aria-label="Trang sau"
              onClick={() => setPage(safePage + 1)}
              className="os-button os-button-outline os-button-sm"
            >
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
});

export const CalendarNodeView = memo(function CalendarNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "calendar" }>;
  instanceId: string;
}) {
  const [viewMonth, setViewMonth] = useState(node.month);
  useEffect(() => {
    setViewMonth(node.month);
  }, [node.month]);
  const { cells, year, monthIdx } = useMemo(() => buildMonthGrid(viewMonth), [viewMonth]);
  const eventsByDate = useMemo(() => {
    const map = new Map<string, UICalendarEvent[]>();
    for (const ev of node.events ?? []) {
      const arr = map.get(ev.date) ?? [];
      arr.push(ev);
      map.set(ev.date, arr);
    }
    return map;
  }, [node.events]);

  return (
    <div
      className="flex flex-col gap-2 rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-3"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <div className="os-calendar-header flex items-center justify-between">
        <strong className="text-[14px] font-semibold text-[var(--os-theme-text)]">
          Tháng {monthIdx + 1}/{year}
        </strong>
        {node.showNavigation !== false ? (
          <div className="os-calendar-nav flex items-center gap-1">
            <button
              type="button"
              aria-label="Tháng trước"
              onClick={() => {
                const next = shiftMonth(viewMonth, -1);
                setViewMonth(next);
                dispatchToolEvent(instanceId, "change", `${node.id}:month`, next);
              }}
              className="os-button os-button-outline os-button-sm"
            >
              <ChevronLeft className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Tháng sau"
              onClick={() => {
                const next = shiftMonth(viewMonth, 1);
                setViewMonth(next);
                dispatchToolEvent(instanceId, "change", `${node.id}:month`, next);
              }}
              className="os-button os-button-outline os-button-sm"
            >
              <ChevronRight className="size-3.5" aria-hidden />
            </button>
          </div>
        ) : null}
      </div>
      <div className="os-calendar-grid text-center text-[11px] font-semibold text-[var(--os-theme-text-muted)]">
        {WEEKDAY_LABELS.map((w) => (
          <div key={w} className="py-1">{w}</div>
        ))}
      </div>
      <div className="os-calendar-grid">
        {cells.map((cell) => {
          const evs = eventsByDate.get(cell.iso) ?? [];
          const selected = node.selectedDate === cell.iso;
          return (
            <button
              key={cell.iso}
              type="button"
              onClick={() => dispatchToolEvent(instanceId, "click", node.id, cell.iso)}
              className={cn(
                "os-calendar-cell",
                !cell.inMonth && "os-calendar-cell-muted",
                selected && "os-calendar-cell-selected",
              )}
            >
              <span className="text-[11.5px] font-semibold text-[var(--os-theme-text)]">
                {cell.day}
              </span>
              {evs.slice(0, 2).map((ev, index) => (
                <span
                  key={childKey(evs, index, "ev")}
                  className={cn(
                    "truncate rounded px-1 py-0.5 text-[10px] font-medium",
                    ev.tone === "error"
                      ? "bg-[var(--os-theme-danger-soft)] text-[var(--os-theme-danger)]"
                      : ev.tone === "warn"
                        ? "bg-[var(--os-theme-warning-soft)] text-[var(--os-theme-warning)]"
                        : "bg-[var(--os-theme-accent-soft)] text-[var(--os-theme-accent)]",
                  )}
                >
                  {ev.time ? `${ev.time} ` : ""}{ev.title}
                </span>
              ))}
              {evs.length > 2 ? (
                <span className="text-[9.5px] text-[var(--os-theme-text-muted)]">
                  +{evs.length - 2} khác
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
});

export const WeekCalendarNodeView = memo(function WeekCalendarNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "weekcalendar" }>;
  instanceId: string;
}) {
  const days = useMemo(() => {
    const [y, m, d] = node.weekStart.split("-").map(Number);
    const start = new Date(y || 2026, (m || 1) - 1, d || 1);
    return Array.from({ length: 7 }, (_, i) => {
      const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return { iso: toIsoDate(cur), label: `${WEEKDAY_LABELS[(cur.getDay() + 6) % 7]} ${cur.getDate()}/${cur.getMonth() + 1}` };
    });
  }, [node.weekStart]);

  return (
    <div
      className="grid grid-cols-1 gap-2 rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-3 sm:grid-cols-7"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {days.map((day) => {
        const evs = (node.events ?? []).filter((e) => e.date === day.iso);
        const selected = node.selectedDate === day.iso;
        return (
          <div
            key={day.iso}
            className={cn(
              "flex flex-col gap-1 rounded-lg border p-2",
              selected
                ? "border-[var(--os-theme-accent)] bg-[var(--os-theme-accent-soft)]"
                : "border-[var(--os-theme-border-soft)]",
            )}
          >
            <button
              type="button"
              onClick={() => dispatchToolEvent(instanceId, "click", node.id, day.iso)}
              className="text-left text-[11.5px] font-semibold text-[var(--os-theme-text)]"
            >
              {day.label}
            </button>
            {evs.map((ev, index) => (
              <div
                key={childKey(evs, index, "ev")}
                className="rounded bg-[var(--os-theme-secondary)] px-1.5 py-1 text-[10.5px]"
              >
                <div className="font-medium text-[var(--os-theme-text)]">{ev.title}</div>
                {ev.time ? <div className="text-[10px] text-[var(--os-theme-text-muted)]">{ev.time}</div> : null}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
});

export const AgendaNodeView = memo(function AgendaNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "agenda" }>;
  instanceId: string;
}) {
  const grouped = useMemo(() => {
    const map = new Map<string, UICalendarEvent[]>();
    for (const ev of node.items) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    for (const list of map.values()) list.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [node.items]);

  if (grouped.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-4 text-center text-[12.5px] text-[var(--os-theme-text-muted)]">
        {node.emptyText || "Không có sự kiện nào."}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {grouped.map(([date, evs]) => (
        <div key={date} className="flex flex-col gap-1.5">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--os-theme-text-muted)]">
            {date}
          </div>
          {evs.map((ev, index) => (
            <button
              key={childKey(evs, index, "ev")}
              type="button"
              onClick={() => node.id && dispatchToolEvent(instanceId, "click", node.id, ev.id)}
              className="flex items-start justify-between gap-3 rounded-lg border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-2.5 text-left hover:border-[var(--os-theme-accent)]"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-[var(--os-theme-text)]">{ev.title}</div>
                {ev.description ? (
                  <div className="mt-0.5 text-[11.5px] text-[var(--os-theme-text-muted)]">{ev.description}</div>
                ) : null}
              </div>
              {ev.time ? (
                <span className="shrink-0 font-mono text-[11px] text-[var(--os-theme-text-muted)]">
                  {ev.time}{ev.endTime ? ` - ${ev.endTime}` : ""}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
});

export const TimelineNodeView = memo(function TimelineNodeView({
  node,
}: {
  node: Extract<UINode, { type: "timeline" }>;
}) {
  return (
    <ol
      className="relative flex flex-col gap-3 border-l-2 border-[var(--os-theme-border)] pl-4"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.items.map((item, idx) => (
        <li key={item.id ?? idx} className="relative">
          <span
            aria-hidden
            className={cn(
              "absolute -left-[22px] top-1.5 size-2.5 rounded-full ring-2 ring-[var(--os-theme-surface)]",
              item.tone === "error"
                ? "bg-[var(--os-theme-danger)]"
                : item.tone === "warn"
                  ? "bg-[var(--os-theme-warning)]"
                  : "bg-[var(--os-theme-primary)]",
            )}
          />
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[13px] font-semibold text-[var(--os-theme-text)]">{item.title}</span>
            {item.time ? (
              <span className="font-mono text-[11px] text-[var(--os-theme-text-muted)]">{item.time}</span>
            ) : null}
          </div>
          {item.description ? (
            <p className="mt-0.5 text-[12px] text-[var(--os-theme-text-muted)]">{item.description}</p>
          ) : null}
        </li>
      ))}
    </ol>
  );
});

export const KanbanNodeView = memo(function KanbanNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "kanban" }>;
  instanceId: string;
}) {
  return (
    <div className="os-kanban os-scroll" style={node.modifier ? modifierStyle(node.modifier) : undefined}>
      {node.columns.map((col, index) => (
        <div key={childKey(node.columns, index, "col")} className="os-kanban-col">
          <div className="flex items-center justify-between px-1">
            <strong className="text-[12.5px] font-semibold text-[var(--os-theme-text)]">{col.title}</strong>
            <span className="rounded-full bg-[var(--os-theme-surface)] px-1.5 text-[10.5px] font-semibold text-[var(--os-theme-text-muted)]">
              {col.cards.length}
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {col.cards.map((card, index) => (
              <button
                key={childKey(col.cards, index, "card")}
                type="button"
                onClick={() =>
                  dispatchToolEvent(instanceId, "click", node.id, `${col.id}:${card.id}`)
                }
                className="os-kanban-card"
              >
                <span className="text-[12.5px] font-medium text-[var(--os-theme-text)]">{card.title}</span>
                {card.subtitle ? (
                  <span className="text-[11px] text-[var(--os-theme-text-muted)]">{card.subtitle}</span>
                ) : null}
                {card.badge ? (
                  <span className={cn("os-badge mt-0.5 self-start", `os-tone-${card.tone ?? "info"}`)}>
                    {card.badge}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
});

export const AvatarNodeView = memo(function AvatarNodeView({
  node,
}: {
  node: Extract<UINode, { type: "avatar" }>;
}) {
  const sizeCls = node.size === "sm" ? "size-7 text-[11px]" : node.size === "lg" ? "size-12 text-[16px]" : "size-9 text-[13px]";
  const initials = node.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "?";
  const statusColor =
    node.status === "online"
      ? "bg-emerald-500"
      : node.status === "busy"
        ? "bg-rose-500"
        : node.status === "offline"
          ? "bg-slate-400"
          : null;
  return (
    <div
      className={cn("relative inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--os-theme-accent-soft)] font-semibold text-[var(--os-theme-accent)]", sizeCls)}
      title={node.name}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.src && /^data:image\//.test(node.src) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={node.src} alt={node.name} className="size-full rounded-full object-cover" />
      ) : (
        <span>{initials}</span>
      )}
      {statusColor ? (
        <span className={cn("absolute bottom-0 right-0 size-2.5 rounded-full ring-2 ring-[var(--os-theme-surface)]", statusColor)} />
      ) : null}
    </div>
  );
});

export const TagNodeView = memo(function TagNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "tag" }>;
  instanceId: string;
}) {
  return (
    <span
      className={cn("os-badge inline-flex items-center gap-1", `os-tone-${node.tone ?? "info"}`)}
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <span>{node.label}</span>
      {node.removable && node.id ? (
        <button
          type="button"
          aria-label={`Xóa ${node.label}`}
          onClick={() => dispatchToolEvent(instanceId, "click", node.id!, node.label)}
          className="grid size-3.5 place-items-center rounded-full hover:bg-black/10"
        >
          <X className="size-2.5" aria-hidden />
        </button>
      ) : null}
    </span>
  );
});

export const KeyValueNodeView = memo(function KeyValueNodeView({
  node,
}: {
  node: Extract<UINode, { type: "keyvalue" }>;
}) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--os-theme-border-soft)] py-1.5 text-[12.5px]"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <span className="text-[var(--os-theme-text-muted)]">{node.label}</span>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("font-medium text-[var(--os-theme-text)]", node.mono && "font-mono text-[12px]")}>
          {node.value}
        </span>
        {node.copyable ? (
          <button
            type="button"
            aria-label={`Sao chép ${node.label}`}
            onClick={() => navigator.clipboard?.writeText(node.value)}
            className="grid size-5 place-items-center rounded text-[var(--os-theme-text-muted)] hover:bg-[var(--os-theme-secondary)]"
          >
            <Copy className="size-3" aria-hidden />
          </button>
        ) : null}
      </span>
    </div>
  );
});

export const DescriptionListNodeView = memo(function DescriptionListNodeView({
  node,
}: {
  node: Extract<UINode, { type: "descriptionlist" }>;
}) {
  const cols = Math.max(1, Math.min(4, node.columns ?? 2));
  return (
    <dl
      className="grid gap-3 rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-3"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        ...(node.modifier ? modifierStyle(node.modifier) : undefined),
      }}
    >
      {node.items.map((item, i) => (
        <div key={i} className="min-w-0">
          <dt className="text-[11px] font-medium text-[var(--os-theme-text-muted)]">{item.label}</dt>
          <dd className="mt-0.5 break-words text-[13px] font-semibold text-[var(--os-theme-text)]">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
});

export const AccordionNodeView = memo(function AccordionNodeView({
  node,
}: {
  node: Extract<UINode, { type: "accordion" }>;
}) {
  const [openIds, setOpenIds] = useState<Set<string>>(
    () => new Set(node.items.filter((i) => i.defaultOpen).map((i) => i.id)),
  );
  const toggle = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(node.allowMultiple ? prev : []);
      if (prev.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  return (
    <div
      className="divide-y divide-[var(--os-theme-border-soft)] overflow-hidden rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)]"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      {node.items.map((item, index) => {
        const isOpen = openIds.has(item.id);
        return (
          <div key={childKey(node.items, index, "item")}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggle(item.id)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[var(--os-theme-secondary)]"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-[var(--os-theme-text)]">
                  {item.title}
                </span>
                {item.subtitle ? (
                  <span className="block truncate text-[11px] text-[var(--os-theme-text-muted)]">
                    {item.subtitle}
                  </span>
                ) : null}
              </span>
              {isOpen ? (
                <ChevronDown className="size-4 shrink-0 text-[var(--os-theme-text-muted)]" aria-hidden />
              ) : (
                <ChevronRight className="size-4 shrink-0 text-[var(--os-theme-text-muted)]" aria-hidden />
              )}
            </button>
            {isOpen ? (
              <div className="border-t border-[var(--os-theme-border-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--os-theme-text-muted)]">
                {item.content}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
});

export const EmptyStateNodeView = memo(function EmptyStateNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "emptystate" }>;
  instanceId: string;
}) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--os-theme-border)] bg-[var(--os-theme-surface)] px-5 py-8 text-center"
      style={node.modifier ? modifierStyle(node.modifier) : undefined}
    >
      <div className="text-[14px] font-semibold text-[var(--os-theme-text)]">{node.title}</div>
      {node.description ? (
        <p className="max-w-sm text-[12.5px] text-[var(--os-theme-text-muted)]">{node.description}</p>
      ) : null}
      {node.actionLabel && node.actionId ? (
        <button
          type="button"
          onClick={() => dispatchToolEvent(instanceId, "click", node.actionId!, "")}
          className="os-button os-button-primary os-button-sm mt-1"
        >
          {node.actionLabel}
        </button>
      ) : null}
    </div>
  );
});

export const SkeletonNodeView = memo(function SkeletonNodeView({
  node,
}: {
  node: Extract<UINode, { type: "skeleton" }>;
}) {
  if (node.variant === "avatar") {
    return (
      <div
        className="os-skeleton rounded-full"
        style={{ width: node.width ?? 40, height: node.height ?? 40 }}
        aria-hidden
      />
    );
  }
  if (node.variant === "card") {
    return (
      <div
        className="os-skeleton w-full rounded-xl"
        style={{ height: node.height ?? 110, width: node.width }}
        aria-hidden
      />
    );
  }
  if (node.variant === "rect") {
    return (
      <div
        className="os-skeleton"
        style={{ width: node.width ?? "100%", height: node.height ?? 48 }}
        aria-hidden
      />
    );
  }
  const lines = node.lines ?? 3;
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className="os-skeleton h-3.5"
          style={{ width: i === lines - 1 ? "68%" : "100%" }}
        />
      ))}
    </div>
  );
});

export const VirtualListNodeView = memo(function VirtualListNodeView({
  node,
  instanceId,
}: {
  node: Extract<UINode, { type: "virtuallist" }>;
  instanceId: string;
}) {
  const itemHeight = node.itemHeight ?? 48;
  const height = node.height ?? 340;
  const [scrollTop, setScrollTop] = useState(0);
  const isEmpty = node.items.length === 0;
  // The scroller is recreated at the top once an emptied list fills up again.
  if (isEmpty && scrollTop !== 0) setScrollTop(0);
  const totalHeight = node.items.length * itemHeight;
  const start = Math.max(0, Math.floor(scrollTop / itemHeight) - 3);
  const visibleCount = Math.ceil(height / itemHeight) + 6;
  const end = Math.min(node.items.length, start + visibleCount);

  if (isEmpty) {
    return (
      <div className="rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)] p-4 text-center text-[12.5px] text-[var(--os-theme-text-muted)]">
        {node.emptyText || "Danh sách trống."}
      </div>
    );
  }

  return (
    <div
      className="os-scroll overflow-auto rounded-xl border border-[var(--os-theme-border-soft)] bg-[var(--os-theme-surface)]"
      style={{ height, ...(node.modifier ? modifierStyle(node.modifier) : undefined) }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: totalHeight, position: "relative" }}>
        {node.items.slice(start, end).map((raw, relIdx) => {
          const idx = start + relIdx;
          const item = typeof raw === "string" ? { title: raw, id: undefined, clickId: undefined, subtitle: undefined, meta: undefined } : raw;
          const target = item.id ?? String(idx);
          return (
            <button
              key={target}
              type="button"
              onClick={() => dispatchToolEvent(instanceId, "click", item.clickId ?? node.id, target)}
              style={{
                position: "absolute",
                top: idx * itemHeight,
                left: 0,
                right: 0,
                height: itemHeight,
              }}
              className="flex items-center justify-between gap-2 border-b border-[var(--os-theme-border-soft)] px-3 text-left hover:bg-[var(--os-theme-secondary)]"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-[var(--os-theme-text)]">{item.title}</div>
                {item.subtitle ? (
                  <div className="truncate text-[11px] text-[var(--os-theme-text-muted)]">{item.subtitle}</div>
                ) : null}
              </div>
              {item.meta ? (
                <span className="shrink-0 font-mono text-[11px] text-[var(--os-theme-text-muted)]">{item.meta}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
});
