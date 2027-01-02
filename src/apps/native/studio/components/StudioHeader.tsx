"use client";

import { useEffect, useRef } from "react";
import { Clock, CloudUpload, Ellipsis, Files, BookOpen, Download, FolderOpen, Link, PackageCheck, PanelBottom, PanelLeft, PanelRight, Play, Plus, Save, Search, Settings2, ShieldCheck, Upload } from "lucide-react";
import { displayPath } from "@/lib/path";
import { ToolButton } from "../../ui";
import type { ActiveAppContext } from "../hooks/use-studio-compiler";
import type { StudioSidebarTab } from "../studio-state";

interface StudioHeaderProps {
  explorerOpen: boolean;
  sidebarTab: StudioSidebarTab;
  panelOpen: boolean;
  previewOpen?: boolean;
  workspaceRoot: string;
  canWrite: boolean;
  dirtyCount: number;
  errorCount: number;
  warningCount: number;
  checking: boolean;
  activeAppContext: ActiveAppContext | null;
  busy: boolean;
  building?: boolean;
  deploying?: boolean;
  deployVersion?: number | null;
  onToggleExplorer(): void;
  onToggleSearch(): void;
  onTogglePanel(): void;
  onTogglePreview?(): void;
  onOpenFolder(): void;
  onQuickOpen(): void;
  onOpenSettings(): void;
  onOpenDocs(): void;
  onNewApp(): void;
  onSaveAll(): void;
  onCheckErrors(): void;
  onBuild?(): void;
  onDeploySchedule?(): void;
  onRunSchedule?(): void;
  onExportLink?(): void;
  onRun(): void;
  onExportProject(): void;
  onImportProject(): void;
}

export function StudioHeader({
  explorerOpen,
  sidebarTab,
  panelOpen,
  previewOpen = false,
  workspaceRoot,
  canWrite,
  dirtyCount,
  errorCount,
  warningCount,
  checking,
  activeAppContext,
  busy,
  building = false,
  deploying = false,
  deployVersion = null,
  onToggleExplorer,
  onToggleSearch,
  onTogglePanel,
  onTogglePreview,
  onOpenFolder,
  onQuickOpen,
  onOpenSettings,
  onOpenDocs,
  onNewApp,
  onSaveAll,
  onCheckErrors,
  onBuild,
  onDeploySchedule,
  onRunSchedule,
  onExportLink,
  onRun,
  onExportProject,
  onImportProject,
}: StudioHeaderProps) {
  const more = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (more.current?.open && !more.current.contains(event.target as Node)) more.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  const tools = [
    { label: "Mở thư mục", icon: FolderOpen, action: onOpenFolder },
    { label: "Mở nhanh tệp", icon: Files, action: onQuickOpen },
    { label: "Tìm trong dự án", icon: Search, action: onToggleSearch },
    {
      label: checking ? "Đang kiểm tra lỗi..." : "Kiểm tra lỗi",
      icon: ShieldCheck,
      action: onCheckErrors,
      disabled: busy || checking,
    },
    ...(activeAppContext && onDeploySchedule
      ? [
          {
            label: deploying
              ? "Đang triển khai Schedule..."
              : deployVersion
                ? `Triển khai Schedule (v${deployVersion})`
                : "Triển khai Schedule lên máy chủ",
            icon: CloudUpload,
            action: onDeploySchedule,
            disabled: busy || deploying,
          },
        ]
      : []),
    ...(activeAppContext && onRunSchedule
      ? [
          {
            label: "Chạy tác vụ Schedule",
            icon: Clock,
            action: onRunSchedule,
            disabled: busy,
          },
        ]
      : []),
    ...(activeAppContext && onExportLink
      ? [{ label: "Lấy link API", icon: Link, action: onExportLink, disabled: busy }]
      : []),
    { label: "Tạo ứng dụng từ mẫu", icon: Plus, action: onNewApp, disabled: !canWrite },
    { label: "Nhập dự án", icon: Upload, action: onImportProject, disabled: !canWrite },
    { label: "Xuất dự án", icon: Download, action: onExportProject, disabled: !activeAppContext },
    { label: "Tài liệu AutoLang", icon: BookOpen, action: onOpenDocs },
    { label: "Cài đặt App Studio", icon: Settings2, action: onOpenSettings },
  ];

  return (
    <header className="@container relative z-20 shrink-0 border-b border-[var(--os-line)] bg-[var(--os-surface-strong)]">
      <div className="flex items-center gap-1 px-2 py-1.5 text-[var(--os-fg)]">
        <ToolButton title="Bật tắt cây thư mục (Ctrl+B)" active={explorerOpen} onClick={onToggleExplorer}>
          <PanelLeft className="size-4" aria-hidden />
        </ToolButton>
        <ToolButton title="Bật tắt bảng dưới (Ctrl+J)" active={panelOpen} onClick={onTogglePanel}>
          <PanelBottom className="size-4" aria-hidden />
        </ToolButton>
        {onTogglePreview ? (
          <ToolButton title="Bật tắt xem trước trực tiếp" active={previewOpen} onClick={onTogglePreview}>
            <PanelRight className="size-4" aria-hidden />
          </ToolButton>
        ) : null}
        <button type="button" title={displayPath(workspaceRoot)} onClick={onOpenFolder}
          className="hidden min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium hover:bg-[var(--os-line-soft)] @xl:flex">
          <FolderOpen className="size-4 shrink-0 text-[var(--os-accent)]" aria-hidden />
          <span className="max-w-36 truncate">{displayPath(workspaceRoot)}</span>
        </button>
        <button type="button" title="Mở nhanh tệp (Ctrl+P)" aria-label="Mở nhanh tệp" onClick={onQuickOpen}
          className="mx-auto flex min-h-8 min-w-0 max-w-72 flex-1 items-center justify-center gap-2 rounded-md border border-[var(--os-line-soft)] bg-[var(--os-field-bg)] px-1 text-xs text-slate-600 hover:border-[var(--os-accent)] @sm:mx-2">
          <Search className="size-3.5 shrink-0" aria-hidden />
          <span className="hidden truncate @sm:inline">Mở nhanh tệp</span>
          <kbd className="hidden text-[10px] @2xl:inline">Ctrl P</kbd>
        </button>
        <div className="ml-auto hidden items-center gap-1 @3xl:flex">
          <ToolButton title="Tìm trong dự án (Ctrl+Shift+F)" active={explorerOpen && sidebarTab === "search"} onClick={onToggleSearch}>
            <Search className="size-3.5" aria-hidden /> Tìm
          </ToolButton>
          <ToolButton onClick={onOpenDocs}><BookOpen className="size-3.5" aria-hidden /> Tài liệu</ToolButton>
        </div>
        {dirtyCount > 0 && (
          <ToolButton title="Lưu tất cả (Ctrl+Shift+S)" disabled={!canWrite} onClick={onSaveAll}>
            <Save className="size-3.5" aria-hidden /> {dirtyCount}
          </ToolButton>
        )}
        {activeAppContext && onBuild ? (
          <ToolButton
            tone={errorCount > 0 ? "danger" : "ghost"}
            title="Kiểm tra biên dịch, làm gọn mã nguồn, đồng bộ Schedule và xuất gói bản cuối"
            disabled={busy || building || checking}
            onClick={onBuild}
          >
            <PackageCheck className="size-3.5" aria-hidden />
            <span className="hidden @lg:inline">{building ? "Đang Build..." : "Build"}</span>
            {errorCount > 0 ? (
              <span className="rounded-full bg-[#e11d48] px-1 text-[9px] font-semibold leading-4 text-white">
                {errorCount}
              </span>
            ) : warningCount > 0 ? (
              <span className="rounded-full bg-[#d97706] px-1 text-[9px] font-semibold leading-4 text-white">
                {warningCount}
              </span>
            ) : null}
          </ToolButton>
        ) : null}
        {activeAppContext ? (
          <ToolButton tone="primary" title={`Chạy ${activeAppContext.appId}`} disabled={busy} onClick={onRun}>
            <Play className="size-3 fill-current" aria-hidden /> Chạy
          </ToolButton>
        ) : (
          <ToolButton tone="primary" title="Tạo ứng dụng từ mẫu" disabled={!canWrite} onClick={onNewApp}>
            <Plus className="size-4" aria-hidden /> Tạo app
          </ToolButton>
        )}
        <details ref={more} className="relative" onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }} onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary aria-label="Thêm thao tác" className="grid size-8 cursor-pointer list-none place-items-center rounded-md hover:bg-[var(--os-line-soft)] [&::-webkit-details-marker]:hidden">
            <Ellipsis className="size-4" aria-hidden />
          </summary>
          <div className="os-scroll absolute right-0 top-full mt-1 max-h-[min(65dvh,320px)] w-56 overflow-auto rounded-xl border border-[var(--os-line)] bg-white p-1.5 text-slate-800 shadow-lg">
            {tools.map(({ label, icon: Icon, action, disabled }) => (
              <button key={label} type="button" disabled={disabled} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-slate-100 disabled:opacity-40 max-md:py-3"
                onClick={() => { if (more.current) more.current.open = false; action(); }}>
                <Icon className="size-4 text-slate-500" aria-hidden /> {label}
              </button>
            ))}
          </div>
        </details>
      </div>
    </header>
  );
}
