"use client";

import { memo, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { displayPath, joinPath } from "@/lib/path";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useShellStore } from "@/store/shell-store";
import { TerminalApp, type AgentLaunchRequest } from "../terminal/terminal";
import type { SyncStatusSnapshot } from "../terminal/workspace-sync-types";
import { ToolButton } from "../ui";
import type { AutolangCompileMetrics } from "./autolang-check";
import { StudioWidgetInspector } from "./components/StudioWidgetInspector";
import { StudioResourcesPanel } from "./scheduler/StudioResourcesPanel";
import { StudioScheduleDashboard } from "./scheduler/StudioScheduleDashboard";
import { parseRuntimeErrorDiagnostic } from "./runtime-error-parser";
import type { ProjectDiagnostic } from "./templates";

export type BottomTab = "terminal" | "problems" | "schedule" | "resources" | "output" | "inspector";
type ProblemSeverityFilter = "all" | "error" | "warn";

function formatStackTraceText(
  message: string,
  stackTrace?: ReadonlyArray<{ functionName: string; file?: string; line?: number; native?: boolean }>,
): string {
  const lines = ["Runtime Exception", message];
  if (stackTrace && stackTrace.length > 0) {
    lines.push("", "Call Stack");
    for (const frame of stackTrace) {
      const loc = frame.native
        ? "Native"
        : frame.file
          ? `${frame.file}${frame.line !== undefined ? `:${frame.line}` : ""}`
          : "unknown";
      lines.push(`  ${frame.functionName.padEnd(28, " ")} ${loc}`);
    }
  }
  return lines.join("\n");
}

function formatCompileSummary(metrics: AutolangCompileMetrics): string {
  const parts = [`Kiểm tra: ${metrics.durationMs.toFixed(1)} ms`];
  if (typeof metrics.memoryBytes === "number" && metrics.memoryBytes > 0) {
    parts.push(`Bộ nhớ: ${(metrics.memoryBytes / (1024 * 1024)).toFixed(2)} MB`);
  }
  if (metrics.droppedCount > 0) {
    parts.push(`Bỏ qua: ${metrics.droppedCount}`);
  }
  return parts.join(" | ");
}

interface StudioBottomPanelProps {
  open: boolean;
  tab: BottomTab;
  terminalCwd: string;
  activeAppId: string | null;
  activeAppDir?: string | null;
  activeAppEntry?: string | null;
  hasActiveProject?: boolean;
  diagnostics: readonly ProjectDiagnostic[];
  buildNotes: readonly string[];
  lastCompileMetrics?: AutolangCompileMetrics | null;
  syncStatus?: SyncStatusSnapshot | null;
  agentLaunchRequest?: AgentLaunchRequest | null;
  onLaunchAgy?(): void;
  onRetrySync?(): void;
  onToggleOpen(): void;
  onChangeTab(tab: BottomTab): void;
  onChangeTerminalCwd(cwd: string): void;
  onOpenFile(path: string): void;
  onOpenDiagnostic?(issue: ProjectDiagnostic): void;
  onClearOutput(): void;
}

export const StudioBottomPanel = memo(function StudioBottomPanel({
  open,
  tab,
  terminalCwd,
  activeAppId,
  activeAppDir,
  activeAppEntry,
  hasActiveProject = true,
  diagnostics,
  buildNotes,
  lastCompileMetrics,
  syncStatus,
  agentLaunchRequest,
  onLaunchAgy,
  onRetrySync,
  onToggleOpen,
  onChangeTab,
  onChangeTerminalCwd,
  onOpenFile,
  onOpenDiagnostic,
  onClearOutput,
}: StudioBottomPanelProps) {
  const [terminalOpened, setTerminalOpened] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<ProblemSeverityFilter>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  useEffect(() => {
    if (open && tab === "terminal") setTerminalOpened(true);
  }, [open, tab]);
  const copyText = (key: string, text: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1200);
    });
  };
  const runningInstance = useShellStore((state) => {
    if (!activeAppId) return null;
    for (let i = state.order.length - 1; i >= 0; i -= 1) {
      const id = state.order[i];
      const inst = state.instances[id];
      if (inst?.appId === activeAppId) return inst;
    }
    return null;
  });

  const runtimeException = runningInstance?.status === "error" ? runningInstance.exception ?? null : null;
  const runtimeProblem: ProjectDiagnostic[] =
    runningInstance?.status === "error" && runningInstance.error
      ? [
          runtimeException && (runtimeException.file || runtimeException.line !== undefined)
            ? {
                id: "runtime-err",
                source: "autolang-runtime",
                ...(runtimeException.code ? { code: runtimeException.code } : {}),
                severity: "error",
                file: runtimeException.file
                  ? activeAppDir && !runtimeException.file.startsWith("/")
                    ? joinPath(activeAppDir, runtimeException.file)
                    : runtimeException.file
                  : activeAppDir && activeAppEntry
                    ? joinPath(activeAppDir, activeAppEntry)
                    : activeAppId ?? "runtime",
                ...(runtimeException.line !== undefined ? { line: runtimeException.line } : {}),
                message: runtimeException.message,
              }
            : parseRuntimeErrorDiagnostic(runningInstance.error, {
                appId: activeAppId,
                appDir: activeAppDir,
                appEntry: activeAppEntry,
              }),
        ]
      : [];

  const allProblems: ProjectDiagnostic[] = [...diagnostics, ...runtimeProblem];
  const filteredProblems =
    severityFilter === "all"
      ? allProblems
      : allProblems.filter((issue) => issue.severity === severityFilter);
  const errorCount = allProblems.filter((p) => p.severity === "error").length;
  const warnCount = allProblems.filter((p) => p.severity === "warn").length;

  return (
    <section
      aria-label="Bảng dưới App Studio"
      className={cn(
        "flex shrink-0 flex-col border-t border-[var(--os-line)] bg-[var(--os-card-bg)]",
        open ? "h-[clamp(11rem,36%,16rem)] max-md:h-[max(11rem,48%)]" : "h-10",
      )}
    >
      <div className="@container flex h-10 shrink-0 items-center gap-1 whitespace-nowrap border-b border-[var(--os-line-soft)] px-2">
        <div className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        <button
          type="button"
          onClick={() => {
            onChangeTab("terminal");
            if (!open) onToggleOpen();
          }}
          className={cn(
            "h-full shrink-0 border-b-2 border-transparent px-2 text-xs font-medium",
            open && tab === "terminal"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Terminal
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeTab("problems");
            if (!open) onToggleOpen();
          }}
          className={cn(
            "h-full shrink-0 border-b-2 border-transparent px-2 text-xs font-medium",
            open && tab === "problems"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Vấn đề ({allProblems.length})
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeTab("schedule");
            if (!open) onToggleOpen();
          }}
          className={cn(
            "h-full shrink-0 border-b-2 border-transparent px-2 text-xs font-medium",
            open && tab === "schedule"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Lịch chạy
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeTab("resources");
            if (!open) onToggleOpen();
          }}
          className={cn(
            "h-full shrink-0 border-b-2 border-transparent px-2 text-xs font-medium",
            open && tab === "resources"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Tài nguyên
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeTab("output");
            if (!open) onToggleOpen();
          }}
          className={cn(
            "h-full shrink-0 border-b-2 border-transparent px-2 text-xs font-medium",
            open && tab === "output"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Đầu ra ({(runningInstance?.logs.length ?? 0) + buildNotes.length})
        </button>
        <button
          type="button"
          onClick={() => {
            onChangeTab("inspector");
            if (!open) onToggleOpen();
          }}
          className={cn(
            "h-full shrink-0 border-b-2 border-transparent px-2 text-xs font-medium",
            open && tab === "inspector"
              ? "border-[var(--os-accent)] text-[var(--os-accent)]"
              : "text-[var(--os-muted)] hover:text-[var(--os-fg)]",
          )}
        >
          Kiểm tra giao diện
        </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {lastCompileMetrics ? (
            <span
              className="px-2 text-[10px] text-[var(--os-muted)] @max-xl:hidden"
              title={`Biên dịch: ${lastCompileMetrics.compileMs.toFixed(1)} ms, khởi tạo: ${lastCompileMetrics.setupMs.toFixed(1)} ms, luồng nền: ${lastCompileMetrics.inWorker ? "có" : "không"}`}
            >
              {formatCompileSummary(lastCompileMetrics)}
            </span>
          ) : null}
          {syncStatus && syncStatus.state !== "idle" ? (
            <button
              type="button"
              onClick={onRetrySync}
              title={syncStatus.error || "Nhấn để đồng bộ lại với Linux Terminal"}
              className={cn(
                "rounded px-1.5 py-0.5 text-[10px] font-medium",
                syncStatus.state === "synced" && "text-[#0f9d63]",
                syncStatus.state === "syncing" && "text-[var(--os-accent)]",
                syncStatus.state === "conflict" && "text-[#b45309]",
                (syncStatus.state === "offline" || syncStatus.state === "error") && "text-[var(--os-muted)]",
              )}
            >
              {syncStatus.state === "synced"
                ? "Đã đồng bộ"
                : syncStatus.state === "syncing"
                  ? syncStatus.pendingCount > 0
                    ? `Đang đồng bộ ${syncStatus.pendingCount} tệp`
                    : "Đang đồng bộ"
                  : syncStatus.state === "conflict"
                    ? `${syncStatus.conflicts.length} xung đột`
                    : "Ngoại tuyến"}
            </button>
          ) : null}
          {onLaunchAgy ? (
            <ToolButton title="Khởi chạy AI Coding Agent (AGY) trong Terminal" onClick={onLaunchAgy}>
              <span>AGY</span>
            </ToolButton>
          ) : null}
          {open && tab === "terminal" ? (
            <>
              <ToolButton title="Mở cửa sổ Terminal riêng" onClick={() => void openApp("terminal", { newWindow: true })}>
                <ExternalLink className="size-3" aria-hidden />
              </ToolButton>
            </>
          ) : null}
          {open && tab === "output" ? (
            <ToolButton title="Xóa Output" onClick={onClearOutput}>
              <Trash2 className="size-3" aria-hidden />
            </ToolButton>
          ) : null}
          {runningInstance ? (
            <ToolButton
              title="Chuyển tới cửa sổ đang chạy"
              onClick={() => useShellStore.getState().focusWindow(runningInstance.instanceId)}
            >
              <ExternalLink className="size-3" aria-hidden />
              <span>{runningInstance.status === "error" ? "Đang lỗi" : "Đang chạy"}</span>
            </ToolButton>
          ) : null}
          <ToolButton title={open ? "Thu gọn bảng dưới (Ctrl+J)" : "Mở bảng dưới (Ctrl+J)"} onClick={onToggleOpen}>
            {open ? <ChevronDown className="size-3" aria-hidden /> : <ChevronUp className="size-3" aria-hidden />}
          </ToolButton>
        </div>
      </div>

      <div className={open && tab === "terminal" ? "min-h-0 flex-1" : "hidden"}>
        {terminalOpened && <TerminalApp
          directory={terminalCwd}
          agentLaunchRequest={agentLaunchRequest}
          onDirectory={onChangeTerminalCwd}
          onOpenFile={onOpenFile}
        />}
      </div>
      {open && tab !== "terminal" ? (
          <div className="os-scroll min-h-0 flex-1 overflow-auto p-2">
            {tab === "inspector" ? (
              <StudioWidgetInspector schema={runningInstance?.schema ?? null} appName={activeAppId} />
            ) : tab === "schedule" ? (
              <StudioScheduleDashboard projectId={activeAppId} />
            ) : tab === "resources" ? (
              activeAppId ? (
                <StudioResourcesPanel projectId={activeAppId} />
              ) : (
                <p className="px-1 py-2 text-[11px] text-[var(--os-muted)]">
                  Mở một dự án để xem Cloud Storage, Cloud Variables và Cache.
                </p>
              )
            ) : tab === "problems" ? (
              allProblems.length === 0 ? (
                hasActiveProject ? (
                  <p className="px-1 py-2 text-[11px] text-[#0f9d63]">Không phát hiện lỗi nào.</p>
                ) : (
                  <p className="px-1 py-2 text-[11px] text-[#92400e]">
                    Không đang ở trong dự án nào. Hãy mở thư mục có chứa manifest.json hoặc tạo ứng dụng mới để kiểm tra toàn bộ dự án.
                  </p>
                )
              ) : (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 px-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setSeverityFilter("all")}
                      className={cn(
                        "rounded border px-1.5 py-0.5",
                        severityFilter === "all"
                          ? "border-[var(--os-accent)] bg-[var(--os-accent)]/10 font-semibold text-[var(--os-accent)]"
                          : "border-[var(--os-line-soft)] text-[var(--os-muted)]",
                      )}
                    >
                      Tất cả ({allProblems.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSeverityFilter("error")}
                      className={cn(
                        "rounded border px-1.5 py-0.5",
                        severityFilter === "error"
                          ? "border-[#be123c] bg-[#fff1f2] font-semibold text-[#be123c]"
                          : "border-[var(--os-line-soft)] text-[var(--os-muted)]",
                      )}
                    >
                      Lỗi ({errorCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSeverityFilter("warn")}
                      className={cn(
                        "rounded border px-1.5 py-0.5",
                        severityFilter === "warn"
                          ? "border-[#b45309] bg-[#fffbeb] font-semibold text-[#b45309]"
                          : "border-[var(--os-line-soft)] text-[var(--os-muted)]",
                      )}
                    >
                      Cảnh báo ({warnCount})
                    </button>
                  </div>
                  {runtimeException && runtimeException.stackTrace && runtimeException.stackTrace.length > 0 ? (
                    <div className="rounded border border-[#fb7185]/40 bg-[#fff1f2]/70 p-2 text-[11px] text-[#881337]">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="font-semibold">Runtime Exception</span>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              "stacktrace",
                              formatStackTraceText(runtimeException.message, runtimeException.stackTrace),
                            )
                          }
                          className="rounded border border-[#fb7185]/40 px-1.5 py-0.5 text-[10px] font-medium hover:bg-[#ffe4e6]"
                        >
                          {copiedKey === "stacktrace" ? "Đã sao chép" : "Sao chép stack trace"}
                        </button>
                      </div>
                      <div className="mb-1.5 font-mono text-[11px] break-words">{runtimeException.message}</div>
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">Call Stack</div>
                      <div className="space-y-0.5 font-mono text-[10px]">
                        {runtimeException.stackTrace.map((frame, frameIdx) => {
                          const canJump = Boolean(!frame.native && frame.file && frame.line !== undefined);
                          const frameFile = frame.file
                            ? activeAppDir && !frame.file.startsWith("/")
                              ? joinPath(activeAppDir, frame.file)
                              : frame.file
                            : "";
                          return (
                            <button
                              key={`${frame.functionName}-${frameIdx}`}
                              type="button"
                              disabled={!canJump}
                              onClick={() => {
                                if (!canJump) return;
                                if (onOpenDiagnostic) {
                                  onOpenDiagnostic({
                                    id: `stack-${frameIdx}`,
                                    severity: "error",
                                    file: frameFile,
                                    line: frame.line,
                                    message: runtimeException.message,
                                  });
                                } else if (frameFile.startsWith("/")) {
                                  onOpenFile(frameFile);
                                }
                              }}
                              className={cn(
                                "flex w-full items-center justify-between gap-3 rounded px-1.5 py-0.5 text-left",
                                canJump ? "hover:bg-[#ffe4e6] cursor-pointer" : "opacity-75 cursor-default",
                              )}
                            >
                              <span className="truncate">{frame.functionName}</span>
                              <span className="shrink-0 opacity-80">
                                {frame.native
                                  ? "Native"
                                  : frame.file
                                    ? `${frame.file}${frame.line !== undefined ? `:${frame.line}` : ""}`
                                    : "unknown"}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                  {filteredProblems.map((issue) => (
                    <div
                      key={issue.id}
                      className={cn(
                        "flex w-full items-start gap-2 rounded border px-2.5 py-1.5 text-left text-[11px]",
                        issue.severity === "warn"
                          ? "border-[#f59e0b]/40 bg-[#fffbeb] hover:border-[#f59e0b]"
                          : issue.severity === "info"
                            ? "border-[var(--os-line)] bg-[var(--os-field-bg)]"
                            : "border-[#fb7185]/30 bg-[#fff1f2] hover:border-[#fb7185]",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenDiagnostic) {
                            onOpenDiagnostic(issue);
                          } else if (issue.file.startsWith("/")) {
                            onOpenFile(issue.file);
                          }
                        }}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        <span
                          className={cn(
                            "shrink-0 font-mono font-semibold",
                            issue.severity === "warn"
                              ? "text-[#b45309]"
                              : issue.severity === "info"
                                ? "text-[var(--os-muted)]"
                                : "text-[#be123c]",
                          )}
                        >
                          {displayPath(issue.file)}
                          {issue.line !== undefined ? `:${issue.line}` : ""}
                          {issue.column !== undefined ? `:${issue.column}` : ""}
                        </span>
                        {issue.code ? (
                          <span className="shrink-0 rounded bg-black/5 px-1 font-mono text-[10px] opacity-80">
                            {issue.code}
                          </span>
                        ) : null}
                        <span
                          className={cn(
                            "min-w-0 flex-1 break-words",
                            issue.severity === "warn"
                              ? "text-[#92400e]"
                              : issue.severity === "info"
                                ? "text-[var(--os-fg)]"
                                : "text-[#881337]",
                          )}
                        >
                          {issue.message}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(issue.id, `${issue.code ? `[${issue.code}] ` : ""}${issue.message}`)}
                        className="shrink-0 rounded px-1 py-0.5 text-[10px] opacity-75 hover:bg-black/5 hover:opacity-100"
                      >
                        {copiedKey === issue.id ? "Đã chép" : "Chép"}
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className="space-y-1 font-mono text-[11px] leading-relaxed">
                {buildNotes.map((line, index) => (
                  <div key={`build-${index}`} className="text-[var(--os-accent)]">
                    {line}
                  </div>
                ))}
                {runningInstance?.logs.map((line, index) => (
                  <div key={`log-${index}`} className="text-[var(--os-fg)]">
                    {line}
                  </div>
                ))}
                {buildNotes.length === 0 && (!runningInstance || runningInstance.logs.length === 0) ? (
                  <p className="text-[var(--os-muted)]">Chưa có nhật ký đầu ra.</p>
                ) : null}
              </div>
            )}
          </div>
      ) : null}
    </section>
  );
});
