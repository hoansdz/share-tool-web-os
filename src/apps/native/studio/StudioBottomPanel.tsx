"use client";

import { memo, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { displayPath } from "@/lib/path";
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
  useEffect(() => {
    if (open && tab === "terminal") setTerminalOpened(true);
  }, [open, tab]);
  const runningInstance = useShellStore((state) => {
    if (!activeAppId) return null;
    for (let i = state.order.length - 1; i >= 0; i -= 1) {
      const id = state.order[i];
      const inst = state.instances[id];
      if (inst?.appId === activeAppId) return inst;
    }
    return null;
  });

  const runtimeProblem: ProjectDiagnostic[] =
    runningInstance?.status === "error" && runningInstance.error
      ? [
          parseRuntimeErrorDiagnostic(runningInstance.error, {
            appId: activeAppId,
            appDir: activeAppDir,
            appEntry: activeAppEntry,
          }),
        ]
      : [];

  const allProblems: ProjectDiagnostic[] = [...diagnostics, ...runtimeProblem];

  return (
    <section
      aria-label="Bảng dưới App Studio"
      className={cn(
        "flex shrink-0 flex-col border-t border-[var(--os-line)] bg-[var(--os-card-bg)]",
        open ? "h-[clamp(11rem,36%,16rem)] max-md:h-[max(11rem,48%)]" : "h-10",
      )}
    >
      <div className="os-scroll flex h-10 shrink-0 items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-[var(--os-line-soft)] px-2">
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
          Schedule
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
          Inspector
        </button>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {lastCompileMetrics ? (
            <span
              className="px-2 text-[10px] text-[var(--os-muted)]"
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
                <div className="space-y-1">
                  {allProblems.map((issue) => (
                    <button
                      key={issue.id}
                      type="button"
                      onClick={() => {
                        if (onOpenDiagnostic) {
                          onOpenDiagnostic(issue);
                        } else if (issue.file.startsWith("/")) {
                          onOpenFile(issue.file);
                        }
                      }}
                      className={cn(
                        "flex w-full items-start gap-2 rounded border px-2.5 py-1.5 text-left text-[11px]",
                        issue.severity === "warn"
                          ? "border-[#f59e0b]/40 bg-[#fffbeb] hover:border-[#f59e0b]"
                          : "border-[#fb7185]/30 bg-[#fff1f2] hover:border-[#fb7185]",
                      )}
                    >
                      <span
                        className={cn(
                          "shrink-0 font-mono font-semibold",
                          issue.severity === "warn" ? "text-[#b45309]" : "text-[#be123c]",
                        )}
                      >
                        {displayPath(issue.file)}
                        {issue.line !== undefined ? `:${issue.line}` : ""}
                        {issue.column !== undefined ? `:${issue.column}` : ""}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 break-words",
                          issue.severity === "warn" ? "text-[#92400e]" : "text-[#881337]",
                        )}
                      >
                        {issue.message}
                      </span>
                      {issue.line !== undefined ? (
                        <span className="shrink-0 text-[10px] font-medium underline opacity-80">Đi tới dòng</span>
                      ) : null}
                    </button>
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
