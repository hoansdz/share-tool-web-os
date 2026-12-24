"use client";

import { memo, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Bell, LogOut, Maximize2, Minimize2, Search, Settings2, Trash2, UserRound } from "lucide-react";
import { CloudSyncStatusBadge } from "@/components/cloud-sync-status";
import { createClient } from "@/utils/supabase/client";
import { ROLE_LABELS } from "@/lib/permissions";
import { isValidAppId, unsubscribeThisDeviceBestEffort } from "@/lib/push";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useNotificationStore } from "@/store/notification-store";
import { useShellStore } from "@/store/shell-store";
import { useContextMenu, type ContextMenuItem } from "./ContextMenu";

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

const ITEM_TIME_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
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
  const notifications = useNotificationStore((state) => state.items);
  const unreadCount = notifications.filter((item) => !item.read).length;

  const [notifyOpen, setNotifyOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const notifyPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    void useNotificationStore.getState().syncFromServer({ force: true });

    const onFocus = () => {
      void useNotificationStore.getState().syncFromServer();
    };
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown } | null;
      if (data && data.type === "webos:push") {
        void useNotificationStore.getState().syncFromServer({ force: true });
      }
    };
    window.addEventListener("focus", onFocus);
    navigator.serviceWorker?.addEventListener("message", onSwMessage);
    return () => {
      window.removeEventListener("focus", onFocus);
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
    };
  }, [signedIn]);

  useEffect(() => {
    if (!notifyOpen) return;
    useNotificationStore.getState().markAllRead();
    const onPointerDown = (event: PointerEvent) => {
      if (notifyPanelRef.current && !notifyPanelRef.current.contains(event.target as Node)) {
        setNotifyOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [notifyOpen]);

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

      <div ref={notifyPanelRef}>
        <button
          type="button"
          aria-label="Trung tâm thông báo"
          aria-expanded={notifyOpen}
          className="os-menu-button relative"
          onClick={() => setNotifyOpen((current) => !current)}
        >
          <Bell className="size-3.5" aria-hidden />
          {unreadCount > 0 ? (
            <span className="ml-0.5 rounded-full bg-[var(--os-accent)] px-1 text-[9px] font-semibold text-white">
              {unreadCount}
            </span>
          ) : null}
        </button>

        {notifyOpen ? (
          <div
            role="dialog"
            aria-label="Trung tâm thông báo"
            className="absolute right-1 bottom-full mb-2 z-[9600] w-[480px] max-w-[calc(100vw-24px)] rounded-xl border border-[var(--os-line)] bg-[var(--os-surface-strong)] p-3.5 shadow-lg"
          >
            <div className="mb-2 flex items-center justify-between border-b border-[var(--os-line-soft)] pb-1.5">
              <span className="text-[12px] font-semibold text-[var(--os-fg)]">Thông báo ({notifications.length})</span>
              <button
                type="button"
                aria-label="Xóa tất cả thông báo"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]"
                onClick={() => useNotificationStore.getState().clear()}
              >
                <Trash2 className="size-3" aria-hidden /> Xóa hết
              </button>
            </div>
            {notifications.length === 0 ? (
              <p className="py-9 text-center text-[11px] text-[var(--os-muted)]">Chưa có thông báo nào.</p>
            ) : (
              <ul className="os-scroll max-h-[min(27rem,75dvh)] space-y-1.5 overflow-y-auto">
                {notifications.map((item) => {
                  const canOpen = isValidAppId(item.appId);
                  const content = (
                    <>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="truncate font-semibold text-[var(--os-fg)]">
                          {item.title || item.source}
                        </span>
                        <span className="shrink-0 tabular-nums text-[var(--os-muted)]">
                          {ITEM_TIME_FORMATTER.format(new Date(item.createdAt))}
                        </span>
                      </div>
                      {item.message ? (
                        <p className="mt-0.5 leading-snug text-[var(--os-fg)]">{item.message}</p>
                      ) : null}
                      {item.title && item.source ? (
                        <div className="mt-0.5 text-[10px] text-[var(--os-muted)]">{item.source}</div>
                      ) : null}
                    </>
                  );
                  return (
                    <li
                      key={item.id}
                      className="rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] text-[11px]"
                    >
                      {canOpen ? (
                        <button
                          type="button"
                          className="w-full rounded-lg p-2 text-left hover:bg-[var(--os-line-soft)]/50"
                          onClick={() => {
                            useNotificationStore.getState().markItemRead(item.id);
                            setNotifyOpen(false);
                            if (item.appId) void openApp(item.appId);
                          }}
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="p-2">{content}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </div>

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
