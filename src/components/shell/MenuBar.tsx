"use client";

import { memo, useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { LogOut, Maximize2, Minimize2, Search, Settings2, UserRound } from "lucide-react";
import { CloudSyncStatusBadge } from "@/components/cloud-sync-status";
import { createClient } from "@/utils/supabase/client";
import { ROLE_LABELS } from "@/lib/permissions";
import { unsubscribeThisDeviceBestEffort } from "@/lib/push";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useNotificationStore } from "@/store/notification-store";
import { useShellStore } from "@/store/shell-store";
import { useContextMenu, type ContextMenuItem } from "./ContextMenu";
import { NotificationCenter } from "./NotificationCenter";

const TIME_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const FULL_DATE_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  weekday: "long",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const MenuBarClock = memo(function MenuBarClock() {
  const [now, setNow] = useState<Date | null>(null);
  const [showDate, setShowDate] = useState(false);

  useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (timerId !== null) clearTimeout(timerId);
      const current = new Date();
      setNow(current);
      const delay = 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds());
      timerId = setTimeout(scheduleNext, Math.max(50, delay));
    };

    scheduleNext();

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        scheduleNext();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      if (timerId !== null) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  if (!now) return null;

  const timeText = TIME_FORMATTER.format(now);
  const shortDate = SHORT_DATE_FORMATTER.format(now);
  const fullDate = FULL_DATE_FORMATTER.format(now);

  return (
    <button
      type="button"
      className="os-menu-button ml-0.5 gap-1.5 px-2 tabular-nums"
      title={fullDate}
      aria-label={`${timeText}, ${fullDate}`}
      aria-pressed={showDate}
      onClick={() => setShowDate((current) => !current)}
    >
      <time dateTime={now.toISOString()} className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="font-medium">{timeText}</span>
        {showDate ? <span className="text-[10px] text-[var(--os-muted)]">{shortDate}</span> : null}
      </time>
    </button>
  );
});

export const MenuBar = memo(function MenuBar() {
  const { openContextMenu } = useContextMenu();
  const launcherOpen = useShellStore((state) => state.launcherOpen);

  const signedIn = useAuthStore((state) => state.hydratedFromSupabase);
  const user = useAuthStore((state) => state.user);

  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  const toggleFullscreen = () => {
    if (typeof document === "undefined") return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  };

  const openUserMenu = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const items: ContextMenuItem[] = [
      {
        id: "open-account-settings",
        label: "Quản lý phân quyền & lưu trữ",
        icon: Settings2,
        onSelect: () => void openApp("settings"),
      },
    ];
    if (signedIn) {
      items.push({
        id: "sign-out",
        label: "Đăng xuất",
        icon: LogOut,
        danger: true,
        separatorBefore: true,
        async onSelect() {
          await unsubscribeThisDeviceBestEffort(2000);
          try {
            const client = createClient();
            if (!client) throw new Error();
            const { error } = await client.auth.signOut({ scope: "local" });
            if (error) throw error;
          } catch {
            useNotificationStore.getState().push({
              source: "WebOS", system: true, level: "error",
              message: "Không thể đăng xuất. Vui lòng thử lại.",
            });
          }
        },
      });
    }
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      owner: event.currentTarget,
      ariaLabel: "Tài khoản và phân quyền",
      items,
    });
  };

  return (
    <div className="flex shrink-0 items-center border-l border-[var(--os-line)] pl-1 text-[11px] text-[var(--os-fg)]">
      {signedIn ? (
        <CloudSyncStatusBadge userId={user.id} placement="top" className="hidden px-1.5 sm:inline-flex" />
      ) : null}
      <button
        type="button"
        aria-label={`Tài khoản ${user.name}`}
        className="os-menu-button max-w-[170px]"
        onClick={openUserMenu}
        title={`Đang dùng: ${user.name} · ${ROLE_LABELS[user.role]}`}
      >
        <UserRound className="size-3.5 shrink-0" aria-hidden />
        <span className="ml-1 hidden truncate lg:inline">{user.name}</span>
      </button>

      <NotificationCenter />

      <button
        type="button"
        aria-label={fullscreen ? "Thu gọn khỏi toàn màn hình" : "Mở rộng toàn màn hình"}
        title={fullscreen ? "Thu gọn khỏi toàn màn hình" : "Mở rộng toàn màn hình"}
        className="os-menu-button"
        onClick={toggleFullscreen}
      >
        {fullscreen ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
      </button>

      <button
        type="button"
        aria-label="Tìm ứng dụng"
        aria-expanded={launcherOpen}
        className="os-menu-button"
        onClick={() => useShellStore.getState().setLauncherOpen(!launcherOpen)}
      >
        <Search className="size-3.5" aria-hidden />
      </button>

      <MenuBarClock />
    </div>
  );
});
