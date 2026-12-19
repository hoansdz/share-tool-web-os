"use client";

import { memo, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Bell, LogOut, Check, Maximize2, Minimize2, Search, Settings2, Trash2, UserRound } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { ROLE_LABELS } from "@/lib/permissions";
import { openApp, switchActiveUser } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useNotificationStore } from "@/store/notification-store";
import { useShellStore } from "@/store/shell-store";
import { useContextMenu, type ContextMenuItem } from "./ContextMenu";

export const MenuBar = memo(function MenuBar() {
  const { openContextMenu } = useContextMenu();
  const launcherOpen = useShellStore((state) => state.launcherOpen);

  const user = useAuthStore((state) => state.user);
  const users = useAuthStore((state) => state.users);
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
      ...users.map((candidate) => ({
        id: `user-${candidate.id}`,
        label: `${candidate.name} (${ROLE_LABELS[candidate.role]})`,
        icon: candidate.id === user.id ? Check : UserRound,
        onSelect: () => void switchActiveUser(candidate.id),
      })),
      {
        id: "open-account-settings",
        label: "Quản lý phân quyền & lưu trữ",
        icon: Settings2,
        separatorBefore: true,
        onSelect: () => void openApp("settings"),
      },
    ];
    if (!user.isMock) {
      items.push({
        id: "sign-out",
        label: "Đăng xuất",
        icon: LogOut,
        separatorBefore: true,
        async onSelect() {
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
      ariaLabel: "Chuyển tài khoản và phân quyền",
      items,
    });
  };

  return (
    <div className="flex shrink-0 items-center border-l border-[var(--os-line)] pl-1 text-[11px] text-[var(--os-fg)]">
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
            className="absolute right-1 bottom-full mb-2 z-[9600] w-80 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--os-line)] bg-[var(--os-surface-strong)] p-2.5 shadow-lg"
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
              <p className="py-6 text-center text-[11px] text-[var(--os-muted)]">Chưa có thông báo nào.</p>
            ) : (
              <ul className="os-scroll max-h-[min(18rem,60dvh)] space-y-1.5 overflow-y-auto">
                {notifications.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-2 text-[11px]"
                  >
                    <div className="text-[10px] font-medium text-[var(--os-fg)]">{item.source}</div>
                    <p className="mt-0.5 leading-snug text-[var(--os-fg)]">{item.message}</p>
                  </li>
                ))}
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
    </div>
  );
});
