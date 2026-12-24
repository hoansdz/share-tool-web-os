"use client";

import { memo, useCallback, useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Minimize2,
  Pencil,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
} from "lucide-react";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { cn } from "@/lib/cn";
import { osFs, type FsEntry } from "@/lib/os-fs";
import { basename, dirname, displayPath, HOME } from "@/lib/path";
import { ToolButton } from "../ui";
import type { ActiveAppContext } from "./hooks/use-studio-compiler";
import type { ProjectDiagnostic } from "./templates";

interface StudioExplorerProps {
  workspaceRoot: string;
  activeFile: string | null;
  dirtyFiles: ReadonlySet<string>;
  diagnostics?: readonly ProjectDiagnostic[];
  activeAppContext?: ActiveAppContext | null;
  canWrite: boolean;
  canDelete: boolean;
  onChangeWorkspace(): void;
  onSetWorkspace(dirPath: string): void;
  onOpenFile(path: string): void;
  onNewFile(parentDir: string, defaultName?: string): void;
  onNewFolder(parentDir: string): void;
  onNewSchedule(targetDir: string): void;
  onRenameEntry(entry: FsEntry): void;
  onDuplicateFile(entry: FsEntry): void;
  onDeleteEntry(entry: FsEntry): void;
  onFormatFile(path: string): void;
  onOpenInTerminal(dirPath: string): void;
  onOpenWithAgy?(path: string): void;
}

function detectFolderKind(dirPath: string): "schedule" | "shared" | "components" | "other" {
  const name = basename(dirPath).toLowerCase();
  if (name === "schedule") return "schedule";
  if (name === "shared") return "shared";
  if (name === "components") return "components";
  return "other";
}

export const StudioExplorer = memo(function StudioExplorer({
  workspaceRoot,
  activeFile,
  dirtyFiles,
  diagnostics = [],
  activeAppContext = null,
  canWrite,
  canDelete,
  onChangeWorkspace,
  onSetWorkspace,
  onOpenFile,
  onNewFile,
  onNewFolder,
  onNewSchedule,
  onRenameEntry,
  onDuplicateFile,
  onDeleteEntry,
  onFormatFile,
  onOpenInTerminal,
  onOpenWithAgy,
}: StudioExplorerProps) {
  const { openContextMenu } = useContextMenu();
  const [childrenByDir, setChildrenByDir] = useState<Record<string, FsEntry[]>>({});
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set([workspaceRoot]));

  const loadDir = useCallback(async (dirPath: string) => {
    try {
      const entries = await osFs.list(dirPath);
      entries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name, "vi");
      });
      setChildrenByDir((prev) => ({ ...prev, [dirPath]: entries }));
    } catch {
      // Gone: drop the old listing so it cannot reappear if the folder is created again.
      setChildrenByDir((prev) => {
        if (!(dirPath in prev)) return prev;
        const next = { ...prev };
        delete next[dirPath];
        return next;
      });
    }
  }, []);

  const refreshAllExpanded = useCallback(() => {
    void loadDir(workspaceRoot);
    for (const dir of expandedDirs) {
      if (dir !== workspaceRoot) void loadDir(dir);
    }
  }, [expandedDirs, loadDir, workspaceRoot]);

  useEffect(() => {
    setExpandedDirs(new Set([workspaceRoot]));
    setChildrenByDir({});
    void loadDir(workspaceRoot);
  }, [loadDir, workspaceRoot]);

  useEffect(() => {
    const unsub = osFs.subscribe(() => refreshAllExpanded());
    return unsub;
  }, [refreshAllExpanded]);

  const toggleDir = (dirPath: string) => {
    // Collapsed folders are not refreshed, so their cached listing may be out of date.
    if (!expandedDirs.has(dirPath)) void loadDir(dirPath);
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
      }
      return next;
    });
  };

  const collapseAll = () => {
    setExpandedDirs(new Set([workspaceRoot]));
  };

  const isDirInProject = useCallback(
    (dirPath: string): boolean => {
      if (
        activeAppContext &&
        (dirPath === activeAppContext.appDir || dirPath.startsWith(`${activeAppContext.appDir}/`))
      ) {
        return true;
      }
      let cur = dirPath;
      while (cur.startsWith(HOME)) {
        const entries = childrenByDir[cur];
        if (entries?.some((item) => item.kind === "file" && item.name === "manifest.json")) {
          return true;
        }
        if (cur === HOME) break;
        const parent = dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
      return false;
    },
    [activeAppContext, childrenByDir],
  );

  const onRowKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, entry: FsEntry) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const isDir = entry.kind === "dir";
    const isExpanded = isDir && expandedDirs.has(entry.path);
    if (event.key === "Enter" || event.key === " ") {
      if (isDir) toggleDir(entry.path);
      else onOpenFile(entry.path);
    } else if (event.key === "ArrowRight" && isDir && !isExpanded) {
      toggleDir(entry.path);
    } else if (event.key === "ArrowLeft" && isExpanded) {
      toggleDir(entry.path);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const rows = [...(event.currentTarget.closest("[role=tree]")?.querySelectorAll<HTMLElement>("[data-tree-row]") ?? [])];
      rows[rows.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    } else {
      return;
    }
    event.preventDefault();
  };

  const openEntryMenu = (event: ReactMouseEvent<HTMLElement>, entry: FsEntry) => {
    event.preventDefault();
    event.stopPropagation();
    const items: ContextMenuItem[] = [];
    if (entry.kind === "dir") {
      const folderKind = detectFolderKind(entry.path);
      const inProject = isDirInProject(entry.path);
      if (inProject && folderKind === "schedule") {
        items.push({
          id: "new-schedule",
          label: "Tạo Schedule mới (2 tệp mẫu)",
          icon: FilePlus,
          disabled: !canWrite,
          onSelect: () => {
            setExpandedDirs((prev) => new Set([...prev, entry.path]));
            void loadDir(entry.path);
            onNewSchedule(entry.path);
          },
        });
      } else if (inProject && folderKind === "shared") {
        items.push({
          id: "new-shared-module",
          label: "Tạo module dùng chung (.atl)",
          icon: FilePlus,
          disabled: !canWrite,
          onSelect: () => {
            setExpandedDirs((prev) => new Set([...prev, entry.path]));
            void loadDir(entry.path);
            onNewFile(entry.path, "utils.atl");
          },
        });
      } else if (inProject && folderKind === "components") {
        items.push({
          id: "new-component",
          label: "Tạo component (.atl)",
          icon: FilePlus,
          disabled: !canWrite,
          onSelect: () => {
            setExpandedDirs((prev) => new Set([...prev, entry.path]));
            void loadDir(entry.path);
            onNewFile(entry.path, "Component.atl");
          },
        });
      }

      items.push(
        {
          id: "new-file",
          label: "Tệp mới",
          icon: FilePlus,
          disabled: !canWrite,
          separatorBefore: inProject && folderKind !== "other",
          onSelect: () => {
            setExpandedDirs((prev) => new Set([...prev, entry.path]));
            void loadDir(entry.path);
            onNewFile(entry.path);
          },
        },
        {
          id: "new-folder",
          label: "Thư mục mới",
          icon: FolderPlus,
          disabled: !canWrite,
          onSelect: () => {
            setExpandedDirs((prev) => new Set([...prev, entry.path]));
            void loadDir(entry.path);
            onNewFolder(entry.path);
          },
        },
        ...(inProject && folderKind !== "schedule"
          ? [
              {
                id: "new-schedule-in-dir",
                label: "Tạo Schedule mới (tạo thư mục schedule)",
                icon: FilePlus,
                disabled: !canWrite,
                onSelect: () => {
                  setExpandedDirs((prev) => new Set([...prev, entry.path]));
                  void loadDir(entry.path);
                  onNewSchedule(entry.path);
                },
              },
            ]
          : []),
        {
          id: "open-ws",
          label: "Đặt làm thư mục làm việc",
          icon: FolderTree,
          separatorBefore: true,
          onSelect: () => onSetWorkspace(entry.path),
        },
        {
          id: "open-term",
          label: "Mở trong Terminal",
          icon: Terminal,
          onSelect: () => onOpenInTerminal(entry.path),
        },
        ...(onOpenWithAgy
          ? [
              {
                id: "open-agy",
                label: "Mở với AGY",
                icon: Sparkles,
                onSelect: () => onOpenWithAgy(entry.path),
              },
            ]
          : []),
        {
          id: "copy-rel-path",
          label: "Sao chép đường dẫn tương đối",
          icon: Copy,
          onSelect: () => {
            const rel = entry.path.startsWith(`${workspaceRoot}/`)
              ? entry.path.slice(workspaceRoot.length + 1)
              : entry.name;
            void navigator.clipboard?.writeText(rel);
          },
        },
      );
    } else {
      items.push(
        {
          id: "open-file",
          label: "Mở tệp",
          icon: FileCode2,
          onSelect: () => onOpenFile(entry.path),
        },
        {
          id: "format-file",
          label: "Định dạng tệp",
          icon: Sparkles,
          disabled: !canWrite,
          onSelect: () => onFormatFile(entry.path),
        },
        ...(onOpenWithAgy
          ? [
              {
                id: "open-agy-file",
                label: "Mở với AGY",
                icon: Sparkles,
                onSelect: () => onOpenWithAgy(entry.path),
              },
            ]
          : []),
        {
          id: "copy-rel-path-file",
          label: "Sao chép đường dẫn tương đối",
          icon: Copy,
          onSelect: () => {
            const rel = entry.path.startsWith(`${workspaceRoot}/`)
              ? entry.path.slice(workspaceRoot.length + 1)
              : entry.name;
            void navigator.clipboard?.writeText(rel);
          },
        },
        {
          id: "duplicate-file",
          label: "Nhân bản",
          icon: Copy,
          disabled: !canWrite,
          separatorBefore: true,
          onSelect: () => onDuplicateFile(entry),
        },
      );
    }

    if (entry.path !== HOME) {
      items.push(
        {
          id: "rename",
          label: "Đổi tên",
          icon: Pencil,
          disabled: !canWrite,
          separatorBefore: true,
          onSelect: () => onRenameEntry(entry),
        },
        {
          id: "delete",
          label: "Xóa",
          icon: Trash2,
          danger: true,
          disabled: !canDelete,
          onSelect: () => onDeleteEntry(entry),
        },
      );
    }

    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      owner: event.currentTarget,
      ariaLabel: `Tùy chọn ${entry.name}`,
      items,
    });
  };

  const openRootMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    if (target?.closest("[data-tree-row]")) return;
    event.preventDefault();
    event.stopPropagation();
    const rootKind = detectFolderKind(workspaceRoot);
    const rootInProject = isDirInProject(workspaceRoot);
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      ariaLabel: "Tùy chọn Explorer",
      items: [
        ...(rootInProject && rootKind === "schedule"
          ? [
              {
                id: "new-schedule",
                label: "Tạo Schedule mới (2 tệp mẫu)",
                icon: FilePlus,
                disabled: !canWrite,
                onSelect: () => onNewSchedule(workspaceRoot),
              },
            ]
          : []),
        {
          id: "new-file",
          label: "Tệp mới",
          icon: FilePlus,
          disabled: !canWrite,
          separatorBefore: rootInProject && rootKind === "schedule",
          onSelect: () => onNewFile(workspaceRoot),
        },
        {
          id: "new-folder",
          label: "Thư mục mới",
          icon: FolderPlus,
          disabled: !canWrite,
          onSelect: () => onNewFolder(workspaceRoot),
        },
        ...(rootInProject && rootKind !== "schedule"
          ? [
              {
                id: "new-schedule-root",
                label: "Tạo Schedule mới (2 tệp mẫu)",
                icon: FilePlus,
                disabled: !canWrite,
                onSelect: () => onNewSchedule(workspaceRoot),
              },
            ]
          : []),
        {
          id: "open-term",
          label: "Mở Terminal tại thư mục này",
          icon: Terminal,
          separatorBefore: true,
          onSelect: () => onOpenInTerminal(workspaceRoot),
        },
        {
          id: "refresh",
          label: "Tải lại cây thư mục",
          icon: RefreshCw,
          onSelect: refreshAllExpanded,
        },
      ],
    });
  };

  const { errorCountByFile, warnCountByFile, errorCountByDir, warnCountByDir } = useMemo(() => {
    const fileErrors = new Map<string, number>();
    const fileWarns = new Map<string, number>();
    const dirErrors = new Map<string, number>();
    const dirWarns = new Map<string, number>();

    for (const issue of diagnostics) {
      const filePath = issue.file;
      if (!filePath.startsWith("/")) continue;
      if (issue.severity === "error") {
        fileErrors.set(filePath, (fileErrors.get(filePath) ?? 0) + 1);
      } else {
        fileWarns.set(filePath, (fileWarns.get(filePath) ?? 0) + 1);
      }
      let dir = dirname(filePath);
      while (dir.startsWith(HOME)) {
        if (issue.severity === "error") {
          dirErrors.set(dir, (dirErrors.get(dir) ?? 0) + 1);
        } else {
          dirWarns.set(dir, (dirWarns.get(dir) ?? 0) + 1);
        }
        if (dir === HOME) break;
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }

    return {
      errorCountByFile: fileErrors,
      warnCountByFile: fileWarns,
      errorCountByDir: dirErrors,
      warnCountByDir: dirWarns,
    };
  }, [diagnostics]);

  const renderEntries = (dirPath: string, depth: number) => {
    const list = childrenByDir[dirPath];
    if (!list) return null;
    if (list.length === 0 && depth > 0) {
      return (
        <div
          className="py-0.5 text-[10px] italic text-[var(--os-muted)]"
          style={{ paddingLeft: 18 + depth * 12 }}
        >
          (trống)
        </div>
      );
    }
    return list.map((entry) => {
      const isDir = entry.kind === "dir";
      const isExpanded = isDir && expandedDirs.has(entry.path);
      const isActive = !isDir && activeFile === entry.path;
      const isDirty = !isDir && dirtyFiles.has(entry.path);
      const entryErrors = isDir ? (errorCountByDir.get(entry.path) ?? 0) : (errorCountByFile.get(entry.path) ?? 0);
      const entryWarns = isDir ? (warnCountByDir.get(entry.path) ?? 0) : (warnCountByFile.get(entry.path) ?? 0);
      const hasError = entryErrors > 0;
      const hasWarn = !hasError && entryWarns > 0;
      const titleText = hasError
        ? `${displayPath(entry.path)} (${entryErrors} lỗi)`
        : hasWarn
          ? `${displayPath(entry.path)} (${entryWarns} cảnh báo)`
          : displayPath(entry.path);
      return (
        <div key={entry.path}>
          <div
            data-tree-row
            role="treeitem"
            tabIndex={0}
            aria-selected={isActive}
            aria-expanded={isDir ? isExpanded : undefined}
            title={titleText}
            style={{ paddingLeft: 6 + depth * 12 }}
            className={cn(
              "group flex h-6 cursor-pointer select-none items-center gap-1 rounded pr-1.5 text-[11px] transition-colors",
              isActive
                ? hasError
                  ? "bg-[#fff1f2] font-medium text-[#be123c]"
                  : "bg-[var(--os-accent)]/14 font-medium text-[var(--os-accent)]"
                : hasError
                  ? "text-[#be123c] hover:bg-[#fff1f2]"
                  : hasWarn
                    ? "text-[#b45309] hover:bg-[#fffbeb]"
                    : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
            )}
            onClick={() => {
              if (isDir) toggleDir(entry.path);
              else onOpenFile(entry.path);
            }}
            onKeyDown={(event) => onRowKeyDown(event, entry)}
            onContextMenu={(event) => openEntryMenu(event, entry)}
          >
            {isDir ? (
              <>
                {isExpanded ? (
                  <ChevronDown
                    className={cn("size-3 shrink-0", hasError ? "text-[#be123c]" : "text-[var(--os-muted)]")}
                    aria-hidden
                  />
                ) : (
                  <ChevronRight
                    className={cn("size-3 shrink-0", hasError ? "text-[#be123c]" : "text-[var(--os-muted)]")}
                    aria-hidden
                  />
                )}
                {isExpanded ? (
                  <FolderOpen
                    className={cn(
                      "size-3.5 shrink-0",
                      hasError ? "text-[#be123c]" : hasWarn ? "text-[#b45309]" : "text-[var(--os-accent)]",
                    )}
                    aria-hidden
                  />
                ) : (
                  <Folder
                    className={cn(
                      "size-3.5 shrink-0",
                      hasError ? "text-[#be123c]" : hasWarn ? "text-[#b45309]" : "text-[var(--os-muted)]",
                    )}
                    aria-hidden
                  />
                )}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" aria-hidden />
                <FileCode2
                  className={cn(
                    "size-3.5 shrink-0",
                    hasError
                      ? "text-[#be123c]"
                      : hasWarn || entry.name === "manifest.json"
                        ? "text-[#b45309]"
                        : "text-[var(--os-muted)]",
                  )}
                  aria-hidden
                />
              </>
            )}

            <span className={cn("min-w-0 flex-1 truncate", isDirty && "italic")}>{entry.name}</span>

            {hasError ? (
              <span
                title={`${entryErrors} lỗi`}
                className="shrink-0 rounded-full bg-[#e11d48] px-1 text-[9px] font-semibold leading-4 text-white"
              >
                {entryErrors}
              </span>
            ) : hasWarn ? (
              <span
                title={`${entryWarns} cảnh báo`}
                className="shrink-0 rounded-full bg-[#d97706] px-1 text-[9px] font-semibold leading-4 text-white"
              >
                {entryWarns}
              </span>
            ) : isDirty ? (
              <span className="size-1.5 shrink-0 rounded-full bg-[#b45309]" title="Chưa lưu" />
            ) : null}
          </div>

          {isDir && isExpanded ? renderEntries(entry.path, depth + 1) : null}
        </div>
      );
    });
  };

  const rootTitle = workspaceRoot === HOME ? "HOME (~)" : basename(workspaceRoot);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-[var(--os-line-soft)] px-2.5 py-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--os-muted)]">
          Tệp dự án
        </span>
        <div className="flex items-center gap-0.5">
          <ToolButton title="Mở thư mục khác..." onClick={onChangeWorkspace}>
            <FolderTree className="size-3" aria-hidden />
          </ToolButton>
          <ToolButton title="Tệp mới" disabled={!canWrite} onClick={() => onNewFile(workspaceRoot)}>
            <FilePlus className="size-3" aria-hidden />
          </ToolButton>
          <ToolButton title="Thư mục mới" disabled={!canWrite} onClick={() => onNewFolder(workspaceRoot)}>
            <FolderPlus className="size-3" aria-hidden />
          </ToolButton>
          <ToolButton title="Tải lại" onClick={refreshAllExpanded}>
            <RefreshCw className="size-3" aria-hidden />
          </ToolButton>
          <ToolButton title="Thu gọn tất cả" onClick={collapseAll}>
            <Minimize2 className="size-3" aria-hidden />
          </ToolButton>
        </div>
      </div>

      <div className="flex items-center justify-between border-b border-[var(--os-line-soft)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--os-fg)]">
        <span className="truncate" title={displayPath(workspaceRoot)}>
          {rootTitle}
        </span>
        {workspaceRoot !== HOME ? (
          <button
            type="button"
            onClick={() => onSetWorkspace(HOME)}
            className="shrink-0 font-normal normal-case text-[var(--os-muted)] hover:text-[var(--os-fg)]"
          >
            Về ~
          </button>
        ) : null}
      </div>

      <div
        className={cn(
          "border-b border-[var(--os-line-soft)] px-2.5 py-1 text-[10px]",
          activeAppContext ? "text-[var(--os-muted)]" : "bg-[#fffbeb] text-[#92400e]",
        )}
        title={
          activeAppContext
            ? `Đang ở trong dự án ${displayPath(activeAppContext.appDir)}`
            : "Không tìm thấy tệp cấu hình manifest.json trong thư mục làm việc hiện tại."
        }
      >
        {activeAppContext ? (
          <span className="block truncate">Dự án: {activeAppContext.appId}</span>
        ) : (
          <span className="block truncate">Ngoài dự án</span>
        )}
      </div>

      <div
        role="tree"
        aria-label="Cây tệp làm việc"
        onContextMenu={openRootMenu}
        className="os-scroll min-h-0 flex-1 space-y-0.5 overflow-auto p-1.5"
      >
        {renderEntries(workspaceRoot, 0)}
      </div>
    </div>
  );
});
