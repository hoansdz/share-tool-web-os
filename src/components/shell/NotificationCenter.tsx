"use client";

import { useEffect, useRef, useState } from "react";
import { Bell, Trash2 } from "lucide-react";
import { isValidAppId } from "@/lib/push";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useNotificationStore } from "@/store/notification-store";
import { PushPrompt } from "./PushPrompt";

const ITEM_TIME_FORMATTER = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Bell button and inbox: above the taskbar on desktop, under the top row on phones. */
export function NotificationCenter({ mobile = false }: { mobile?: boolean }) {
  const signedIn = useAuthStore((state) => state.hydratedFromSupabase);
  const notifications = useNotificationStore((state) => state.items);
  const unreadCount = notifications.filter((item) => !item.read).length;
  const [notifyOpen, setNotifyOpen] = useState(false);
  const notifyPanelRef = useRef<HTMLDivElement>(null);
  const small = mobile ? "text-[12px]" : "text-[10px]";
  const body = mobile ? "text-[13px]" : "text-[11px]";
  const head = mobile ? "text-[14px]" : "text-[12px]";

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

  return (
    <div ref={notifyPanelRef}>
      <button
        type="button"
        aria-label="Trung tâm thông báo"
        aria-expanded={notifyOpen}
        className={mobile ? "flex items-center gap-1 rounded-full bg-white/60 px-3 py-2" : "os-menu-button relative"}
        onClick={() => setNotifyOpen((current) => !current)}
      >
        <Bell className={mobile ? "size-4" : "size-3.5"} aria-hidden />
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
          className={`z-[9600] rounded-xl border border-[var(--os-line)] bg-[var(--os-surface-strong)] p-3.5 shadow-lg ${
            mobile
              ? "fixed top-16 right-3 left-3"
              : "absolute right-1 bottom-full mb-2 w-[480px] max-w-[calc(100vw-24px)]"
          }`}
        >
          <div className="mb-2 flex items-center justify-between border-b border-[var(--os-line-soft)] pb-1.5">
            <span className={`${head} font-semibold text-[var(--os-fg)]`}>Thông báo ({notifications.length})</span>
            <button
              type="button"
              aria-label="Xóa tất cả thông báo"
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 ${small} text-[var(--os-muted)] hover:bg-[var(--os-line-soft)] hover:text-[var(--os-fg)]`}
              onClick={() => useNotificationStore.getState().clear()}
            >
              <Trash2 className="size-3" aria-hidden /> Xóa hết
            </button>
          </div>
          {mobile ? null : <PushPrompt className="mb-2" />}
          {notifications.length === 0 ? (
            <p className={`py-9 text-center ${body} text-[var(--os-muted)]`}>Chưa có thông báo nào.</p>
          ) : (
            <ul className="os-scroll max-h-[min(27rem,75dvh)] space-y-1.5 overflow-y-auto">
              {notifications.map((item) => {
                const canOpen = isValidAppId(item.appId);
                const content = (
                  <>
                    <div className={`flex items-center justify-between gap-2 ${small}`}>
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
                      <div className={`mt-0.5 ${small} text-[var(--os-muted)]`}>{item.source}</div>
                    ) : null}
                  </>
                );
                return (
                  <li
                    key={item.id}
                    className={`rounded-lg border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] ${body}`}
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
  );
}
