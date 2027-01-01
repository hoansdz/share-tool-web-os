"use client";

import { memo, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { EyeOff, Folder, RefreshCw, Settings2, Terminal } from "lucide-react";
import { notifySystem } from "@/components/notifications/notify";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { osFs, PERSONAL_STORAGE_BYTES, type FsStats } from "@/lib/os-fs";
import { ROLE_LABELS } from "@/lib/permissions";
import { formatBytes } from "@/lib/format";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useSettingsStore } from "@/store/settings-store";
import { cn } from "@/lib/cn";

function openOnKey(event: ReactKeyboardEvent, appId: string) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  void openApp(appId);
}

/** Desktop-only overview: account workspace and personal storage card. */
export const DesktopWidgets = memo(function DesktopWidgets() {
  const { openContextMenu } = useContextMenu();
  const [stats, setStats] = useState<FsStats | null>(null);
  const [failed, setFailed] = useState(false);
  const user = useAuthStore((state) => state.user);

  useEffect(() => {
    const refresh = () => 
      void osFs
        .stats()
        .then((next) => {
          setStats(next);
          setFailed(false);
        })
        .catch(() => setFailed(true));
    refresh();
    // A sync or an app install emits one event per file: count at most every 500 ms.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = osFs.subscribe(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        refresh();
      }, 500);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  const usedPercent = Math.min(100, ((stats?.bytes ?? 0) / PERSONAL_STORAGE_BYTES) * 100);

  const openAccountMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      ariaLabel: "Tùy chọn widget tài khoản",
      items: [
        {
          id: "open-settings",
          label: "Cài đặt hiển thị & phân quyền",
          icon: Settings2,
          onSelect: () => void openApp("settings"),
        },
        {
          id: "open-terminal",
          label: "Mở Terminal",
          icon: Terminal,
          onSelect: () => void openApp("terminal"),
        },
        {
          id: "hide-widgets",
          label: "Ẩn widget ngoài màn hình",
          icon: EyeOff,
          separatorBefore: true,
          onSelect: () => useSettingsStore.getState().setShowWidgets(false),
        },
      ],
    });
  };

  const openStorageMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      ariaLabel: "Tùy chọn widget bộ nhớ",
      items: [
        {
          id: "open-files",
          label: "Mở Tệp tin",
          icon: Folder,
          onSelect: () => void openApp("files"),
        },
        {
          id: "sync-storage",
          label: "Đồng bộ kho lưu trữ trực tuyến",
          icon: RefreshCw,
          disabled: !useAuthStore.getState().can("storage.sync"),
          onSelect: () =>
            void osFs
              .syncWithSupabaseUsers()
              .then(({ pulled }) => notifySystem("info", `Đã đồng bộ (tải về ${pulled} tệp)`))
              .catch((cause) =>
                notifySystem("error", `Không đồng bộ được: ${cause instanceof Error ? cause.message : String(cause)}`),
              ),
        },
        {
          id: "hide-widgets",
          label: "Ẩn widget ngoài màn hình",
          icon: EyeOff,
          separatorBefore: true,
          onSelect: () => useSettingsStore.getState().setShowWidgets(false),
        },
      ],
    });
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[92px] top-0 z-0 flex items-start justify-end p-5 md:p-7">
      <section className="pointer-events-auto w-[min(320px,32vw)] space-y-2.5">
        <div
          onContextMenu={openAccountMenu}
          role="button"
          tabIndex={0}
          aria-label="Không gian làm việc, mở Cài đặt"
          onKeyDown={(event) => openOnKey(event, "settings")}
          onDoubleClick={() => void openApp("settings")}
          title="Nhấp đúp để mở Cài đặt · Chuột phải để xem tùy chọn"
          className="cursor-default rounded-2xl border border-white/80 bg-white/86 p-4 shadow-[0_10px_28px_-18px_rgba(15,23,42,0.32)] transition-colors hover:bg-white/95 focus-visible:outline-2 focus-visible:outline-[var(--os-accent)]"
        >
          <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--os-muted)]">
            Không gian làm việc
          </div>
          <p className="mt-1.5 text-[16px] font-semibold text-[var(--os-fg)]">{user.name}</p>
          <p className="mt-0.5 text-[11px] text-[var(--os-muted)]">
            Vai trò: {ROLE_LABELS[user.role]}
          </p>
        </div>

        <div
          onContextMenu={openStorageMenu}
          role="button"
          tabIndex={0}
          aria-label="Bộ nhớ cá nhân, mở Tệp tin"
          onKeyDown={(event) => openOnKey(event, "files")}
          onDoubleClick={() => void openApp("files")}
          title="Nhấp đúp để mở Tệp tin · Chuột phải để xem tùy chọn"
          className="cursor-default rounded-2xl border border-white/80 bg-white/86 p-3.5 shadow-[0_10px_28px_-18px_rgba(15,23,42,0.32)] transition-colors hover:bg-white/95 focus-visible:outline-2 focus-visible:outline-[var(--os-accent)]"
        >
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--os-muted)]">
            Bộ nhớ cá nhân
          </div>
          <div className="mt-2 flex items-end justify-between">
            <span className="text-[17px] font-semibold text-[var(--os-fg)]">
              {stats ? formatBytes(stats.bytes) : "—"}
              <span className="text-[12px] font-normal text-[var(--os-muted)]"> / {formatBytes(PERSONAL_STORAGE_BYTES)}</span>
            </span>
            <span className="text-[10px] text-[var(--os-muted)]">
              {stats ? `${stats.files} tệp · ${stats.dirs} thư mục` : failed ? "Không đọc được bộ nhớ" : "Đang tính…"}
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[rgb(15_23_42_/_0.09)]">
            <span
              className={cn("block h-full rounded-full bg-[var(--os-accent)] transition-[width] duration-300")}
              style={{ width: stats ? `${Math.max(2, usedPercent)}%` : 0 }}
            />
          </div>
        </div>
      </section>
    </div>
  );
});
