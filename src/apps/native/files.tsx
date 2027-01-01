"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent } from "react";
import {
  ArrowUp,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Cloud,
  FileCode2,
  FileImage,
  FilePlus,
  FolderOpen,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { CloudSyncStatusBadge } from "@/components/cloud-sync-status";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { openApp, openFileWithApp, openFileWithDefault } from "@/runtime/shell/app-host-manager";
import { isTextFile, listCompatibleApps, type OpenWithCandidate } from "@/runtime/shell/file-associations";
import { osFs, PERSONAL_STORAGE_BYTES, type FsEntry, type FsStats } from "@/lib/os-fs";
import { getCloudStorageStatus, subscribeCloudStorageStatus, type CloudStorageStatus } from "@/lib/supabase-storage";
import { useLazyList } from "@/lib/use-lazy-list";
import { formatBytes } from "@/lib/format";
import { foldSearchText } from "@/lib/search-text";
import { HOME, basename, dirname, displayPath, extension, joinPath, normalizeFsPath, uniqueCopyPath } from "@/lib/path";
import { useAuthStore } from "@/store/auth-store";
import { useClipboardStore } from "@/store/clipboard-store";
import { useShellStore } from "@/store/shell-store";
import { cn } from "@/lib/cn";
import { decodeTextFile } from "@/lib/decode-text";
import styles from "./workspace-tools.module.css";
import type { NativeAppProps } from "./index";
import { Dialog, EmptyState, Sidebar, SidebarItem, Spinner, TextField, ToolButton, Toolbar } from "./ui";

const PLACES = [
  { path: HOME, label: "Thư mục nhà", icon: Home },
  { path: "/home/Documents", label: "Tài liệu", icon: FileText },
  { path: "/home/Projects", label: "Dự án", icon: Folder },
  { path: "/home/Downloads", label: "Tải xuống", icon: Download },
  { path: "/home/Desktop", label: "Màn hình chính", icon: HardDrive },
];

const QUICK_ACCESS_KEY_PREFIX = "webos:quick-access:";
const DEFAULT_PLACE_PATHS = new Set(PLACES.map((place) => place.path));
const PLACE_LABELS = new Map(PLACES.map((place) => [place.path, place.label]));

const SHOW_HIDDEN_KEY = "webos.files.show-hidden";

function readShowHidden(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(SHOW_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function loadQuickAccess(userId: string): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${QUICK_ACCESS_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.startsWith(HOME));
  } catch {
    return [];
  }
}

function saveQuickAccess(userId: string, paths: string[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(`${QUICK_ACCESS_KEY_PREFIX}${userId}`, JSON.stringify(paths));
  } catch {
    /* private browsing */
  }
}

type SortKey = "name" | "size" | "modified";
type DialogState = { kind: "file" | "folder" | "rename"; value: string } | null;

function validateName(name: string): string | null {
  if (!name) return "Tên không được để trống";
  if (name === "." || name === "..") return "Tên không hợp lệ";
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return "Tên chứa ký tự không hợp lệ";
  return null;
}

function formatWhen(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function downloadText(path: string, text: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = basename(path);
  anchor.click();
  URL.revokeObjectURL(url);
}

function openInEditor(path: string): void {
  void openFileWithApp(path, "editor");
}

export function FilesApp({ instanceId, launchPath }: NativeAppProps) {
  const { openContextMenu } = useContextMenu();
  const [cwd, setCwd] = useState(HOME);
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [stats, setStats] = useState<FsStats | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("name");
  const [ascending, setAscending] = useState(true);
  const [showHidden, setShowHidden] = useState(readShowHidden);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<FsEntry | null>(null);
  const [openWithEntry, setOpenWithEntry] = useState<FsEntry | null>(null);
  const [openWithNewWindow, setOpenWithNewWindow] = useState(true);
  const [pathDraft, setPathDraft] = useState(displayPath(HOME));
  const [editingPath, setEditingPath] = useState(false);
  const pathInputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [dragOver, setDragOver] = useState(false);
  const auth = useAuthStore();
  const [quickAccess, setQuickAccess] = useState<string[]>(() => loadQuickAccess(auth.user.id));
  const clipboardFiles = useClipboardStore((state) => state.files);
  const registeredApps = useShellStore((state) => state.apps);
  const [cloudStatus, setCloudStatus] = useState<CloudStorageStatus>(() => getCloudStorageStatus(auth.user.id));
  const canWrite = auth.can("fs.write");
  const canDelete = auth.can("fs.delete");
  const canSync = auth.hydratedFromSupabase && auth.can("storage.sync");
  const initialLaunchHandled = useRef(false);

  useEffect(() => {
    if (!launchPath || initialLaunchHandled.current) return;
    initialLaunchHandled.current = true;
    void osFs
      .stat(launchPath)
      .then((stat) => {
        if (!stat) return;
        if (stat.kind === "dir") {
          setCwd(launchPath);
        } else {
          setCwd(dirname(launchPath));
          setSelected(launchPath);
        }
      })
      .catch(() => undefined);
  }, [launchPath]);

  useEffect(() => {
    useShellStore.getState().setWindowMeta(instanceId, {
      title: cwd === HOME ? "Tệp tin" : `Tệp tin — ${displayPath(cwd)}`,
    });
  }, [cwd, instanceId]);

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    // A slow answer for the previous folder must not replace the current one.
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [next, usage] = await Promise.all([osFs.list(cwd), osFs.stats()]);
      if (seq !== loadSeq.current) return;
      setEntries(next);
      setStats(usage);
      setError(null);
      setSelected((current) => (current && next.some((entry) => entry.path === current) ? current : null));
    } catch (cause) {
      if (seq === loadSeq.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [cwd]);

  useEffect(() => {
    setQuickAccess(loadQuickAccess(auth.user.id));
  }, [auth.user.id]);

  const toggleQuickAccess = useCallback(
    (path: string) => {
      if (DEFAULT_PLACE_PATHS.has(path)) return;
      setQuickAccess((current) => {
        const next = current.includes(path) ? current.filter((item) => item !== path) : [...current, path];
        saveQuickAccess(auth.user.id, next);
        return next;
      });
    },
    [auth.user.id],
  );

  const remapQuickAccess = useCallback(
    (fromPath: string, toPath: string | null) => {
      setQuickAccess((current) => {
        let changed = false;
        const next: string[] = [];
        for (const item of current) {
          if (item === fromPath || item.startsWith(`${fromPath}/`)) {
            changed = true;
            if (toPath) {
              const updated = `${toPath}${item.slice(fromPath.length)}`;
              if (!DEFAULT_PLACE_PATHS.has(updated) && !next.includes(updated)) next.push(updated);
            }
          } else {
            next.push(item);
          }
        }
        if (changed) saveQuickAccess(auth.user.id, next);
        return changed ? next : current;
      });
    },
    [auth.user.id],
  );

  useEffect(() => {
    setPathDraft(displayPath(cwd));
    void load();
    setCloudStatus(getCloudStorageStatus(auth.user.id));
    const unsubFs = osFs.subscribe(() => void load());
    const unsubCloud = subscribeCloudStorageStatus(() =>
      setCloudStatus(getCloudStorageStatus(useAuthStore.getState().user.id)),
    );
    return () => {
      unsubFs();
      unsubCloud();
    };
  }, [auth.user.id, cwd, load]);

  const listed = useMemo(
    () => (showHidden ? entries : entries.filter((entry) => !entry.name.startsWith("."))),
    [entries, showHidden],
  );
  const hiddenCount = useMemo(() => entries.filter((entry) => entry.name.startsWith(".")).length, [entries]);

  const toggleHidden = useCallback(() => {
    const next = !showHidden;
    setShowHidden(next);
    // A row that is about to disappear must not stay the target of copy, cut or delete.
    if (!next) setSelected((path) => (path && basename(path).startsWith(".") ? null : path));
    try {
      localStorage.setItem(SHOW_HIDDEN_KEY, next ? "1" : "0");
    } catch {
      // Storage can be blocked; the choice then lasts until the window closes.
    }
  }, [showHidden]);

  const visible = useMemo(() => {
    const needle = foldSearchText(query.trim());
    const list = needle ? listed.filter((entry) => foldSearchText(entry.name).includes(needle)) : [...listed];
    const direction = ascending ? 1 : -1;
    list.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      if (sort === "size") return (a.size - b.size) * direction;
      if (sort === "modified") return (a.modifiedAt - b.modifiedAt) * direction;
      return a.name.localeCompare(b.name, "vi") * direction;
    });
    return list;
  }, [ascending, listed, query, sort]);

  const selectedEntry = entries.find((entry) => entry.path === selected) ?? null;

  const go = (path: string) => {
    const target = path === "" ? HOME : path;
    void osFs
      .stat(target)
      .then((stat) => {
        if (!stat) {
          setError(`Không tìm thấy thư mục: ${displayPath(target)}`);
          return;
        }
        if (stat.kind !== "dir") {
          setError(`Không phải thư mục: ${displayPath(target)}`);
          return;
        }
        setCwd(target);
        setQuery("");
        setError(null);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  };

  const open = (entry: FsEntry) => {
    if (entry.kind === "dir") {
      go(entry.path);
      return;
    }
    void openFileWithDefault(entry.path).then((opened) => {
      if (opened) return;
      void osFs
        .readText(entry.path)
        .then((text) => downloadText(entry.path, text))
        .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
    });
  };

  const closeDialog = () => {
    setDialog(null);
    setDialogError(null);
  };

  const runDialog = async () => {
    if (!dialog) return;
    const name = dialog.value.trim();
    const invalid = validateName(name);
    if (invalid) {
      setDialogError(invalid);
      return;
    }
    try {
      if (dialog.kind === "file") {
        const path = joinPath(cwd, name);
        if (await osFs.exists(path)) {
          setDialogError(`Đã tồn tại: ${name}. Chọn tên khác hoặc mở tệp hiện có.`);
          return;
        }
        await osFs.writeText(path, "");
        setSelected(path);
        openInEditor(path);
      } else if (dialog.kind === "folder") {
        const path = joinPath(cwd, name);
        if (await osFs.exists(path)) {
          setDialogError(`Đã tồn tại: ${name}`);
          return;
        }
        await osFs.mkdir(path);
        setSelected(path);
      } else if (selectedEntry) {
        const target = joinPath(dirname(selectedEntry.path), name);
        if (target !== selectedEntry.path && (await osFs.exists(target))) {
          setDialogError(`Đích đã tồn tại: ${name}`);
          return;
        }
        await osFs.move(selectedEntry.path, target);
        if (selectedEntry.kind === "dir") remapQuickAccess(selectedEntry.path, target);
        setSelected(target);
      } else {
        setError("Mục này không còn tồn tại.");
        closeDialog();
        return;
      }
      closeDialog();
      setError(null);
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const deleteSelected = async () => {
    if (!confirmDelete) return;
    try {
      await osFs.remove(confirmDelete.path, { recursive: true });
      if (confirmDelete.kind === "dir") remapQuickAccess(confirmDelete.path, null);
      setConfirmDelete(null);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const duplicate = async (targetEntry: FsEntry | null = selectedEntry) => {
    if (!targetEntry || targetEntry.kind !== "file") return;
    try {
      const target = await uniqueCopyPath(dirname(targetEntry.path), basename(targetEntry.path), (path) =>
        osFs.exists(path),
      );
      await osFs.copy(targetEntry.path, target);
      setSelected(target);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const pasteInto = async (targetDir: string) => {
    const clip = useClipboardStore.getState().files;
    if (!clip || clip.paths.length === 0) return;
    try {
      for (const sourcePath of clip.paths) {
        const name = basename(sourcePath);
        let dest = joinPath(targetDir, name);
        if (clip.mode === "copy" && (await osFs.exists(dest))) {
          const source = await osFs.stat(sourcePath);
          dest = await uniqueCopyPath(targetDir, name, (path) => osFs.exists(path), source?.kind);
        }
        if (clip.mode === "cut") {
          if (sourcePath === dest) continue;
          await osFs.move(sourcePath, dest);
          remapQuickAccess(sourcePath, dest);
        } else {
          await osFs.copy(sourcePath, dest);
        }
      }
      if (clip.mode === "cut") useClipboardStore.getState().clearFiles();
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const lazy = useLazyList(visible, { pageSize: 50 });

  const openEntryMenu = (event: ReactMouseEvent<HTMLButtonElement>, entry: FsEntry) => {
    event.preventDefault();
    event.stopPropagation();
    setSelected(entry.path);
    const compatible: OpenWithCandidate[] =
      entry.kind === "file" ? listCompatibleApps(Object.values(registeredApps), entry.path) : [];
    const allowedApps = compatible.filter((candidate) => candidate.allowed);

    const items: ContextMenuItem[] = [
      {
        id: "open",
        label: entry.kind === "dir" ? "Mở thư mục" : "Mở",
        icon: ExternalLink,
        onSelect: () => open(entry),
      },
      ...(entry.kind === "dir"
        ? [
            {
              id: "open-new-window",
              label: "Mở trong cửa sổ mới",
              icon: Plus,
              onSelect: () => void openApp("files", { newWindow: true, filePath: entry.path }),
            },
            ...(!DEFAULT_PLACE_PATHS.has(entry.path)
              ? [
                  {
                    id: "toggle-quick-access",
                    label: quickAccess.includes(entry.path)
                      ? "Bỏ ghim khỏi Truy cập nhanh"
                      : "Ghim vào Truy cập nhanh",
                    icon: quickAccess.includes(entry.path) ? PinOff : Pin,
                    onSelect: () => toggleQuickAccess(entry.path),
                  },
                ]
              : []),
          ]
        : [
            ...allowedApps.slice(0, 3).map((candidate) => ({
              id: `open-with-${candidate.manifest.id}`,
              label: `Mở bằng ${candidate.manifest.name}`,
              icon: FileText,
              onSelect: () => void openFileWithApp(entry.path, candidate.manifest.id),
            })),
            {
              id: "open-with-dialog",
              label: "Mở bằng ứng dụng khác...",
              icon: ExternalLink,
              onSelect: () => setOpenWithEntry(entry),
            },
          ]),
      {
        id: "copy",
        label: "Sao chép",
        icon: Copy,
        separatorBefore: true,
        onSelect: () => useClipboardStore.getState().setFiles([entry.path], "copy"),
      },
      {
        id: "cut",
        label: "Cắt",
        icon: Scissors,
        disabled: !canWrite || !canDelete,
        onSelect: () => useClipboardStore.getState().setFiles([entry.path], "cut"),
      },
      ...(entry.kind === "dir" && clipboardFiles
        ? [
            {
              id: "paste-into",
              label: "Dán vào thư mục này",
              icon: ClipboardPaste,
              disabled: !canWrite,
              onSelect: () => void pasteInto(entry.path),
            },
          ]
        : []),
      {
        id: "rename",
        label: "Đổi tên",
        icon: Pencil,
        disabled: !canWrite,
        separatorBefore: true,
        onSelect: () => setDialog({ kind: "rename", value: entry.name }),
      },
      ...(entry.kind === "file"
        ? [
            {
              id: "duplicate",
              label: "Nhân bản",
              icon: Copy,
              disabled: !canWrite,
              onSelect: () => void duplicate(entry),
            },
            {
              id: "download",
              label: "Tải xuống",
              icon: Download,
              onSelect: () =>
                void osFs
                  .readText(entry.path)
                  .then((text) => downloadText(entry.path, text))
                  .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause))),
            },
          ]
        : []),
      {
        id: "delete",
        label: "Xóa",
        icon: Trash2,
        danger: true,
        disabled: !canDelete,
        separatorBefore: true,
        onSelect: () => setConfirmDelete(entry),
      },
    ];
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      owner: event.currentTarget,
      ariaLabel: `Tùy chọn ${entry.name}`,
      items,
    });
  };

  const openAreaMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    if (target?.closest("button")) return;
    event.preventDefault();
    event.stopPropagation();
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      ariaLabel: "Tùy chọn thư mục",
      items: [
        {
          id: "new-file",
          label: "Tạo tệp mới",
          icon: FilePlus,
          disabled: !canWrite,
          onSelect: () => setDialog({ kind: "file", value: "untitled.txt" }),
        },
        {
          id: "new-folder",
          label: "Tạo thư mục mới",
          icon: FolderPlus,
          disabled: !canWrite,
          onSelect: () => setDialog({ kind: "folder", value: "Thư mục mới" }),
        },
        ...(clipboardFiles
          ? [
              {
                id: "paste-here",
                label: `Dán (${clipboardFiles.paths.length} mục)`,
                icon: ClipboardPaste,
                disabled: !canWrite,
                separatorBefore: true,
                onSelect: () => void pasteInto(cwd),
              },
            ]
          : []),
        {
          id: "refresh",
          label: "Tải lại thư mục",
          icon: RefreshCw,
          separatorBefore: true,
          onSelect: () => void load(),
        },
        ...(!DEFAULT_PLACE_PATHS.has(cwd)
          ? [
              {
                id: "toggle-cwd-quick-access",
                label: quickAccess.includes(cwd)
                  ? "Bỏ ghim thư mục này"
                  : "Ghim thư mục này vào Truy cập nhanh",
                icon: quickAccess.includes(cwd) ? PinOff : Pin,
                onSelect: () => toggleQuickAccess(cwd),
              },
            ]
          : []),
      ],
    });
  };

  const uploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    if (!auth.can("fs.write")) {
      setError("Bạn không có quyền ghi tệp vào thư mục hiện tại.");
      return;
    }
    const problems: string[] = [];
    for (const file of files) {
      const invalid = validateName(file.name);
      if (invalid) {
        problems.push(`${file.name}: ${invalid}`);
        continue;
      }
      if (!isTextFile(file.name)) {
        problems.push(`Chỉ hỗ trợ tệp văn bản: ${file.name}`);
        continue;
      }
      const path = joinPath(cwd, file.name);
      try {
        if ((await osFs.exists(path)) && !window.confirm(`Ghi đè ${file.name}?`)) continue;
        const text = decodeTextFile(new Uint8Array(await file.arrayBuffer()));
        if (text === null) {
          problems.push(`${file.name}: không phải văn bản UTF-8 hoặc UTF-16. Hãy lưu lại tệp dưới dạng UTF-8 rồi tải lên.`);
          continue;
        }
        await osFs.writeText(path, text);
      } catch (cause) {
        problems.push(`${file.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
    setError(problems.length > 0 ? problems.join(" · ") : null);
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    await uploadFiles(files);
  };

  const hasDraggedFiles = (event: ReactDragEvent<HTMLElement>) =>
    Boolean(event.dataTransfer?.types?.includes("Files"));

  const handleDragEnter = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = canWrite ? "copy" : "none";
    }
    if (!dragOver) setDragOver(true);
  };

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (!auth.can("fs.write")) {
      setError("Bạn không có quyền ghi tệp vào thư mục hiện tại.");
      return;
    }
    void uploadFiles(event.dataTransfer.files);
  };

  const toggleSort = (key: SortKey) => {
    if (sort === key) setAscending((value) => !value);
    else {
      setSort(key);
      setAscending(true);
    }
  };

  const openPathEditor = useCallback(() => {
    setPathDraft(displayPath(cwd));
    setEditingPath(true);
    requestAnimationFrame(() => {
      pathInputRef.current?.focus();
      pathInputRef.current?.select();
    });
  }, [cwd]);

  // Opening a folder removes the focused row, so the shortcut cannot rely on focus staying inside the window.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if ((key !== "l" && key !== "h") || useShellStore.getState().activeId !== instanceId) return;
      event.preventDefault();
      if (key === "l") openPathEditor();
      else toggleHidden();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [instanceId, openPathEditor, toggleHidden]);

  const breadcrumbSegments = useMemo(() => {
    const parts = displayPath(cwd)
      .split("/")
      .filter((segment) => segment && segment !== "~");
    const items: Array<{ label: string; path: string; display: string }> = [
      { label: PLACE_LABELS.get(HOME) ?? "~", path: HOME, display: "~" },
    ];
    let acc = HOME;
    for (const part of parts) {
      acc = joinPath(acc, part);
      items.push({
        label: PLACE_LABELS.get(acc) ?? part,
        path: acc,
        display: displayPath(acc),
      });
    }
    return items;
  }, [cwd]);

  return (
    <div className={cn(styles.workspace, "relative flex h-full min-h-0 flex-col bg-[var(--os-surface-strong)]")}>
      <div className={styles.browser}>
        <Sidebar className={styles.places}>
          <p className="px-2 pb-1 pt-0.5 text-[11px] font-semibold text-[var(--os-muted)]">
            Vị trí
          </p>
          {PLACES.map((place) => (
            <SidebarItem key={place.path} active={cwd === place.path} onClick={() => go(place.path)}>
              <place.icon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{place.label}</span>
            </SidebarItem>
          ))}
          {quickAccess.length > 0 ? (
            <>
              <p className="px-2 pb-1 pt-3 text-[11px] font-semibold text-[var(--os-muted)]">
                Truy cập nhanh
              </p>
              {quickAccess.map((pinnedPath) => (
                <SidebarItem
                  key={pinnedPath}
                  active={cwd === pinnedPath}
                  title={displayPath(pinnedPath)}
                  onClick={() => go(pinnedPath)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openContextMenu({
                      x: event.clientX,
                      y: event.clientY,
                      owner: event.currentTarget,
                      ariaLabel: `Tùy chọn ${basename(pinnedPath)}`,
                      items: [
                        {
                          id: "open-pinned",
                          label: "Mở thư mục",
                          icon: ExternalLink,
                          onSelect: () => go(pinnedPath),
                        },
                        {
                          id: "open-pinned-new-window",
                          label: "Mở trong cửa sổ mới",
                          icon: Plus,
                          onSelect: () => void openApp("files", { newWindow: true, filePath: pinnedPath }),
                        },
                        {
                          id: "unpin",
                          label: "Bỏ ghim khỏi Truy cập nhanh",
                          icon: PinOff,
                          separatorBefore: true,
                          onSelect: () => toggleQuickAccess(pinnedPath),
                        },
                      ],
                    });
                  }}
                >
                  <Pin className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{basename(pinnedPath)}</span>
                </SidebarItem>
              ))}
            </>
          ) : null}
          <p className="mt-auto px-2 pb-1 pt-3 text-[11px] font-semibold text-[var(--os-muted)]">
            Bộ nhớ
          </p>
          <div className="px-2 pb-2 text-xs leading-relaxed text-[var(--os-muted)]">
            <div className="mb-1 flex justify-between">
              <span>{stats?.files ?? 0} tệp</span>
              <span>{formatBytes(stats?.bytes ?? 0)} / {formatBytes(PERSONAL_STORAGE_BYTES)}</span>
            </div>
            <CloudSyncStatusBadge userId={auth.user.id} placement="top" className="text-[11px]" />
          </div>
        </Sidebar>

        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Toolbar className={styles.tools}>
            <ToolButton title="Lên thư mục" onClick={() => go(dirname(cwd))} disabled={cwd === HOME}>
              <ArrowUp className="size-3.5" aria-hidden />
            </ToolButton>
            <ToolButton title="Tải lại" onClick={() => void load()}>
              <RefreshCw className="size-3.5" aria-hidden />
            </ToolButton>
            <ToolButton
              title="Đồng bộ tệp"
              disabled={!canSync}
              onClick={() => void osFs.syncWithSupabaseUsers().catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))}
            >
              <Cloud className="size-4" aria-hidden />
            </ToolButton>
            <ToolButton
              title={showHidden ? "Ẩn tệp ẩn (Ctrl+H)" : "Hiện tệp ẩn (Ctrl+H)"}
              active={showHidden}
              onClick={toggleHidden}
            >
              {showHidden ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />}
            </ToolButton>
            <span className="mx-auto" />
            <ToolButton
              tone="primary"
              title="Tệp mới"
              disabled={!canWrite}
              onClick={() => setDialog({ kind: "file", value: "untitled.txt" })}
            >
              <FilePlus className="size-3.5" aria-hidden /> Tệp mới
            </ToolButton>
            <ToolButton
              title="Thư mục mới"
              disabled={!canWrite}
              onClick={() => setDialog({ kind: "folder", value: "Thư mục mới" })}
            >
              <FolderPlus className="size-3.5" aria-hidden />
            </ToolButton>
            <ToolButton
              title="Tải lên tệp văn bản"
              disabled={!canWrite}
              onClick={() => uploadRef.current?.click()}
            >
              <Upload className="size-3.5" aria-hidden />
            </ToolButton>
            <input ref={uploadRef} type="file" multiple hidden onChange={(event) => void upload(event)} />
          </Toolbar>
          <div className={styles.location}>
            <div
              className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-[var(--os-line)] bg-[var(--os-field-bg)] px-2"
              onClick={(event) => {
                if (editingPath) return;
                if ((event.target as Element | null)?.closest("button")) return;
                openPathEditor();
              }}
            >
              <FolderOpen className="size-4 shrink-0 text-[var(--os-accent)]" aria-hidden />
              {editingPath ? (
                <input
                  ref={pathInputRef}
                  value={pathDraft}
                  aria-label="Đường dẫn"
                  onChange={(event) => setPathDraft(event.target.value)}
                  onBlur={() => setEditingPath(false)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      try {
                        go(pathDraft.trim() ? normalizeFsPath(pathDraft, cwd) : HOME);
                        setEditingPath(false);
                      } catch (cause) {
                        setError(cause instanceof Error ? cause.message : String(cause));
                      }
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      setPathDraft(displayPath(cwd));
                      setEditingPath(false);
                    }
                  }}
                  className="min-w-0 flex-1 bg-transparent py-1 font-mono text-xs text-[var(--os-fg)] outline-none"
                  spellCheck={false}
                />
              ) : (
                <>
                  <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-0.5 text-xs text-[var(--os-muted)] [scrollbar-width:none]">
                    {breadcrumbSegments.map((segment, index) => (
                      <span key={segment.path} className="flex shrink-0 items-center gap-0.5">
                        {index > 0 ? <span aria-hidden className="px-0.5">/</span> : null}
                        <button
                          type="button"
                          title={segment.display}
                          className={cn(
                            "max-w-36 truncate rounded px-1 py-0.5 hover:bg-[var(--os-line-soft)]",
                            index === breadcrumbSegments.length - 1 ? "font-medium text-[var(--os-fg)]" : "text-[var(--os-muted)]",
                          )}
                          onClick={() => go(segment.path)}
                        >
                          {segment.label}
                        </button>
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-label="Nhập đường dẫn"
                    title="Nhập đường dẫn (Ctrl+L)"
                    className="grid size-6 shrink-0 place-items-center rounded text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
                    onClick={openPathEditor}
                  >
                    <Pencil className="size-3" aria-hidden />
                  </button>
                </>
              )}
            </div>
            <div className="flex items-center gap-1 rounded-md border border-[var(--os-line)] bg-[var(--os-field-bg)] px-1.5">
              <Search className="size-3 text-[var(--os-muted)]" aria-hidden />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Lọc"
                aria-label="Lọc tệp"
                className="w-20 bg-transparent py-1 text-xs text-[var(--os-fg)] outline-none placeholder:text-[var(--os-muted)]"
              />
            </div>
          </div>

          {error ? (
            <div className="border-b border-[#dc2626]/20 bg-[#fef2f2] px-3 py-1.5 text-[11px] text-[#b91c1c]" role="alert">
              {error}
            </div>
          ) : null}

          <div
            className="relative flex min-h-0 flex-1 flex-col"
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
          >
            {dragOver ? (
              <div
                aria-live="polite"
                className={cn(
                  "pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border-2 border-dashed px-4 text-center text-sm font-medium backdrop-blur-[1px]",
                  canWrite
                    ? "border-[var(--os-accent)] bg-[var(--os-accent)]/10 text-[var(--os-fg)]"
                    : "border-[#dc2626]/60 bg-[#fef2f2]/90 text-[#b91c1c]",
                )}
              >
                {canWrite
                  ? "Thả tệp để tải lên thư mục hiện tại"
                  : "Không có quyền ghi vào thư mục hiện tại"}
              </div>
            ) : null}
            <div
              className="os-scroll min-h-0 flex-1 overflow-auto"
              tabIndex={0}
              onContextMenu={openAreaMenu}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v" && clipboardFiles && canWrite) {
                  event.preventDefault();
                  void pasteInto(cwd);
                  return;
                }
                if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && visible.length > 0) {
                  event.preventDefault();
                  const index = visible.findIndex((entry) => entry.path === selected);
                  const last = lazy.visible.length - 1;
                  const next =
                    event.key === "Home" ? 0
                    : event.key === "End" ? last
                    : event.key === "ArrowDown" ? Math.min(last, index + 1)
                    : Math.max(0, index - 1);
                  const entry = lazy.visible[next];
                  if (!entry) return;
                  setSelected(entry.path);
                  event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')[next]?.focus();
                  if (next === last && lazy.hasMore) lazy.loadMore();
                  return;
                }
                if (!selectedEntry) return;
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
                  event.preventDefault();
                  useClipboardStore.getState().setFiles([selectedEntry.path], "copy");
                  return;
                }
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "x" && canWrite && canDelete) {
                  event.preventDefault();
                  useClipboardStore.getState().setFiles([selectedEntry.path], "cut");
                  return;
                }
                if (event.key === "Enter") {
                  // Enter on a column header or "Tải thêm" belongs to that button.
                  if (event.target !== event.currentTarget && !(event.target as HTMLElement).closest('[role="option"]')) return;
                  event.preventDefault();
                  open(selectedEntry);
                }
                if (event.key === "Delete" && canDelete) setConfirmDelete(selectedEntry);
                if (event.key === "F2" && canWrite) setDialog({ kind: "rename", value: selectedEntry.name });
              }}
            >
            <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-[var(--os-line-soft)] bg-[var(--os-surface-strong)] px-3 py-1 text-[11px] font-semibold text-[var(--os-muted)]">
              <button type="button" className="flex flex-1 items-center gap-1 hover:text-[var(--os-fg)]" onClick={() => toggleSort("name")}>
                Tên {sort === "name" ? (ascending ? "↑" : "↓") : ""}
              </button>
              <button type="button" className="w-20 text-right hover:text-[var(--os-fg)]" onClick={() => toggleSort("size")}>
                Kích thước {sort === "size" ? (ascending ? "↑" : "↓") : ""}
              </button>
              <button type="button" className={cn(styles.modified, "w-32 text-right hover:text-[var(--os-fg)]")} onClick={() => toggleSort("modified")}>
                Sửa đổi {sort === "modified" ? (ascending ? "↑" : "↓") : ""}
              </button>
            </div>

            {loading && entries.length === 0 ? (
              <Spinner label="Đang đọc thư mục" />
            ) : visible.length === 0 ? (
              <EmptyState
                icon={<Folder className="size-5" aria-hidden />}
                title={query ? "Không khớp tệp nào" : "Thư mục trống"}
                hint={
                  query
                    ? "Xoá bộ lọc để xem tất cả."
                    : !showHidden && hiddenCount > 0
                      ? `Có ${hiddenCount} mục ẩn, bấm Ctrl+H để hiện.`
                      : "Tạo tệp hoặc thư mục mới bằng thanh công cụ."
                }
              />
            ) : (
              <ul role="listbox" aria-label="Danh sách tệp" className="divide-y divide-[var(--os-line-soft)]">
                {lazy.visible.map((entry) => (
                  <li key={entry.path}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected === entry.path}
                      onClick={() => setSelected(entry.path)}
                      onDoubleClick={() => open(entry)}
                      onContextMenu={(event) => openEntryMenu(event, entry)}
                      className={cn(
                        "flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] transition-colors",
                        selected === entry.path
                          ? "bg-[var(--os-accent)]/10 font-medium text-[var(--os-fg)] shadow-[inset_3px_0_var(--os-accent)]"
                          : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]",
                      )}
                    >
                      {entry.kind === "dir" ? (
                        <Folder className="size-5 shrink-0 fill-[var(--os-accent)]/20 text-[var(--os-accent)]" aria-hidden />
                      ) : /\.(js|ts|tsx|json|atl|html|css)$/i.test(entry.name) ? (
                        <FileCode2 className="size-5 shrink-0 text-violet-600" aria-hidden />
                      ) : /\.(png|jpe?g|gif|webp|avif)$/i.test(entry.name) ? (
                        <FileImage className="size-5 shrink-0 text-teal-600" aria-hidden />
                      ) : (
                        <FileText className="size-5 shrink-0 text-slate-500" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1 truncate" title={entry.name}>{entry.name}</span>
                      <span className="w-20 text-right tabular-nums text-xs text-[var(--os-muted)]">
                        {entry.kind === "dir" ? "—" : formatBytes(entry.size)}
                      </span>
                      <span className={cn(styles.modified, "w-32 text-right tabular-nums text-xs text-[var(--os-muted)]")}>
                        {formatWhen(entry.modifiedAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {lazy.hasMore ? (
              <div ref={lazy.sentinelRef} className="flex justify-center border-t border-[var(--os-line-soft)] py-2">
                <ToolButton onClick={lazy.loadMore}>
                  Tải thêm ({lazy.totalCount - lazy.visibleCount} mục còn lại)
                </ToolButton>
              </div>
            ) : null}
            </div>
          </div>

          <footer className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-[var(--os-line-soft)] px-2.5 py-1.5 text-xs text-[var(--os-muted)]">
            <span>{visible.length} mục</span>
            {clipboardFiles ? (
              <span className="truncate text-[var(--os-accent)]">
                · Đã {clipboardFiles.mode === "cut" ? "cắt" : "chép"} {clipboardFiles.paths.length} mục
              </span>
            ) : null}
            {selectedEntry ? <span className="truncate">· {displayPath(selectedEntry.path)}</span> : null}
            <span className="ml-auto flex max-w-full flex-wrap items-center gap-1">
              {clipboardFiles ? (
                <ToolButton title="Dán vào thư mục hiện tại (Ctrl+V)" disabled={!canWrite} onClick={() => void pasteInto(cwd)}>
                  <ClipboardPaste className="size-3" aria-hidden />
                </ToolButton>
              ) : null}
              <ToolButton title="Mở" disabled={!selectedEntry} onClick={() => selectedEntry && open(selectedEntry)}>
                Mở
              </ToolButton>
              {selectedEntry?.kind === "file" ? (
                <ToolButton title="Mở bằng ứng dụng khác" onClick={() => setOpenWithEntry(selectedEntry)}>
                  Mở bằng...
                </ToolButton>
              ) : null}
              <ToolButton title="Đổi tên" disabled={!selectedEntry || !canWrite} onClick={() => selectedEntry && setDialog({ kind: "rename", value: selectedEntry.name })}>
                <Pencil className="size-3" aria-hidden />
              </ToolButton>
              <ToolButton title="Nhân bản" disabled={!selectedEntry || selectedEntry.kind !== "file" || !canWrite} onClick={() => void duplicate(selectedEntry)}>
                <Copy className="size-3" aria-hidden />
              </ToolButton>
              <ToolButton title="Xoá" tone="danger" disabled={!selectedEntry || !canDelete} onClick={() => selectedEntry && setConfirmDelete(selectedEntry)}>
                <Trash2 className="size-3" aria-hidden />
              </ToolButton>
            </span>
          </footer>
        </section>
      </div>

      {dialog ? (
        <Dialog
          title={dialog.kind === "file" ? "Tệp mới" : dialog.kind === "folder" ? "Thư mục mới" : "Đổi tên"}
          onClose={closeDialog}
        >
          <TextField
            autoFocus
            label="Tên"
            value={dialog.value}
            onChange={(value) => {
              setDialog({ ...dialog, value });
              if (dialogError) setDialogError(null);
            }}
            onEnter={() => void runDialog()}
            mono
          />
          {dialogError ? (
            <p className="mt-1.5 rounded-md border border-[#dc2626]/25 bg-[#fef2f2] px-2 py-1 text-[11px] text-[#b91c1c]" role="alert">
              {dialogError}
            </p>
          ) : null}
          <p className="mt-1 text-[10px] text-[var(--os-muted)]">Tạo trong {displayPath(cwd)}</p>
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={closeDialog}>Huỷ</ToolButton>
            <ToolButton tone="primary" onClick={() => void runDialog()}>
              Xác nhận
            </ToolButton>
          </div>
        </Dialog>
      ) : null}

      {confirmDelete ? (
        <Dialog title="Xoá mục" onClose={() => setConfirmDelete(null)}>
          <p className="text-[12px] leading-relaxed text-[var(--os-fg)]">
            Xoá <strong>{confirmDelete.name}</strong>
            {confirmDelete.kind === "dir" ? " và toàn bộ nội dung bên trong" : ""}? Không thể hoàn tác.
          </p>
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={() => setConfirmDelete(null)}>Huỷ</ToolButton>
            <ToolButton tone="danger" onClick={() => void deleteSelected()}>
              Xoá
            </ToolButton>
          </div>
        </Dialog>
      ) : null}

      {openWithEntry ? (
        <Dialog title={`Mở tệp: ${openWithEntry.name}`} onClose={() => setOpenWithEntry(null)} width="max-w-md">
          <p className="mb-2 text-[11px] text-[var(--os-muted)]">
            Chọn ứng dụng đã khai báo hỗ trợ định dạng tệp này trong hồ sơ ứng dụng.
          </p>
          <div className="os-scroll max-h-64 space-y-1.5 overflow-auto">
            {(() => {
              const candidates = listCompatibleApps(Object.values(registeredApps), openWithEntry.path);
              if (candidates.length === 0) {
                return (
                  <p className="rounded-md border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-3 text-[11px] text-[var(--os-muted)]">
                    Chưa có ứng dụng nào khai báo hỗ trợ định dạng tệp này.
                  </p>
                );
              }
              return candidates.map((candidate) => (
                <button
                  key={candidate.manifest.id}
                  type="button"
                  disabled={!candidate.allowed}
                  onClick={() => {
                    const target = openWithEntry.path;
                    setOpenWithEntry(null);
                    void openFileWithApp(target, candidate.manifest.id, { newWindow: openWithNewWindow });
                  }}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                    candidate.allowed
                      ? "border-[var(--os-line)] bg-[var(--os-card-bg)] hover:border-[var(--os-accent)]/50 hover:bg-[var(--os-line-soft)]"
                      : "cursor-not-allowed border-[var(--os-line-soft)] bg-[var(--os-surface-strong)] opacity-60",
                  )}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-[var(--os-fg)]">
                      {candidate.manifest.name}
                    </div>
                    <div className="truncate text-[10px] text-[var(--os-muted)]">
                      {candidate.allowed
                        ? candidate.association.label ?? candidate.manifest.description ?? "Hỗ trợ định dạng này"
                        : candidate.reason ?? "Không có quyền đọc tệp ở thư mục này"}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-[var(--os-line)] px-2 py-0.5 text-[10px] text-[var(--os-muted)]">
                    {candidate.allowed ? (candidate.association.role === "editor" ? "Chỉnh sửa" : "Xem") : "Bị chặn"}
                  </span>
                </button>
              ));
            })()}
          </div>
          <label className="mt-3 flex items-center gap-2 text-[11px] text-[var(--os-fg)]">
            <input
              type="checkbox"
              checked={openWithNewWindow}
              onChange={(event) => setOpenWithNewWindow(event.target.checked)}
              className="rounded border-[var(--os-line)]"
            />
            <span>Ưu tiên mở trong cửa sổ mới (nếu ứng dụng hỗ trợ nhiều cửa sổ)</span>
          </label>
          <div className="mt-3 flex justify-end gap-1.5">
            <ToolButton onClick={() => setOpenWithEntry(null)}>Đóng</ToolButton>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
