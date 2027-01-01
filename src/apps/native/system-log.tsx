"use client";

import packageInfo from "../../../package.json";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CircleAlert,
  Copy,
  Info,
  Search,
  Trash2,
} from "lucide-react";
import { getDescriptor } from "@/apps/registry";
import { notifySystem } from "@/components/notifications/notify";
import {
  clearLog,
  formatLogReport,
  readLog,
  subscribeLog,
  type LogEntry,
  type LogLevel,
} from "@/lib/system-log";
import { useShellStore } from "@/store/shell-store";
import { cn } from "@/lib/cn";
import {
  DEFAULT_LOG_FILTER,
  LEVEL_LABELS,
  LOG_PAGE_SIZE,
  SOURCE_LABELS,
  TIME_RANGE_OPTIONS,
  WEBOS_APP_FILTER,
  collectAppIds,
  filterLogEntries,
  formatLogDateTime,
  formatLogTime,
  precedingEntries,
  type LogLevelFilter,
  type LogTimeRange,
} from "./system-log-model";
import { ClearSearchButton, Dialog, EmptyState, NATIVE_APP_CLASS, ToolButton, Toolbar } from "./ui";

const LEVEL_OPTIONS: ReadonlyArray<{ value: LogLevelFilter; label: string }> = [
  { value: "all", label: "Tất cả" },
  { value: "error", label: "Lỗi" },
  { value: "warn", label: "Cảnh báo" },
  { value: "info", label: "Tin" },
];

const LEVEL_STYLE: Record<LogLevel, { icon: typeof Info; color: string; badge: string }> = {
  error: {
    icon: CircleAlert,
    color: "text-[#b91c1c]",
    badge: "bg-[#fef2f2] text-[#b91c1c] border-[#dc2626]/25",
  },
  warn: {
    icon: AlertTriangle,
    color: "text-[#b45309]",
    badge: "bg-[#fffbeb] text-[#b45309] border-[#d97706]/25",
  },
  info: {
    icon: Info,
    color: "text-[var(--os-accent)]",
    badge: "bg-[var(--os-accent)]/10 text-[var(--os-accent)] border-[var(--os-accent)]/25",
  },
};

function buildEnvironmentLines(): string[] {
  const viewport =
    typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "unknown";
  const agent = typeof navigator !== "undefined" ? navigator.userAgent : "unknown";
  const online = typeof navigator !== "undefined" ? (navigator.onLine ? "online" : "offline") : "unknown";
  return [
    `WebOS: ${packageInfo.version}`,
    `User-Agent: ${agent}`,
    `Viewport: ${viewport}`,
    `Mạng: ${online}`,
  ];
}

export function SystemLogApp() {
  const shellApps = useShellStore((state) => state.apps);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState<number>(() => Date.now());
  const [level, setLevel] = useState<LogLevelFilter>(DEFAULT_LOG_FILTER.level);
  const [appFilter, setAppFilter] = useState<string>(DEFAULT_LOG_FILTER.appId);
  const [range, setRange] = useState<LogTimeRange>(DEFAULT_LOG_FILTER.range);
  const [query, setQuery] = useState<string>(DEFAULT_LOG_FILTER.query);
  const [visibleCount, setVisibleCount] = useState<number>(LOG_PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  const resolveAppName = useCallback(
    (appId?: string): string => {
      if (!appId) return "WebOS";
      return shellApps[appId]?.name ?? getDescriptor(appId)?.label ?? appId;
    },
    [shellApps],
  );

  useEffect(() => {
    mountedRef.current = true;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;

    const load = async () => {
      const id = ++requestIdRef.current;
      try {
        const next = await readLog();
        if (!mountedRef.current || id !== requestIdRef.current) return;
        setEntries(next);
        setNow(Date.now());
        setLoaded(true);
      } catch {
        if (!mountedRef.current || id !== requestIdRef.current) return;
        setLoaded(true);
      }
    };

    const scheduleReload = () => {
      if (reloadTimer) return;
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        void load();
      }, 500);
    };

    void load();
    const unsubscribe = subscribeLog(scheduleReload);
    return () => {
      mountedRef.current = false;
      if (reloadTimer) clearTimeout(reloadTimer);
      unsubscribe();
    };
  }, []);

  const appOptions = useMemo(() => collectAppIds(entries), [entries]);

  const filtered = useMemo(
    () => filterLogEntries(entries, { level, appId: appFilter, range, query }, now, resolveAppName),
    [entries, level, appFilter, range, query, now, resolveAppName],
  );

  const visibleEntries = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const selected = useMemo(
    () => (selectedId ? filtered.find((entry) => entry.id === selectedId) ?? null : null),
    [filtered, selectedId],
  );

  useEffect(() => {
    if (!selectedId || confirmClear) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId, confirmClear]);
  const preceding = useMemo(
    () => (selected ? precedingEntries(entries, selected) : []),
    [entries, selected],
  );

  const handleCopyReport = async () => {
    const target = selected ? [selected, ...preceding] : filtered.slice(0, LOG_PAGE_SIZE);
    const report = formatLogReport(target, buildEnvironmentLines());
    try {
      await navigator.clipboard.writeText(report);
      notifySystem("info", "Đã sao chép báo cáo");
    } catch (cause) {
      notifySystem(
        "error",
        `Không sao chép được báo cáo: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  };

  const handleConfirmClear = async () => {
    try {
      await clearLog();
      if (!mountedRef.current) return;
      setConfirmClear(false);
      setSelectedId(null);
      setEntries([]);
      setNow(Date.now());
      notifySystem("info", "Đã xóa nhật ký hệ thống");
    } catch (cause) {
      notifySystem(
        "error",
        `Không xóa được nhật ký: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  };

  const handleRangeChange = (next: LogTimeRange) => {
    setRange(next);
    setNow(Date.now());
    setVisibleCount(LOG_PAGE_SIZE);
  };

  return (
    <div className={cn(NATIVE_APP_CLASS, "@container text-[var(--os-fg)]")}>
      <Toolbar className="gap-2 bg-[var(--os-theme-surface)] px-3 py-2">
        <div role="group" aria-label="Lọc theo mức độ" className="inline-flex items-center gap-1">
          {LEVEL_OPTIONS.map((option) => (
            <ToolButton
              key={option.value}
              active={level === option.value}
              onClick={() => {
                setLevel(option.value);
                setVisibleCount(LOG_PAGE_SIZE);
              }}
            >
              {option.label}
            </ToolButton>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--os-muted)]">
          <span className="sr-only">Lọc theo ứng dụng</span>
          <select
            value={appFilter}
            onChange={(event) => {
              setAppFilter(event.target.value);
              setVisibleCount(LOG_PAGE_SIZE);
            }}
            aria-label="Lọc theo ứng dụng"
            className="os-field h-7 rounded-md px-2 !py-0 text-[11px] text-[var(--os-fg)] max-md:h-9"
          >
            <option value="all">Tất cả ứng dụng</option>
            {appOptions.hasSystemEntries ? <option value={WEBOS_APP_FILTER}>WebOS</option> : null}
            {appOptions.appIds.map((id) => (
              <option key={id} value={id}>
                {resolveAppName(id)}
              </option>
            ))}
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--os-muted)]">
          <span className="sr-only">Khoảng thời gian</span>
          <select
            value={range}
            onChange={(event) => handleRangeChange(event.target.value as LogTimeRange)}
            aria-label="Khoảng thời gian"
            className="os-field h-7 rounded-md px-2 !py-0 text-[11px] text-[var(--os-fg)] max-md:h-9"
          >
            {TIME_RANGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-[140px] flex-1 items-center gap-1.5 rounded-md border border-[var(--os-line)] bg-[var(--os-card-bg)] px-2 focus-within:ring-2 focus-within:ring-[var(--os-accent)]/40 max-w-xs">
          <Search className="size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setVisibleCount(LOG_PAGE_SIZE);
            }}
            placeholder="Tìm trong nhật ký"
            aria-label="Tìm trong nhật ký"
            spellCheck={false}
            className="h-7 min-w-0 flex-1 bg-transparent text-[11px] text-[var(--os-fg)] outline-none placeholder:text-[var(--os-muted)] max-md:h-9"
          />
          {query ? (
            <ClearSearchButton
              onClick={() => {
                setQuery("");
                setVisibleCount(LOG_PAGE_SIZE);
              }}
              />
          ) : null}
        </label>

        <div className="ml-auto flex items-center gap-1.5">
          <ToolButton onClick={() => void handleCopyReport()} disabled={filtered.length === 0 && !selected}>
            <Copy className="size-3.5" aria-hidden />
            Sao chép báo cáo
          </ToolButton>
          <ToolButton
            tone="danger"
            onClick={() => setConfirmClear(true)}
            disabled={entries.length === 0}
          >
            <Trash2 className="size-3.5" aria-hidden />
            Xóa nhật ký
          </ToolButton>
        </div>
      </Toolbar>

      <div className="flex min-h-0 flex-1 flex-col @min-[700px]:flex-row">
        <div
          className={cn(
            "os-scroll min-h-0 min-w-0 flex-1 overflow-y-auto",
            selected ? "hidden @min-[700px]:block" : "block",
          )}
        >
          {!loaded ? (
            <div className="flex h-full items-center justify-center text-[12px] text-[var(--os-muted)]">
              Đang tải nhật ký…
            </div>
          ) : entries.length === 0 ? (
            <EmptyState
              icon={<Info className="size-5" aria-hidden />}
              title="Chưa có sự kiện nào"
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Search className="size-5" aria-hidden />}
              title="Không có sự kiện khớp bộ lọc"
            />
          ) : (
            <div className="divide-y divide-[var(--os-line-soft)]">
              {visibleEntries.map((entry) => {
                const style = LEVEL_STYLE[entry.level];
                const LevelIcon = style.icon;
                const isSelected = selected?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`${LEVEL_LABELS[entry.level]} · ${resolveAppName(entry.appId)} · ${entry.message}`}
                    onClick={() => setSelectedId(entry.id)}
                    className={cn(
                      "flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--os-accent)]",
                      isSelected
                        ? "bg-[var(--os-accent)]/10"
                        : "hover:bg-[var(--os-line-soft)]/60",
                    )}
                  >
                    <span className={cn("mt-0.5 shrink-0", style.color)} title={LEVEL_LABELS[entry.level]}>
                      <LevelIcon className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--os-muted)]">
                        <span className={cn("rounded border px-1 py-0 text-[10px] font-medium", style.badge)}>
                          {LEVEL_LABELS[entry.level]}
                        </span>
                        <span className="font-mono tabular-nums">{formatLogTime(entry.lastAt, now)}</span>
                        <span className="font-medium text-[var(--os-fg)]">{resolveAppName(entry.appId)}</span>
                        {entry.count > 1 ? (
                          <span className="rounded bg-[var(--os-line-soft)] px-1.5 py-0 text-[10px] font-medium text-[var(--os-muted)]">
                            lặp {entry.count} lần
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 break-words text-[12px] leading-snug text-[var(--os-fg)]">
                        {entry.message}
                      </p>
                    </div>
                  </button>
                );
              })}

              {filtered.length > visibleEntries.length ? (
                <div className="flex justify-center p-3">
                  <ToolButton onClick={() => setVisibleCount((count) => count + LOG_PAGE_SIZE)}>
                    Xem thêm ({filtered.length - visibleEntries.length})
                  </ToolButton>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {selected ? (
          <aside
            aria-label="Chi tiết sự kiện"
            className="os-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] p-3.5 @min-[700px]:w-[360px] @min-[700px]:flex-none @min-[700px]:border-l"
          >
            <div className="flex items-center justify-between gap-2 @min-[700px]:hidden">
              <ToolButton onClick={() => setSelectedId(null)}>
                <ArrowLeft className="size-3.5" aria-hidden />
                Quay lại
              </ToolButton>
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium",
                    LEVEL_STYLE[selected.level].badge,
                  )}
                >
                  {LEVEL_LABELS[selected.level]}
                </span>
                <span className="text-[11px] font-medium text-[var(--os-muted)]">
                  {resolveAppName(selected.appId)}
                </span>
              </div>
              <h2 className="break-words text-[13px] font-semibold leading-snug text-[var(--os-fg)]">
                {selected.message}
              </h2>
            </div>

            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-2.5 text-[11px]">
              <dt className="text-[var(--os-muted)]">Sự kiện</dt>
              <dd className="break-all font-mono text-[var(--os-fg)]">{selected.event}</dd>
              <dt className="text-[var(--os-muted)]">Nguồn</dt>
              <dd className="text-[var(--os-fg)]">{SOURCE_LABELS[selected.source]}</dd>
              <dt className="text-[var(--os-muted)]">Lần đầu</dt>
              <dd className="font-mono tabular-nums text-[var(--os-fg)]">{formatLogDateTime(selected.at)}</dd>
              <dt className="text-[var(--os-muted)]">Lần cuối</dt>
              <dd className="font-mono tabular-nums text-[var(--os-fg)]">{formatLogDateTime(selected.lastAt)}</dd>
              <dt className="text-[var(--os-muted)]">Số lần</dt>
              <dd className="tabular-nums text-[var(--os-fg)]">{selected.count}</dd>
              {selected.where ? (
                <>
                  <dt className="text-[var(--os-muted)]">Vị trí</dt>
                  <dd className="break-all font-mono text-[var(--os-fg)]">{selected.where}</dd>
                </>
              ) : null}
            </dl>

            {selected.detail ? (
              <div className="space-y-1">
                <h3 className="text-[11px] font-semibold text-[var(--os-muted)]">Chi tiết</h3>
                <pre className="os-scroll max-h-56 overflow-auto rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-[var(--os-fg)]">
                  {selected.detail}
                </pre>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <h3 className="text-[11px] font-semibold text-[var(--os-muted)]">Ngay trước đó</h3>
              {preceding.length === 0 ? (
                <p className="text-[11px] text-[var(--os-muted)]">Không có sự kiện trong 5 phút trước.</p>
              ) : (
                <div className="divide-y divide-[var(--os-line-soft)] overflow-hidden rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)]">
                  {preceding.map((item) => {
                    const style = LEVEL_STYLE[item.level];
                    const LevelIcon = style.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--os-line-soft)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--os-accent)]"
                      >
                        <LevelIcon className={cn("mt-0.5 size-3.5 shrink-0", style.color)} aria-hidden />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-1.5 text-[10px] text-[var(--os-muted)]">
                            <span className="sr-only">{LEVEL_LABELS[item.level]}</span>
                            <span className="font-mono tabular-nums">{formatLogTime(item.lastAt, now)}</span>
                            <span className="font-medium text-[var(--os-fg)]">{resolveAppName(item.appId)}</span>
                          </div>
                          <p className="truncate text-[11px] text-[var(--os-fg)]">{item.message}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        ) : null}
      </div>

      <footer className="shrink-0 border-t border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] px-3 py-1.5 text-[11px] text-[var(--os-muted)]">
        Nhật ký chỉ lưu trên máy này, tự xóa sau 7 ngày. Không ghi nội dung bạn viết, khóa hay mật khẩu.
      </footer>

      {confirmClear ? (
        <Dialog title="Xóa nhật ký hệ thống?" onClose={() => setConfirmClear(false)}>
          <p className="text-[13px] leading-relaxed text-[var(--os-fg)]">
            Toàn bộ sự kiện đã lưu trên thiết bị này sẽ bị xóa và không thể hoàn tác.
          </p>
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={() => setConfirmClear(false)}>Huỷ</ToolButton>
            <ToolButton tone="danger" onClick={() => void handleConfirmClear()}>
              Xóa nhật ký
            </ToolButton>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
