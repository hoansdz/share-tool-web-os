"use client";

import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import {
  checkPushSupport,
  getCurrentPushSubscription,
  getNotifyConfig,
  sendTestNotification,
  subscribeThisDevice,
} from "@/lib/push";

const DISMISS_KEY = "webos.push-prompt.dismissed";

type PromptState = "hidden" | "ask" | "denied" | "ios-needs-install" | "unsupported" | "enabling" | "done";

const HINTS: Partial<Record<PromptState, string>> = {
  ask: "Nhận lời nhắc từ các lịch của bạn trên máy này, kể cả khi đã đóng WebOS.",
  denied: "Trình duyệt đang chặn thông báo. Bấm biểu tượng bên trái thanh địa chỉ, cho phép Thông báo rồi tải lại trang.",
  "ios-needs-install": "Trên iPhone/iPad, hãy mở menu Chia sẻ, chọn “Thêm vào Màn hình chính” rồi mở WebOS từ biểu tượng đó.",
  unsupported: "Trình duyệt này không nhận được thông báo. Hãy mở WebOS bằng Chrome.",
  enabling: "Hãy chọn Cho phép nếu trình duyệt hỏi, rồi giữ trang này mở. Lần đầu có thể mất vài phút trên mạng chậm.",
};

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/** Asks to turn on notifications on a device that the server does not know yet. */
export function PushPrompt({ className = "" }: { className?: string }) {
  const [state, setState] = useState<PromptState>("hidden");
  const [publicKey, setPublicKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (wasDismissed()) return;
    const controller = new AbortController();
    void (async () => {
      try {
        // Fails for accounts that cannot use notifications: then there is nothing to ask.
        const config = await getNotifyConfig(controller.signal);
        const support = checkPushSupport();
        const subscribed =
          support === "supported" && config.devices.length > 0 && Boolean(await getCurrentPushSubscription());
        if (controller.signal.aborted || !config.publicKey || subscribed) return;
        setPublicKey(config.publicKey);
        if (support !== "supported") setState(support);
        else setState(Notification.permission === "denied" ? "denied" : "ask");
      } catch {
        /* keep the prompt hidden */
      }
    })();
    return () => controller.abort();
  }, []);

  if (state === "hidden") return null;

  const enable = async () => {
    setState("enabling");
    setMessage(null);
    try {
      await subscribeThisDevice(publicKey);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Không bật được thông báo.");
      setState(Notification.permission === "denied" ? "denied" : "ask");
      return;
    }
    setState("done");
    try {
      await sendTestNotification();
      setMessage("Đã bật. Một thông báo thử đang được gửi tới máy này.");
    } catch {
      setMessage("Đã bật thông báo trên máy này.");
    }
  };

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* private mode: ask again next time */
    }
    setState("hidden");
  };

  return (
    <section
      aria-label="Bật thông báo"
      className={`rounded-xl border border-[var(--os-line)] bg-[var(--os-surface-strong)] p-3 text-[13px] text-[var(--os-fg)] ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <BellRing className="mt-0.5 size-4 shrink-0 text-[var(--os-accent)]" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{state === "done" ? "Thông báo" : "Bật thông báo trên máy này"}</h2>
          {HINTS[state] ? <p className="mt-0.5 leading-snug text-[var(--os-muted)]">{HINTS[state]}</p> : null}
          {message ? <p role="status" className="mt-1 leading-snug">{message}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {state === "ask" || state === "enabling" ? (
              <button
                type="button"
                disabled={state === "enabling"}
                onClick={() => void enable()}
                className="rounded-lg bg-[var(--os-accent)] px-3 py-2 font-medium text-white disabled:opacity-60"
              >
                {state === "enabling" ? "Đang bật…" : "Bật thông báo"}
              </button>
            ) : null}
            {state !== "enabling" ? (
              <button
                type="button"
                onClick={state === "done" ? () => setState("hidden") : dismiss}
                className="rounded-lg px-3 py-2 text-[var(--os-muted)] hover:bg-[var(--os-line-soft)]"
              >
                {state === "done" ? "Đóng" : "Để sau"}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
