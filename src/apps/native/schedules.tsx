"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Clock,
  ExternalLink,
  Link,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2,
} from "lucide-react";
import { getDescriptor } from "@/apps/registry";
import { notifySystem } from "@/components/notifications/notify";
import { cn } from "@/lib/cn";
import type { ScheduleLogEntry, ScheduleTaskSummary } from "@/runtime/autolang/scheduler/contracts/types";
import {
  SchedulerHttpTransport,
  type AiUsageResponse,
  type DeploymentInfo,
  type DeploymentScriptDetail,
  type TaskRunItem,
} from "@/runtime/autolang/scheduler/transport/http-transport";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useShellStore } from "@/store/shell-store";
import {
  canCancel,
  canToggleEnabled,
  collectProjectIds,
  describeTrigger,
  formatDuration,
  formatWhen,
  getTaskTimezone,
  groupTasks,
  isFailing,
  isRecurring,
  isTaskActive,
  isTaskEnabled,
  relativeTime,
  runWarning,
  scheduleTitle,
  statusLabel,
  type TaskGroupKey,
} from "./schedules-model";
import { AutomationPanel } from "./automation-panel";
import { ApiLinksPanel } from "./schedules-api-links";
import { STORE_APPS } from "./store/catalog";
import { SwitchTrack } from "@/components/switch";
import { ClearSearchButton, Dialog, EmptyState, NATIVE_APP_CLASS, Spinner, ToolButton, Toolbar } from "./ui";

const HISTORY_PAGE_SIZE = 20;
const REFRESH_IDLE_MS = 30_000;
const REFRESH_ACTIVE_MS = 3_000;
const CLOCK_TICK_MS = 30_000;
const GATEWAY_BASE_URL = "/api/scheduler";

const GROUP_LABELS: Record<TaskGroupKey, string> = {
  attention: "Cần chú ý",
  upcoming: "Sắp tới",
  paused: "Đang tắt",
  finished: "Đã xong",
};

const GROUP_ORDER: readonly TaskGroupKey[] = ["attention", "upcoming", "paused", "finished"];

const STATUS_STYLE = {
  error: {
    color: "text-[#b91c1c]",
    badge: "bg-[#fef2f2] text-[#b91c1c] border-[#dc2626]/25",
  },
  warn: {
    color: "text-[#b45309]",
    badge: "bg-[#fffbeb] text-[#b45309] border-[#d97706]/25",
  },
  info: {
    color: "text-[var(--os-accent)]",
    badge: "bg-[var(--os-accent)]/10 text-[var(--os-accent)] border-[var(--os-accent)]/25",
  },
  muted: {
    color: "text-[var(--os-muted)]",
    badge: "bg-[var(--os-line-soft)] text-[var(--os-muted)] border-[var(--os-line)]",
  },
} as const;

function statusVisual(status: string, runId?: string) {
  if (isFailing(status)) return { ...STATUS_STYLE.error, icon: CircleAlert };
  if (status === "RETRY_WAIT" || status === "WAITING_CHILDREN" || status === "CANCELLING") {
    return { ...STATUS_STYLE.warn, icon: AlertTriangle };
  }
  if (status === "RUNNING") return { ...STATUS_STYLE.info, icon: Loader2 };
  if (status === "QUEUED" && runId) return { ...STATUS_STYLE.info, icon: Clock };
  if (status === "COMPLETED") return { ...STATUS_STYLE.info, icon: CheckCircle2 };
  if (status === "CANCELLED") return { ...STATUS_STYLE.muted, icon: PauseCircle };
  return { ...STATUS_STYLE.muted, icon: Clock };
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function SchedulesApp() {
  const shellApps = useShellStore((state) => state.apps);
  const transport = useMemo(() => new SchedulerHttpTransport({ baseUrl: GATEWAY_BASE_URL }), []);

  const [tasks, setTasks] = useState<ScheduleTaskSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [aiUsage, setAiUsage] = useState<AiUsageResponse | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  const [activeTab, setActiveTab] = useState<"schedules" | "automation">("schedules");
  const [view, setView] = useState<"schedules" | "api">("schedules");
  const [appFilter, setAppFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | TaskGroupKey>("all");
  const [query, setQuery] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [finishedOpen, setFinishedOpen] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const [confirmRunTask, setConfirmRunTask] = useState<ScheduleTaskSummary | null>(null);
  const [confirmDeleteTask, setConfirmDeleteTask] = useState<ScheduleTaskSummary | null>(null);

  const [deployments, setDeployments] = useState<Record<string, DeploymentInfo>>({});
  const fetchedDeploymentIdsRef = useRef<Set<string>>(new Set());

  const [history, setHistory] = useState<TaskRunItem[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoadedFor, setHistoryLoadedFor] = useState<string | null>(null);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PAGE_SIZE);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [runLogs, setRunLogs] = useState<Record<string, ScheduleLogEntry[]>>({});
  const [runLogError, setRunLogError] = useState<{ runId: string; text: string } | null>(null);
  const [loadingRunLogId, setLoadingRunLogId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const listReqIdRef = useRef(0);
  const historyReqIdRef = useRef(0);
  const hasActiveRef = useRef(false);
  const schedulePollRef = useRef<() => void>(() => {});
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resolveAppName = useCallback(
    (projectId?: string): string => {
      if (!projectId) return "Hệ thống";
      return shellApps[projectId]?.name ?? getDescriptor(projectId)?.label ?? STORE_APPS.find((app) => app.id === projectId)?.name ?? projectId;
    },
    [shellApps],
  );

  const isAppInstalled = useCallback(
    (projectId?: string): boolean => {
      if (!projectId) return false;
      return Boolean(shellApps[projectId] || getDescriptor(projectId));
    },
    [shellApps],
  );

  const fetchTasks = useCallback(
    async (manual = false) => {
      const reqId = ++listReqIdRef.current;
      if (manual) setRefreshing(true);
      try {
        const [nextTasks, nextAi] = await Promise.all([
          transport.listTasks(),
          transport.getAiUsage().catch(() => null),
        ]);
        if (!mountedRef.current || reqId !== listReqIdRef.current) return;
        const list = Array.isArray(nextTasks) ? nextTasks : [];
        hasActiveRef.current = list.some((task) => isTaskActive(task));
        setTasks(list);
        setAiUsage(nextAi);
        setLoadError(null);
        setLoaded(true);
        setNow(Date.now());
      } catch (cause) {
        if (!mountedRef.current || reqId !== listReqIdRef.current) return;
        setLoadError(errorMessage(cause));
        setLoaded(true);
      } finally {
        if (mountedRef.current && reqId === listReqIdRef.current) {
          setRefreshing(false);
        }
      }
    },
    [transport],
  );

  useEffect(() => {
    mountedRef.current = true;

    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const scheduleNext = () => {
      clearTimer();
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const delay = hasActiveRef.current ? REFRESH_ACTIVE_MS : REFRESH_IDLE_MS;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void runCycle();
      }, delay);
    };

    const runCycle = async () => {
      await fetchTasks(false);
      if (mountedRef.current) scheduleNext();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        clearTimer();
        void runCycle();
      } else {
        clearTimer();
      }
    };

    schedulePollRef.current = scheduleNext;
    void runCycle();
    document.addEventListener("visibilitychange", handleVisibility);

    const clockId = setInterval(() => {
      setNow(Date.now());
    }, CLOCK_TICK_MS);

    return () => {
      mountedRef.current = false;
      clearTimer();
      clearInterval(clockId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [fetchTasks]);

  const projectOptions = useMemo(() => collectProjectIds(tasks), [tasks]);

  const filteredTasks = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tasks.filter((task) => {
      if (appFilter !== "all" && task.projectId !== appFilter) return false;
      if (!needle) return true;
      const appLabel = resolveAppName(task.projectId).toLowerCase();
      const title = scheduleTitle(task).toLowerCase();
      return title.includes(needle) || appLabel.includes(needle) || (task.scriptName ?? "").toLowerCase().includes(needle);
    });
  }, [tasks, appFilter, query, resolveAppName]);

  const grouped = useMemo(() => {
    const all = groupTasks(filteredTasks, now);
    if (statusFilter === "all") return all;
    return {
      attention: statusFilter === "attention" ? all.attention : [],
      upcoming: statusFilter === "upcoming" ? all.upcoming : [],
      paused: statusFilter === "paused" ? all.paused : [],
      finished: statusFilter === "finished" ? all.finished : [],
    };
  }, [filteredTasks, now, statusFilter]);

  useEffect(() => {
    if (!selectedId || confirmRunTask || confirmDeleteTask) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId, confirmRunTask, confirmDeleteTask]);

  const onlyFinishedHasItems =
    grouped.finished.length > 0 &&
    grouped.attention.length === 0 &&
    grouped.upcoming.length === 0 &&
    grouped.paused.length === 0;
  const isFinishedExpanded = finishedOpen || onlyFinishedHasItems;

  const selectedTask = useMemo(
    () => (selectedId ? tasks.find((task) => task.id === selectedId) ?? null : null),
    [tasks, selectedId],
  );

  const selectedDeploymentId = selectedTask?.deploymentId;
  useEffect(() => {
    if (!selectedDeploymentId) return;
    if (fetchedDeploymentIdsRef.current.has(selectedDeploymentId)) return;
    fetchedDeploymentIdsRef.current.add(selectedDeploymentId);

    void transport
      .getDeployment(selectedDeploymentId)
      .then((info) => {
        if (!mountedRef.current) return;
        setDeployments((prev) => ({ ...prev, [selectedDeploymentId]: info }));
      })
      .catch(() => {
        // Selecting the schedule again retries.
        fetchedDeploymentIdsRef.current.delete(selectedDeploymentId);
      });
  }, [selectedDeploymentId, transport]);

  const historyTaskId = selectedTask?.id;
  const selectedHistoryKey = selectedTask
    ? `${selectedTask.id}|${selectedTask.runId ?? ""}|${selectedTask.status}|${selectedTask.updatedAt}`
    : null;

  useEffect(() => {
    if (!historyTaskId || !selectedHistoryKey) return;
    const taskId = historyTaskId;
    const reqId = ++historyReqIdRef.current;

    void transport
      .getTaskRuns(taskId)
      .then((items) => {
        if (!mountedRef.current || reqId !== historyReqIdRef.current) return;
        setHistory(Array.isArray(items) ? items : []);
        setHistoryError(null);
        setHistoryLoadedFor(taskId);
      })
      .catch((cause) => {
        if (!mountedRef.current || reqId !== historyReqIdRef.current) return;
        setHistoryError(errorMessage(cause));
        setHistoryLoadedFor(taskId);
      });
  }, [historyTaskId, selectedHistoryKey, transport]);

  const getScriptDetail = useCallback(
    (task: ScheduleTaskSummary | null): DeploymentScriptDetail | undefined => {
      if (!task?.deploymentId) return undefined;
      const dep = deployments[task.deploymentId];
      return dep?.scriptDetails?.find((item) => item.name === task.scriptName);
    },
    [deployments],
  );

  const selectedDetail = getScriptDetail(selectedTask);
  const confirmRunDetail = getScriptDetail(confirmRunTask);

  const handleSelectTask = (taskId: string) => {
    if (taskId === selectedId) return;
    setSelectedId(taskId);
    setHistory([]);
    setHistoryError(null);
    setHistoryLoadedFor(null);
    setHistoryLimit(HISTORY_PAGE_SIZE);
    setExpandedRunId(null);
  };

  const handleToggleRunLog = async (runId: string) => {
    if (expandedRunId === runId) {
      setExpandedRunId(null);
      return;
    }
    setExpandedRunId(runId);
    setRunLogError(null);
    setLoadingRunLogId(runId);
    try {
      const entries = await transport.getRunLogs(runId);
      if (!mountedRef.current) return;
      setRunLogs((prev) => ({ ...prev, [runId]: Array.isArray(entries) ? entries : [] }));
    } catch (cause) {
      if (!mountedRef.current) return;
      setRunLogError({ runId, text: errorMessage(cause) });
    } finally {
      if (mountedRef.current) {
        setLoadingRunLogId((curr) => (curr === runId ? null : curr));
      }
    }
  };

  const runAction = async (
    taskId: string,
    action: () => Promise<void>,
    successMsg: string,
    errorPrefix: string,
    onDone?: () => void,
  ) => {
    setBusyTaskId(taskId);
    try {
      await action();
      if (!mountedRef.current) return;
      notifySystem("info", successMsg);
      onDone?.();
      await fetchTasks(false);
      // A run may have just started, so switch to the faster refresh now.
      if (mountedRef.current) schedulePollRef.current();
    } catch (cause) {
      if (!mountedRef.current) return;
      notifySystem("error", `${errorPrefix}: ${errorMessage(cause)}`);
    } finally {
      if (mountedRef.current) {
        setBusyTaskId((curr) => (curr === taskId ? null : curr));
      }
    }
  };

  const handleToggleEnabled = (task: ScheduleTaskSummary) => {
    const enabled = isTaskEnabled(task);
    void runAction(
      task.id,
      async () => {
        if (enabled) await transport.disableTask(task.id);
        else await transport.enableTask(task.id);
      },
      enabled ? "Đã tắt lịch" : "Đã bật lịch",
      enabled ? "Không tắt được lịch" : "Không bật được lịch",
    );
  };

  const handleConfirmRun = () => {
    const task = confirmRunTask;
    if (!task) return;
    setConfirmRunTask(null);
    void runAction(
      task.id,
      async () => {
        await transport.restartTask(task.id);
      },
      "Đã gửi yêu cầu chạy ngay",
      "Không chạy được lịch",
    );
  };

  const handleCancel = (task: ScheduleTaskSummary) => {
    void runAction(
      task.id,
      async () => {
        await transport.cancelTask(task.id);
      },
      "Đã gửi yêu cầu hủy lần chạy",
      "Không hủy được lần chạy",
    );
  };

  const handleConfirmDelete = () => {
    const task = confirmDeleteTask;
    if (!task) return;
    setConfirmDeleteTask(null);
    void runAction(
      task.id,
      async () => {
        await transport.deleteTask(task.id);
      },
      "Đã xóa lịch",
      "Không xóa được lịch",
      () => {
        if (selectedId === task.id) setSelectedId(null);
      },
    );
  };

  const handleOpenOwnerApp = (projectId: string) => {
    void openApp(projectId).catch((cause) => {
      notifySystem("error", `Không mở được ứng dụng: ${errorMessage(cause)}`);
    });
  };

  const visibleHistory = history.slice(0, historyLimit);
  const selectedIsBusy = selectedTask ? busyTaskId === selectedTask.id : false;

  if (view === "api") {
    return <ApiLinksPanel transport={transport} resolveAppName={resolveAppName} onBack={() => setView("schedules")} />;
  }

  return (
    <div className={cn(NATIVE_APP_CLASS, "@container text-[var(--os-fg)]")}>
      <div className="flex shrink-0 items-center gap-1 border-b border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] px-3 pt-1.5">
        <button
          type="button"
          aria-pressed={activeTab === "schedules"}
          onClick={() => setActiveTab("schedules")}
          className={cn(
            "border-b-2 px-2.5 pb-2 pt-1 text-[12px] font-medium transition-colors",
            activeTab === "schedules"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "border-transparent text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Lịch chạy
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "automation"}
          onClick={() => setActiveTab("automation")}
          className={cn(
            "border-b-2 px-2.5 pb-2 pt-1 text-[12px] font-medium transition-colors",
            activeTab === "automation"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "border-transparent text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Tự động hóa
        </button>
      </div>

      {activeTab === "automation" ? (
        <AutomationPanel />
      ) : (
      <>
      <Toolbar className="gap-2 bg-[var(--os-theme-surface)] px-3 py-2">
        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--os-muted)]">
          <span className="sr-only">Lọc theo ứng dụng</span>
          <select
            value={appFilter}
            onChange={(event) => setAppFilter(event.target.value)}
            aria-label="Lọc theo ứng dụng"
            className="os-field h-7 rounded-md px-2 !py-0 text-[11px] text-[var(--os-fg)] max-md:h-9"
          >
            <option value="all">Tất cả ứng dụng</option>
            {projectOptions.map((id) => (
              <option key={id} value={id}>
                {resolveAppName(id)}
              </option>
            ))}
          </select>
        </label>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--os-muted)]">
          <span className="sr-only">Lọc theo trạng thái</span>
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as "all" | TaskGroupKey)}
            aria-label="Lọc theo trạng thái"
            className="os-field h-7 rounded-md px-2 !py-0 text-[11px] text-[var(--os-fg)] max-md:h-9"
          >
            <option value="all">Tất cả trạng thái</option>
            {GROUP_ORDER.map((key) => (
              <option key={key} value={key}>
                {GROUP_LABELS[key]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-[140px] max-w-xs flex-1 items-center gap-1.5 rounded-md border border-[var(--os-line)] bg-[var(--os-card-bg)] px-2 focus-within:ring-2 focus-within:ring-[var(--os-accent)]/40">
          <Search className="size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm lịch chạy"
            aria-label="Tìm lịch chạy"
            spellCheck={false}
            className="h-7 min-w-0 flex-1 bg-transparent text-[11px] text-[var(--os-fg)] outline-none placeholder:text-[var(--os-muted)] max-md:h-9"
          />
          {query ? (
            <ClearSearchButton onClick={() => setQuery("")} />
          ) : null}
        </label>

        <ToolButton onClick={() => void fetchTasks(true)} disabled={refreshing}>
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} aria-hidden />
          Tải lại
        </ToolButton>

        <ToolButton onClick={() => setView("api")}>
          <Link className="size-3.5" aria-hidden />
          Link API
        </ToolButton>

        {aiUsage && aiUsage.configured ? (
          <div className="ml-auto rounded-md border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-2.5 py-1 text-[11px] text-[var(--os-muted)]">
            Lượt AI hôm nay:{" "}
            <span className="font-medium tabular-nums text-[var(--os-fg)]">
              còn {aiUsage.remaining}/{aiUsage.limit}
            </span>
          </div>
        ) : null}
      </Toolbar>

      {loaded && loadError && tasks.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dc2626]/25 bg-[#fef2f2] px-3 py-1.5 text-[11px] text-[#b91c1c]">
          <span className="inline-flex items-center gap-1.5">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            Chưa cập nhật được: {loadError}
          </span>
          <ToolButton onClick={() => void fetchTasks(true)}>Thử lại</ToolButton>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col @min-[700px]:flex-row">
        <div
          className={cn(
            "os-scroll min-h-0 min-w-0 flex-1 overflow-y-auto",
            selectedTask ? "hidden @min-[700px]:block" : "block",
          )}
        >
          {!loaded ? (
            <Spinner label="Đang tải lịch chạy" />
          ) : loadError && tasks.length === 0 ? (
            <EmptyState
              icon={<CircleAlert className="size-5 text-[#b91c1c]" aria-hidden />}
              title="Chưa tải được danh sách lịch"
              hint={loadError}
              action={
                <ToolButton tone="primary" onClick={() => void fetchTasks(true)}>
                  Thử lại
                </ToolButton>
              }
            />
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={<CalendarClock className="size-5" aria-hidden />}
              title="Chưa có lịch nào"
              hint="Bật lịch trong Nhật ký hoặc nhờ Trợ lý tạo lịch."
            />
          ) : filteredTasks.length === 0 ? (
            <EmptyState
              icon={<CalendarClock className="size-5" aria-hidden />}
              title="Ứng dụng này chưa có lịch nào"
            />
          ) : (
            <div className="divide-y divide-[var(--os-line-soft)]">
              {GROUP_ORDER.map((groupKey) => {
                const items = grouped[groupKey];
                if (items.length === 0) return null;

                const isFinishedGroup = groupKey === "finished";
                const expanded = !isFinishedGroup || isFinishedExpanded;

                return (
                  <section key={groupKey} aria-label={GROUP_LABELS[groupKey]}>
                    {isFinishedGroup ? (
                      <button
                        type="button"
                        onClick={() => setFinishedOpen((open) => !open)}
                        aria-expanded={expanded}
                        className="flex w-full items-center justify-between bg-[var(--os-theme-surface)] px-3 py-1.5 text-left text-[11px] font-semibold text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]/60"
                      >
                        <span className="inline-flex items-center gap-1">
                          {expanded ? (
                            <ChevronDown className="size-3.5" aria-hidden />
                          ) : (
                            <ChevronRight className="size-3.5" aria-hidden />
                          )}
                          {GROUP_LABELS[groupKey]}
                        </span>
                        <span className="tabular-nums">{items.length}</span>
                      </button>
                    ) : (
                      <div className="flex items-center justify-between bg-[var(--os-theme-surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--os-muted)]">
                        <span>{GROUP_LABELS[groupKey]}</span>
                        <span className="tabular-nums">{items.length}</span>
                      </div>
                    )}

                    {expanded ? (
                      <div className="divide-y divide-[var(--os-line-soft)]">
                        {items.map((task) => {
                          const title = scheduleTitle(task, getScriptDetail(task));
                          const appName = resolveAppName(task.projectId);
                          const tz = getTaskTimezone(task);
                          const visual = statusVisual(task.status, task.runId);
                          const StatusIcon = visual.icon;
                          const label = statusLabel(task.status, task.runId);
                          const isSelected = selectedTask?.id === task.id;
                          const failing = isFailing(task.status);
                          const nextWhen = task.nextRunAt ? formatWhen(task.nextRunAt, now, tz) : null;
                          const nextRel = task.nextRunAt ? relativeTime(task.nextRunAt, now) : null;
                          const showSpinner = task.status === "RUNNING" && Boolean(task.runId);

                          return (
                            <button
                              key={task.id}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => handleSelectTask(task.id)}
                              className={cn(
                                "flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--os-accent)]",
                                isSelected
                                  ? "bg-[var(--os-accent)]/10"
                                  : "hover:bg-[var(--os-line-soft)]/60",
                              )}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <StatusIcon
                                    className={cn(
                                      "size-3.5 shrink-0",
                                      visual.color,
                                      showSpinner && "animate-spin",
                                    )}
                                    aria-hidden
                                  />
                                  <span className="truncate text-[13px] font-semibold text-[var(--os-fg)]">
                                    {title}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-[11px] text-[var(--os-muted)]">
                                  {appName} · {describeTrigger(task)}
                                </p>
                                {failing && (task.error || task.message) ? (
                                  <p className="mt-1 line-clamp-2 break-words text-[11px] text-[#b91c1c]">
                                    {task.error || task.message}
                                  </p>
                                ) : null}
                              </div>

                              <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                                {/* "Xong" next to a future time reads as if that run were done. */}
                                {task.status !== "COMPLETED" || isFinishedGroup ? (
                                  <span
                                    className={cn(
                                      "rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none",
                                      visual.badge,
                                    )}
                                  >
                                    {label}
                                  </span>
                                ) : null}
                                {nextWhen && isTaskEnabled(task) ? (
                                  <>
                                    <span className="mt-0.5 text-[11px] font-medium text-[var(--os-fg)]">
                                      {nextWhen}
                                    </span>
                                    {nextRel ? (
                                      <span className="text-[11px] text-[var(--os-muted)]">{nextRel}</span>
                                    ) : null}
                                  </>
                                ) : null}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </div>

        {selectedTask ? (
          <aside
            aria-label="Chi tiết lịch"
            className="os-scroll flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] p-3.5 @min-[700px]:w-[380px] @min-[700px]:flex-none @min-[700px]:border-l"
          >
            <div className="flex items-center @min-[700px]:hidden">
              <ToolButton onClick={() => setSelectedId(null)}>
                <ArrowLeft className="size-3.5" aria-hidden />
                Quay lại
              </ToolButton>
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {(() => {
                  const visual = statusVisual(selectedTask.status, selectedTask.runId);
                  const StatusIcon = visual.icon;
                  return (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium",
                        visual.badge,
                      )}
                    >
                      <StatusIcon className="size-3" aria-hidden />
                      {statusLabel(selectedTask.status, selectedTask.runId)}
                    </span>
                  );
                })()}
                <span className="text-[11px] font-medium text-[var(--os-muted)]">
                  {resolveAppName(selectedTask.projectId)}
                </span>
              </div>
              <h2 className="break-words text-[15px] font-semibold leading-snug text-[var(--os-fg)]">
                {scheduleTitle(selectedTask, selectedDetail)}
              </h2>
              {selectedDetail?.description ? (
                <p className="text-[12px] leading-relaxed text-[var(--os-muted)]">
                  {selectedDetail.description}
                </p>
              ) : null}
            </div>

            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-3 text-[11px]">
              <dt className="text-[var(--os-muted)]">Ứng dụng</dt>
              <dd className="text-[var(--os-fg)]">{resolveAppName(selectedTask.projectId)}</dd>
              <dt className="text-[var(--os-muted)]">Lịch lặp</dt>
              <dd className="text-[var(--os-fg)]">{describeTrigger(selectedTask)}</dd>
              <dt className="text-[var(--os-muted)]">Lần chạy tới</dt>
              <dd className="text-[var(--os-fg)]">
                {selectedTask.nextRunAt && isTaskEnabled(selectedTask)
                  ? `${formatWhen(selectedTask.nextRunAt, now, getTaskTimezone(selectedTask))} (${relativeTime(selectedTask.nextRunAt, now)})`
                  : "Không có"}
              </dd>
              <dt className="text-[var(--os-muted)]">Lần chạy cuối</dt>
              <dd className="text-[var(--os-fg)]">
                {statusLabel(selectedTask.status, selectedTask.runId)}
              </dd>
            </dl>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {canToggleEnabled(selectedTask, now) ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isTaskEnabled(selectedTask)}
                    disabled={selectedIsBusy}
                    onClick={() => handleToggleEnabled(selectedTask)}
                    className={cn(
                      "inline-flex h-7 items-center gap-2 rounded-md border px-2 text-[11px] font-medium transition-colors max-md:h-9 disabled:cursor-not-allowed disabled:opacity-45",
                      "border-[var(--os-line)] bg-[var(--os-card-bg)] text-[var(--os-fg)]",
                    )}
                  >
                    <SwitchTrack checked={isTaskEnabled(selectedTask)} />
                    {isTaskEnabled(selectedTask) ? "Đang bật" : "Đang tắt"}
                  </button>
                ) : null}

                {!isTaskActive(selectedTask) ? (
                  <ToolButton
                    tone="primary"
                    disabled={selectedIsBusy}
                    onClick={() => setConfirmRunTask(selectedTask)}
                  >
                    <Play className="size-3.5" aria-hidden />
                    Chạy ngay
                  </ToolButton>
                ) : null}

                {canCancel(selectedTask) ? (
                  <ToolButton disabled={selectedIsBusy} onClick={() => handleCancel(selectedTask)}>
                    <Square className="size-3.5" aria-hidden />
                    Hủy lần chạy
                  </ToolButton>
                ) : null}

                {selectedTask.projectId && isAppInstalled(selectedTask.projectId) ? (
                  <ToolButton
                    disabled={selectedIsBusy}
                    onClick={() => handleOpenOwnerApp(selectedTask.projectId as string)}
                  >
                    <ExternalLink className="size-3.5" aria-hidden />
                    Mở {resolveAppName(selectedTask.projectId)}
                  </ToolButton>
                ) : null}

                <ToolButton
                  tone="danger"
                  disabled={selectedIsBusy}
                  onClick={() => setConfirmDeleteTask(selectedTask)}
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  Xóa
                </ToolButton>
              </div>

              {selectedTask.projectId && isAppInstalled(selectedTask.projectId) && isRecurring(selectedTask) ? (
                <p className="text-[11px] text-[var(--os-muted)]">
                  Muốn đổi giờ, mở {resolveAppName(selectedTask.projectId)}.
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <h3 className="text-[11px] font-semibold text-[var(--os-muted)]">Lịch sử chạy</h3>
              {historyLoadedFor !== selectedTask.id ? (
                <Spinner label="Đang tải lịch sử" />
              ) : historyError && history.length === 0 ? (
                <p className="rounded-lg border border-[#dc2626]/25 bg-[#fef2f2] px-3 py-2.5 text-[11px] text-[#b91c1c]">
                  Chưa tải được lịch sử: {historyError}
                </p>
              ) : history.length === 0 ? (
                <p className="rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-3 py-2.5 text-[11px] text-[var(--os-muted)]">
                  Chưa có lần chạy nào.
                </p>
              ) : (
                <div className="divide-y divide-[var(--os-line-soft)] overflow-hidden rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)]">
                  {visibleHistory.map((item) => {
                    const visual = statusVisual(item.status, item.id);
                    const duration = formatDuration(item.startedAt, item.finishedAt);
                    const isOpen = expandedRunId === item.id;
                    const logs = runLogs[item.id];
                    const tz = getTaskTimezone(selectedTask);
                    const whenText = formatWhen(item.startedAt || item.createdAt, now, tz);
                    const noteText = item.error || item.message;

                    return (
                      <div key={item.id}>
                        <button
                          type="button"
                          onClick={() => void handleToggleRunLog(item.id)}
                          aria-expanded={isOpen}
                          className="flex w-full items-start gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--os-line-soft)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--os-accent)]"
                        >
                          {isOpen ? (
                            <ChevronDown className="mt-0.5 size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />
                          ) : (
                            <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                              <span
                                className={cn(
                                  "rounded border px-1 py-0 text-[11px] font-medium",
                                  visual.badge,
                                )}
                              >
                                {statusLabel(item.status, item.id)}
                              </span>
                              <span className="text-[var(--os-fg)]">{whenText}</span>
                              {duration ? (
                                <span className="tabular-nums text-[var(--os-muted)]">{duration}</span>
                              ) : null}
                            </div>
                            {noteText ? (
                              <p
                                className={cn(
                                  "mt-0.5 break-words text-[11px]",
                                  isFailing(item.status)
                                    ? "text-[#b91c1c]"
                                    : "text-[var(--os-muted)]",
                                )}
                              >
                                {noteText}
                              </p>
                            ) : null}
                          </div>
                        </button>

                        {isOpen ? (
                          <div className="border-t border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] px-3 py-2 text-[11px]">
                            {loadingRunLogId === item.id ? (
                              <p className="text-[var(--os-muted)]">Đang tải ghi chép…</p>
                            ) : runLogError?.runId === item.id ? (
                              <p className="text-[#b91c1c]">Chưa tải được ghi chép: {runLogError.text}</p>
                            ) : !logs || logs.length === 0 ? (
                              <p className="text-[var(--os-muted)]">Không có ghi chép</p>
                            ) : (
                              <ul className="space-y-1">
                                {logs.map((entry, idx) => (
                                  <li
                                    key={`${item.id}-${idx}`}
                                    className={cn(
                                      "break-words leading-relaxed",
                                      entry.level === "error"
                                        ? "text-[#b91c1c]"
                                        : entry.level === "warn"
                                          ? "text-[#b45309]"
                                          : "text-[var(--os-fg)]",
                                    )}
                                  >
                                    <span className="mr-1.5 font-mono text-[var(--os-muted)]">
                                      {formatWhen(entry.createdAt, now, tz)}
                                    </span>
                                    {entry.message}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              {history.length > visibleHistory.length ? (
                <div className="flex justify-center pt-1">
                  <ToolButton onClick={() => setHistoryLimit((limit) => limit + HISTORY_PAGE_SIZE)}>
                    Xem thêm ({history.length - visibleHistory.length})
                  </ToolButton>
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      {confirmRunTask ? (
        <Dialog
          title="Chạy lịch ngay?"
          onClose={() => setConfirmRunTask(null)}
          footer={
            <div className="flex justify-end gap-1.5">
              <ToolButton onClick={() => setConfirmRunTask(null)}>Hủy</ToolButton>
              <ToolButton tone="primary" onClick={handleConfirmRun}>
                Chạy ngay
              </ToolButton>
            </div>
          }
        >
          <p className="text-[13px] leading-relaxed text-[var(--os-fg)]">
            Bạn muốn chạy lịch &ldquo;{scheduleTitle(confirmRunTask, confirmRunDetail)}&rdquo; ngay bây giờ?
          </p>
          {(() => {
            const warning = runWarning(confirmRunDetail?.permissions);
            if (!warning) return null;
            return (
              <p className="mt-2.5 rounded-md border border-[#d97706]/25 bg-[#fffbeb] px-2.5 py-2 text-[11px] leading-relaxed text-[#b45309]">
                {warning}
              </p>
            );
          })()}
        </Dialog>
      ) : null}

      {confirmDeleteTask ? (
        <Dialog
          title="Xóa lịch?"
          onClose={() => setConfirmDeleteTask(null)}
          footer={
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmDeleteTask(null)}
                className="inline-flex h-7 items-center justify-center rounded-md border border-[var(--os-line)] bg-[var(--os-card-bg)] px-2.5 text-[11px] font-medium text-[var(--os-fg)] hover:bg-white max-md:h-9"
              >
                Giữ lại
              </button>
              <ToolButton tone="danger" onClick={handleConfirmDelete}>
                Xóa
              </ToolButton>
            </div>
          }
        >
          <p className="text-[13px] leading-relaxed text-[var(--os-fg)]">
            Xóa lịch &ldquo;{scheduleTitle(confirmDeleteTask, getScriptDetail(confirmDeleteTask))}&rdquo;? Lịch sử chạy cũng bị xóa. Không thể hoàn tác.
          </p>
        </Dialog>
      ) : null}
      </>
      )}
    </div>
  );
}
