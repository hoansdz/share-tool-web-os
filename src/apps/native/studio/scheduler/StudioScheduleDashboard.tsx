"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  SchedulerHttpTransport,
  type StorageUsageResponse,
} from "@/runtime/autolang/scheduler/transport/http-transport";
import { subscribeSchedulerEvents } from "@/runtime/autolang/scheduler/transport/sse-client";
import type {
  ScheduleLogEntry,
  ScheduleRunNode,
  ScheduleTaskSummary,
} from "@/runtime/autolang/scheduler/contracts/types";
import { ToolButton } from "../../ui";

interface StudioScheduleDashboardProps {
  projectId: string | null;
  gatewayBaseUrl?: string;
}

type DetailTab = "overview" | "logs" | "history" | "output";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function StudioScheduleDashboard({
  projectId,
  gatewayBaseUrl = "/api/scheduler",
}: StudioScheduleDashboardProps) {
  const transport = useMemo(
    () => new SchedulerHttpTransport({ baseUrl: gatewayBaseUrl }),
    [gatewayBaseUrl],
  );

  const [tasks, setTasks] = useState<ScheduleTaskSummary[]>([]);
  const [runTree, setRunTree] = useState<ScheduleRunNode[]>([]);
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const [serverMetrics, setServerMetrics] = useState<{
    runningTasks: number;
    pendingTasks: number;
    waitingChildrenTasks?: number;
    failedTasks: number;
    container?: { memoryUsedMB: number; memoryLimitMB: number; allowedWorkers: number; baseWorkers: number };
  } | null>(null);
  const [usage, setUsage] = useState<StorageUsageResponse | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("overview");
  const [logs, setLogs] = useState<ScheduleLogEntry[]>([]);
  const [history, setHistory] = useState<
    Array<{ id: string; status: string; progress: number; message: string; createdAt: string }>
  >([]);
  const [outputText, setOutputText] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, storage, tree, metrics] = await Promise.all([
        transport.listTasks(projectId ? { projectId } : undefined),
        transport.getStorageUsage().catch(() => null),
        transport.getRunTree(projectId ?? undefined).catch(() => []),
        transport.getMetrics(projectId ?? undefined).catch(() => null),
      ]);
      setTasks(Array.isArray(list) ? list : []);
      setRunTree(Array.isArray(tree) ? tree : []);
      if (storage) setUsage(storage);
      if (metrics) setServerMetrics(metrics);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể tải danh sách lịch chạy.");
    } finally {
      setLoading(false);
    }
  }, [transport, projectId]);

  const loadTaskDetails = useCallback(
    async (task: ScheduleTaskSummary) => {
      try {
        const runs = await transport.getTaskRuns(task.id);
        setHistory(Array.isArray(runs) ? runs : []);
        const runId = task.runId || runs[0]?.id;
        if (runId) {
          const [runLogs, out] = await Promise.all([
            transport.getRunLogs(runId).catch(() => []),
            transport.getRunOutput(runId).catch(() => ({ output: null })),
          ]);
          setLogs(Array.isArray(runLogs) ? runLogs : []);
          setOutputText(
            out && out.output !== null && out.output !== undefined
              ? JSON.stringify(out.output, null, 2)
              : "",
          );
        } else {
          setLogs([]);
          setOutputText("");
        }
      } catch {
        setLogs([]);
        setHistory([]);
        setOutputText("");
      }
    },
    [transport],
  );

  useEffect(() => {
    void loadTasks();
    return subscribeSchedulerEvents({
      baseUrl: gatewayBaseUrl,
      onEvent: () => void loadTasks(),
      onPollFallback: () => void loadTasks(),
      pollIntervalMs: 8000,
    });
  }, [gatewayBaseUrl, loadTasks]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedId) ?? null,
    [tasks, selectedId],
  );

  useEffect(() => {
    if (selectedTask) void loadTaskDetails(selectedTask);
  }, [selectedTask, loadTaskDetails]);

  const runAction = useCallback(
    async (fn: () => Promise<unknown>) => {
      setError(null);
      try {
        await fn();
        await loadTasks();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Thao tác không thành công.");
      }
    },
    [loadTasks],
  );

  const handleDownloadOutput = () => {
    if (!outputText || !selectedTask) return;
    const blob = new Blob([outputText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${selectedTask.scriptName}-${selectedTask.taskName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 text-[11px] text-[var(--os-fg)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--os-line-soft)] pb-1.5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium">Quản lý lịch chạy</span>
          {usage ? (
            <span className="text-[10px] text-[var(--os-muted)]">
              Dung lượng: {formatBytes(usage.usedBytes)} / {formatBytes(usage.quotaBytes)}
            </span>
          ) : null}
          {serverMetrics ? (
            <span className="text-[10px] text-[var(--os-muted)]">
              Đang chạy: {serverMetrics.runningTasks} | Chờ: {serverMetrics.pendingTasks} | Chờ con:{" "}
              {serverMetrics.waitingChildrenTasks ?? 0} | Lỗi: {serverMetrics.failedTasks}
              {serverMetrics.container
                ? ` | Worker: ${serverMetrics.container.allowedWorkers}/${serverMetrics.container.baseWorkers} | RAM: ${serverMetrics.container.memoryUsedMB.toFixed(0)}/${serverMetrics.container.memoryLimitMB.toFixed(0)} MB`
                : ""}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <ToolButton title="Làm mới danh sách" onClick={() => void loadTasks()} disabled={loading}>
            <RefreshCw className={cn("size-3", loading && "animate-spin")} aria-hidden />
            <span>Làm mới</span>
          </ToolButton>
        </div>
      </div>

      {error ? (
        <p className="rounded border border-[#fb7185]/40 bg-[#fff1f2] px-2 py-1 text-[#881337]">
          {error}
        </p>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-[1.2fr_1fr]">
        <div className="os-scroll min-h-0 overflow-auto rounded border border-[var(--os-line-soft)]">
          {tasks.length === 0 ? (
            <p className="p-3 text-[var(--os-muted)]">
              {loading ? "Đang tải..." : "Chưa có tác vụ nền nào."}
            </p>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="sticky top-0 bg-[var(--os-card-bg)] text-[10px] text-[var(--os-muted)]">
                <tr className="border-b border-[var(--os-line-soft)]">
                  <th className="px-2 py-1.5 font-medium">Lịch chạy</th>
                  <th className="px-2 py-1.5 font-medium">Tên tác vụ</th>
                  <th className="px-2 py-1.5 font-medium">Môi trường</th>
                  <th className="px-2 py-1.5 font-medium">Trạng thái</th>
                  <th className="px-2 py-1.5 font-medium">Tiến độ</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => {
                  const childRuns = task.runId
                    ? runTree.filter((r) => r.parentRunId === task.runId)
                    : [];
                  const expanded = Boolean(task.runId && expandedParents[task.runId]);
                  return (
                    <>
                      <tr
                        key={task.id}
                        onClick={() => setSelectedId(task.id)}
                        className={cn(
                          "cursor-pointer border-b border-[var(--os-line-soft)]/60 hover:bg-[var(--os-hover)]",
                          selectedId === task.id && "bg-[var(--os-hover)] font-medium",
                        )}
                      >
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1">
                            {childRuns.length > 0 && task.runId ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedParents((prev) => ({
                                    ...prev,
                                    [task.runId!]: !prev[task.runId!],
                                  }));
                                }}
                                className="rounded border border-[var(--os-line-soft)] px-1 text-[9px] hover:bg-[var(--os-hover)]"
                              >
                                {expanded ? "Thu gọn" : `Con (${childRuns.length})`}
                              </button>
                            ) : null}
                            <span>{task.scriptName}</span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5">{task.taskName}</td>
                        <td className="px-2 py-1.5">{task.executionTarget || "server"}</td>
                        <td className="px-2 py-1.5">{task.status}</td>
                        <td className="px-2 py-1.5">{task.progress}%</td>
                      </tr>
                      {expanded
                        ? childRuns.map((child) => (
                            <tr
                              key={child.id}
                              className="border-b border-[var(--os-line-soft)]/40 bg-[var(--os-hover)]/30 text-[10px] text-[var(--os-muted)]"
                            >
                              <td className="py-1 pl-6 pr-2">{child.childKey || child.id}</td>
                              <td className="px-2 py-1">Lần thử {child.attempt}</td>
                              <td className="px-2 py-1">{child.executionTarget || "server"}</td>
                              <td className="px-2 py-1">{child.status}</td>
                              <td className="px-2 py-1">{child.progress}%</td>
                            </tr>
                          ))
                        : null}
                    </>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex min-h-0 flex-col rounded border border-[var(--os-line-soft)] p-2">
          {!selectedTask ? (
            <p className="text-[var(--os-muted)]">Chọn một tác vụ để xem chi tiết.</p>
          ) : (
            <>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 border-b border-[var(--os-line-soft)] pb-1.5">
                <span className="font-semibold">
                  {selectedTask.scriptName} / {selectedTask.taskName}
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <ToolButton onClick={() => void runAction(() => transport.restartTask(selectedTask.id))}>
                    Chạy lại
                  </ToolButton>
                  <ToolButton onClick={() => void runAction(() => transport.cancelTask(selectedTask.id))}>
                    Hủy
                  </ToolButton>
                  {selectedTask.runId ? (
                    <ToolButton onClick={() => void runAction(() => transport.cancelRunTree(selectedTask.runId!))}>
                      Hủy cả cây
                    </ToolButton>
                  ) : null}
                  <ToolButton onClick={() => void runAction(() => transport.deleteTask(selectedTask.id))}>
                    Xóa
                  </ToolButton>
                </div>
              </div>

              <div className="mb-1.5 flex items-center gap-2 border-b border-[var(--os-line-soft)] text-[10px]">
                {(["overview", "logs", "history", "output"] as DetailTab[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setDetailTab(t)}
                    className={cn(
                      "border-b-2 border-transparent pb-1 font-medium",
                      detailTab === t
                        ? "border-[var(--os-accent)] text-[var(--os-accent)]"
                        : "text-[var(--os-muted)]",
                    )}
                  >
                    {t === "overview"
                      ? "Tổng quan"
                      : t === "logs"
                        ? "Nhật ký"
                        : t === "history"
                          ? "Lịch sử"
                          : "Kết quả"}
                  </button>
                ))}
              </div>

              <div className="os-scroll min-h-0 flex-1 overflow-auto font-mono text-[10px] leading-relaxed">
                {detailTab === "overview" ? (
                  <div className="space-y-1 font-sans text-[11px]">
                    <div>Trạng thái: {selectedTask.status}</div>
                    <div>Tiến độ: {selectedTask.progress}%</div>
                    {selectedTask.executionTarget ? <div>Môi trường: {selectedTask.executionTarget}</div> : null}
                    {selectedTask.recoveryPolicy ? <div>Chính sách phục hồi: {selectedTask.recoveryPolicy}</div> : null}
                    {selectedTask.checkpoint ? <div>Điểm lưu tạm: {selectedTask.checkpoint}</div> : null}
                    {selectedTask.waitReason ? <div>Nguyên nhân chờ: {selectedTask.waitReason}</div> : null}
                    {selectedTask.attempt ? <div>Lần thử: {selectedTask.attempt}</div> : null}
                    {selectedTask.message ? <div>Thông báo: {selectedTask.message}</div> : null}
                    {selectedTask.error ? <div className="text-[#be123c]">Lỗi: {selectedTask.error}</div> : null}
                    <div>Cập nhật: {selectedTask.updatedAt}</div>
                  </div>
                ) : detailTab === "logs" ? (
                  logs.length === 0 ? (
                    <p className="font-sans text-[var(--os-muted)]">Chưa có nhật ký.</p>
                  ) : (
                    logs.map((entry, idx) => (
                      <div key={idx}>
                        [{entry.level}] {entry.message}
                      </div>
                    ))
                  )
                ) : detailTab === "history" ? (
                  history.length === 0 ? (
                    <p className="font-sans text-[var(--os-muted)]">Chưa có lịch sử.</p>
                  ) : (
                    history.map((run) => (
                      <div key={run.id} className="border-b border-[var(--os-line-soft)]/50 py-1">
                        {run.createdAt} — {run.status} ({run.progress}%)
                      </div>
                    ))
                  )
                ) : (
                  <div className="space-y-1.5">
                    {outputText ? (
                      <>
                        <div className="flex gap-1">
                          <ToolButton onClick={() => void navigator.clipboard?.writeText(outputText)}>
                            Sao chép
                          </ToolButton>
                          <ToolButton onClick={handleDownloadOutput}>Tải xuống</ToolButton>
                        </div>
                        <pre className="whitespace-pre-wrap break-words">{outputText}</pre>
                      </>
                    ) : (
                      <p className="font-sans text-[var(--os-muted)]">Chưa có kết quả đầu ra.</p>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
