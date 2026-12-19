"use client";

import { memo, useCallback, useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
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
import { basename, displayPath, HOME } from "@/lib/path";
import { ToolButton } from "../ui";

interface StudioExplorerProps {
  workspaceRoot: string;
  activeFile: string | null;
  dirtyFiles: ReadonlySet<string>;
  canWrite: boolean;
  canDelete: boolean;
  onChangeWorkspace(): void;
  onSetWorkspace(dirPath: string): void;
  onOpenFile(path: string): void;
  onNewFile(parentDir: string): void;
  onNewFolder(parentDir: string): void;
  onRenameEntry(entry: FsEntry): void;
  onDuplicateFile(entry: FsEntry): void;
  onDeleteEntry(entry: FsEntry): void;
  onFormatFile(path: string): void;
  onOpenInTerminal(dirPath: string): void;
}

export const StudioExplorer = memo(function StudioExplorer({
  workspaceRoot,
  activeFile,
  dirtyFiles,
  canWrite,
  canDelete,
  onChangeWorkspace,
  onSetWorkspace,
  onOpenFile,
  onNewFile,
  onNewFolder,
  onRenameEntry,
  onDuplicateFile,
  onDeleteEntry,
  onFormatFile,
  onOpenInTerminal,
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
      /* ignore missing dir */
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
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
        if (!childrenByDir[dirPath]) void loadDir(dirPath);
      }
      return next;
    });
  };

  const collapseAll = () => {
    setExpandedDirs(new Set([workspaceRoot]));
  };

  const openEntryMenu = (event: ReactMouseEvent<HTMLElement>, entry: FsEntry) => {
    event.preventDefault();
    event.stopPropagation();
    const items: ContextMenuItem[] = [];
    if (entry.kind === "dir") {
      items.push(
        {
          id: "new-file",
          label: "Tệp mới",
          icon: FilePlus,
          disabled: !canWrite,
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
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      ariaLabel: "Tùy chọn Explorer",
      items: [
        {
          id: "new-file",
          label: "Tệp mới",
          icon: FilePlus,
          disabled: !canWrite,
          onSelect: () => onNewFile(workspaceRoot),
        },
        {
          id: "new-folder",
          label: "Thư mục mới",
          icon: FolderPlus,
          disabled: !canWrite,
          onSelect: () => onNewFolder(workspaceRoot),
        },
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
      return (
        <div key={entry.path}>
          <div
            data-tree-row
            role="treeitem"
            aria-selected={isActive}
            aria-expanded={isDir ? isExpanded : undefined}
            title={displayPath(entry.path)}
            style={{ paddingLeft: 6 + depth * 12 }}
            className={cn(
              "group flex h-6 cursor-pointer select-none items-center gap-1 rounded pr-1.5 text-[11px] transition-colors",
              isActive
                ? "bg-[var(--os-accent)]/14 font-medium text-[var(--os-accent)]"
                : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
            )}
            onClick={() => {
              if (isDir) toggleDir(entry.path);
              else onOpenFile(entry.path);
            }}
            onContextMenu={(event) => openEntryMenu(event, entry)}
          >
            {isDir ? (
              <>
                {isExpanded ? (
                  <ChevronDown className="size-3 shrink-0 text-[var(--os-muted)]" aria-hidden />
                ) : (
                  <ChevronRight className="size-3 shrink-0 text-[var(--os-muted)]" aria-hidden />
                )}
                {isExpanded ? (
                  <FolderOpen className="size-3.5 shrink-0 text-[var(--os-accent)]" aria-hidden />
                ) : (
                  <Folder className="size-3.5 shrink-0 text-[var(--os-muted)]" aria-hidden />
                )}
              </>
            ) : (
              <>
                <span className="w-3 shrink-0" aria-hidden />
                <FileCode2
                  className={cn(
                    "size-3.5 shrink-0",
                    entry.name === "manifest.json" ? "text-[#b45309]" : "text-[var(--os-muted)]",
                  )}
                  aria-hidden
                />
              </>
            )}

            <span className={cn("min-w-0 flex-1 truncate", isDirty && "italic")}>{entry.name}</span>

            {isDirty ? <span className="size-1.5 shrink-0 rounded-full bg-[#b45309]" title="Chưa lưu" /> : null}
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
          Explorer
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
