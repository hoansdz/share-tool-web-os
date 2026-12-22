"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, FolderOpen, House, Pin, Search, X } from "lucide-react";
import { osFs, type FsEntry } from "@/lib/os-fs";
import { formatBytes } from "@/lib/format";
import { basename, dirname, displayPath, extension, HOME, isInside, normalizeFsPath } from "@/lib/path";
import { useAuthStore } from "@/store/auth-store";
import { Dialog, ToolButton } from "./ui";

const filters = [
  ["Tất cả tệp (*.*)", ""],
  ["Văn bản (*.txt, *.log)", "txt log"],
  ["Markdown (*.md)", "md markdown"],
  ["Mã nguồn", "atl js jsx ts tsx css html sql json xml"],
];

const SIDEBAR_PLACES = [
  { path: HOME, label: "Cá nhân" },
  { path: `${HOME}/Documents`, label: "Tài liệu" },
  { path: `${HOME}/Projects`, label: "Dự án" },
  { path: `${HOME}/Downloads`, label: "Tải xuống" },
  { path: `${HOME}/Desktop`, label: "Màn hình chính" },
  { path: `${HOME}/Apps`, label: "Ứng dụng" },
];

const QUICK_ACCESS_KEY_PREFIX = "webos:quick-access:";

function loadPinnedFolders(userId: string): string[] {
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

export function SystemFilePicker({
  saving,
  initialPath,
  onPick,
  close,
  folder = false,
  startDir,
  allowed,
  title,
}: {
  saving: boolean;
  folder?: boolean;
  startDir?: string;
  title?: string;
  allowed?(path: string, navigating: boolean): boolean;
  initialPath?: string;
  onPick(path: string): Promise<boolean>;
  close(): void;
}) {
  const userId = useAuthStore((state) => state.user.id);
  const pinnedFolders = useMemo(() => loadPinnedFolders(userId), [userId]);
  const [history, setHistory] = useState([startDir ?? (initialPath ? dirname(initialPath) : HOME)]);
  const [index, setIndex] = useState(0);
  const dir = history[index];
  const [name, setName] = useState(saving && initialPath ? basename(initialPath) : "");
  const [entries, setEntries] = useState<FsEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [overwrite, setOverwrite] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    if (allowed && !allowed(dir, true)) {
      setEntries([]);
      setError("Không có quyền duyệt thư mục.");
      return;
    }
    osFs
      .list(dir)
      .then((items) => {
        if (!live) return;
        setEntries(
          items
            .filter((row) => (!folder || row.kind === "dir") && (!allowed || allowed(row.path, row.kind === "dir")))
            .sort((a, b) =>
              a.kind === b.kind ? a.name.localeCompare(b.name, "vi", { numeric: true }) : a.kind === "dir" ? -1 : 1,
            ),
        );
      })
      .catch((e) => {
        if (live) {
          setEntries([]);
          setError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      live = false;
    };
  }, [dir, allowed, folder]);

  function navigate(path: string, position?: number) {
    if (busy || dir === path || !isInside(path, HOME)) return;
    if (allowed && !allowed(path, true)) {
      setError("Thư mục nằm ngoài quyền truy cập.");
      return;
    }
    if (position === undefined) setHistory([...history.slice(0, index + 1), path]);
    setIndex(position ?? index + 1);
    setEntries(null);
    setQuery("");
    setError("");
    setOverwrite("");
    if (!saving) setName("");
  }

  async function choose(value: string) {
    if ((!folder && !value.trim()) || busy) return;
    setError("");
    try {
      const path = folder ? dir : normalizeFsPath(value.trim(), dir);
      if (allowed && !allowed(path, false)) throw new Error("Ứng dụng không có quyền chọn đường dẫn này.");
      if (!isInside(path, HOME)) throw new Error("Chọn tệp trong thư mục cá nhân.");
      const stat = await osFs.stat(path);
      if (stat?.kind === "dir" && !folder) return navigate(path);
      if (folder && stat?.kind !== "dir") throw new Error("Không tìm thấy thư mục.");
      if (!saving && !stat) throw new Error("Không tìm thấy tệp.");
      if (saving && stat && path !== overwrite) {
        setName(value);
        setOverwrite(path);
        return;
      }
      setBusy(true);
      if (await onPick(path)) close();
      else setError("Không hoàn tất được thao tác. Kiểm tra đường dẫn và các tab đang mở.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const items = entries?.filter(
    (row) =>
      row.name.toLowerCase().includes(query.toLowerCase()) &&
      (row.kind === "dir" || !filter || filter.split(" ").includes(extension(row.name))),
  );
  const crumbs = dir.split("/").filter(Boolean);
  const field =
    "min-w-0 rounded-lg border border-[var(--os-line)] bg-[var(--os-field-bg)] px-2.5 py-1.5 text-xs text-[var(--os-fg)] outline-none transition-colors focus:border-[var(--os-accent)] focus:ring-2 focus:ring-[var(--os-accent)]/20";

  return (
    <Dialog
      title={title || (folder ? "Chọn thư mục" : saving ? "Lưu tệp" : "Mở tệp")}
      onClose={close}
      width="max-w-3xl"
    >
      <div className="@container text-xs text-[var(--os-fg)]">
        {/* Thanh điều hướng và tìm kiếm */}
        <div className="flex flex-wrap items-center gap-1.5 pb-2.5">
          <div className="flex items-center gap-0.5 rounded-lg border border-[var(--os-line)] bg-[var(--os-card-bg)] p-0.5">
            <button
              type="button"
              title="Quay lại"
              aria-label="Quay lại"
              disabled={!index}
              onClick={() => navigate(history[index - 1], index - 1)}
              className="grid size-7 place-items-center rounded-md text-[var(--os-fg)] transition-colors hover:bg-[var(--os-line-soft)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ArrowLeft size={14} aria-hidden />
            </button>
            <button
              type="button"
              title="Tiến"
              aria-label="Tiến"
              disabled={index === history.length - 1}
              onClick={() => navigate(history[index + 1], index + 1)}
              className="grid size-7 place-items-center rounded-md text-[var(--os-fg)] transition-colors hover:bg-[var(--os-line-soft)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ArrowRight size={14} aria-hidden />
            </button>
            <button
              type="button"
              title="Lên thư mục cha"
              aria-label="Lên thư mục cha"
              disabled={dir === HOME}
              onClick={() => navigate(dirname(dir))}
              className="grid size-7 place-items-center rounded-md text-[var(--os-fg)] transition-colors hover:bg-[var(--os-line-soft)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ArrowUp size={14} aria-hidden />
            </button>
          </div>

          <nav
            aria-label="Đường dẫn hiện tại"
            className="os-scroll flex h-8 min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-lg border border-[var(--os-line)] bg-[var(--os-field-bg)] px-1.5"
          >
            {crumbs.map((part, i) => {
              const target = "/" + crumbs.slice(0, i + 1).join("/");
              const isLast = i === crumbs.length - 1;
              return (
                <button
                  key={target}
                  type="button"
                  onClick={() => navigate(target)}
                  className={
                    "flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors hover:bg-[var(--os-line-soft)] " +
                    (isLast ? "font-semibold text-[var(--os-fg)]" : "text-[var(--os-muted)]")
                  }
                >
                  {i > 0 ? <ChevronRight size={12} className="text-[var(--os-muted)]" aria-hidden /> : null}
                  {i === 0 ? "Cá nhân" : part}
                </button>
              );
            })}
          </nav>

          <label className="flex h-8 w-full items-center gap-1.5 rounded-lg border border-[var(--os-line)] bg-[var(--os-field-bg)] px-2.5 focus-within:border-[var(--os-accent)] focus-within:ring-2 focus-within:ring-[var(--os-accent)]/20 @lg:w-48">
            <Search size={13} className="shrink-0 text-[var(--os-muted)]" aria-hidden />
            <input
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--os-muted)]"
              placeholder="Tìm trong thư mục"
              aria-label="Tìm trong thư mục"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm kiếm"
                onClick={() => setQuery("")}
                className="text-[var(--os-muted)] hover:text-[var(--os-fg)]"
              >
                <X size={12} aria-hidden />
              </button>
            ) : null}
          </label>
        </div>

        {/* Khung duyệt chính */}
        <div className="flex h-[min(42dvh,320px)] min-h-44 overflow-hidden rounded-xl border border-[var(--os-line)] bg-[var(--os-field-bg)] shadow-inner">
          <aside className="os-scroll hidden w-44 shrink-0 overflow-y-auto border-r border-[var(--os-line)] bg-[var(--os-card-bg)] p-2 @lg:block">
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--os-muted)]">
              Vị trí
            </div>
            <div className="space-y-0.5">
              {SIDEBAR_PLACES.map((place) => {
                const active = dir === place.path;
                return (
                  <button
                    key={place.path}
                    type="button"
                    onClick={() => navigate(place.path)}
                    aria-current={active ? "location" : undefined}
                    className={
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors " +
                      (active
                        ? "bg-[var(--os-accent)]/12 font-medium text-[var(--os-accent)]"
                        : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]")
                    }
                  >
                    {place.path === HOME ? (
                      <House size={14} className="shrink-0" aria-hidden />
                    ) : (
                      <FolderOpen size={14} className="shrink-0" aria-hidden />
                    )}
                    <span className="truncate">{place.label}</span>
                  </button>
                );
              })}
            </div>

            {pinnedFolders.length > 0 ? (
              <>
                <div className="px-2 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--os-muted)]">
                  Truy cập nhanh
                </div>
                <div className="space-y-0.5">
                  {pinnedFolders.map((pinnedPath) => {
                    const active = dir === pinnedPath;
                    return (
                      <button
                        key={pinnedPath}
                        type="button"
                        title={displayPath(pinnedPath)}
                        onClick={() => navigate(pinnedPath)}
                        aria-current={active ? "location" : undefined}
                        className={
                          "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors " +
                          (active
                            ? "bg-[var(--os-accent)]/12 font-medium text-[var(--os-accent)]"
                            : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]")
                        }
                      >
                        <Pin size={13} className="shrink-0" aria-hidden />
                        <span className="truncate">{basename(pinnedPath)}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : null}
          </aside>

          <div className="os-scroll min-w-0 flex-1 overflow-auto">
            <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_88px] gap-2 border-b border-[var(--os-line)] bg-[var(--os-card-bg)] px-3 py-2 text-[11px] font-medium text-[var(--os-muted)] @lg:grid-cols-[minmax(0,1fr)_104px_80px]">
              <span>Tên</span>
              <span className="hidden @lg:block">Ngày sửa</span>
              <span className="text-right">Kích thước</span>
            </div>
            <div className="p-1">
              {items?.map((row) => {
                const selected = name === row.name;
                return (
                  <button
                    key={row.path}
                    type="button"
                    title={row.name}
                    aria-pressed={selected}
                    className={
                      "grid w-full grid-cols-[minmax(0,1fr)_88px] items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors @lg:grid-cols-[minmax(0,1fr)_104px_80px] " +
                      (selected
                        ? "bg-[var(--os-accent)]/12 font-medium text-[var(--os-accent)]"
                        : "text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]")
                    }
                    onClick={() => {
                      setOverwrite("");
                      if (row.kind === "dir") navigate(row.path);
                      else setName(row.name);
                    }}
                    onDoubleClick={() => {
                      if (row.kind === "file") void choose(row.name);
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={
                          "inline-block size-2 shrink-0 rounded-sm " +
                          (row.kind === "dir" ? "bg-amber-400" : "bg-[var(--os-accent)]/60")
                        }
                        aria-hidden
                      />
                      <span className="truncate">{row.name}</span>
                    </span>
                    <span className="hidden text-[11px] text-[var(--os-muted)] @lg:block">
                      {row.modifiedAt ? new Date(row.modifiedAt).toLocaleDateString("vi-VN") : "—"}
                    </span>
                    <span className="text-right text-[11px] text-[var(--os-muted)]">
                      {row.kind === "file" ? formatBytes(row.size) : "Thư mục"}
                    </span>
                  </button>
                );
              })}
              {!items?.length ? (
                <div className="px-4 py-10 text-center text-xs text-[var(--os-muted)]">
                  {!entries ? "Đang đọc thư mục..." : entries.length ? "Không có kết quả phù hợp" : "Thư mục trống"}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Ô nhập tên tệp và lọc loại tệp */}
        {!folder ? (
          <div className="mt-3 grid grid-cols-1 gap-2 @lg:grid-cols-[minmax(0,1fr)_200px]">
            <label className="flex min-w-0 items-center gap-2">
              <span className="w-16 shrink-0 text-[var(--os-muted)]">Tên tệp</span>
              <input
                autoFocus
                className={field + " flex-1"}
                placeholder={saving ? "Nhập tên tệp cần lưu" : "Chọn hoặc nhập tên tệp"}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setOverwrite("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void choose(name);
                }}
              />
            </label>
            <select
              aria-label="Loại tệp"
              className={field}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {filters.map(([label, id]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-2.5 py-1.5 text-[11px] text-[var(--os-muted)]">
            <span className="shrink-0">Đang chọn:</span>
            <span className="truncate font-mono text-[var(--os-fg)]">{displayPath(dir)}</span>
          </div>
        )}

        {/* Thông báo và nút thao tác */}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--os-line-soft)] pt-3">
          <span
            className="mr-auto text-[11px] font-medium text-amber-700"
            role="status"
          >
            {error || (overwrite ? "Tệp đã tồn tại. Bạn có muốn ghi đè?" : "")}
          </span>
          <ToolButton onClick={close}>Hủy</ToolButton>
          <ToolButton
            tone={overwrite ? "danger" : "primary"}
            disabled={busy || (!folder && !name.trim())}
            onClick={() => void choose(name)}
          >
            {folder ? "Chọn thư mục" : overwrite ? "Ghi đè" : saving ? "Lưu" : "Mở"}
          </ToolButton>
        </div>
      </div>
    </Dialog>
  );
}
