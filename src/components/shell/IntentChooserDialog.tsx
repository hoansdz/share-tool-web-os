"use client";

import { useEffect, useState } from "react";
import { Dialog, ToolButton } from "@/apps/native/ui";
import { chooseIntentHandler } from "@/runtime/shell/intents";
import { useIntentStore } from "@/store/intent-store";

export function IntentChooserDialog() {
  const choosing = useIntentStore((state) => state.choosing);
  const [selected, setSelected] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    if (!choosing) {
      setSelected(null);
      setRemember(false);
      return;
    }
    setSelected(choosing.candidates[0]?.appId ?? null);
    setRemember(false);
  }, [choosing]);

  if (!choosing) return null;

  const close = () => {
    chooseIntentHandler(choosing.token, null, false);
  };

  const confirm = () => {
    if (!selected) return;
    chooseIntentHandler(choosing.token, selected, remember);
  };

  return (
    <div className="fixed inset-0 z-[9800]">
      <Dialog title="Chọn ứng dụng thực hiện" onClose={close}>
        <p className="mb-3 text-[13px] leading-relaxed text-[var(--os-muted)]">
          Chọn ứng dụng bạn muốn dùng để xử lý yêu cầu này.
        </p>
        <div className="flex flex-col gap-1.5">
          {choosing.candidates.map((candidate) => {
            const active = selected === candidate.appId;
            return (
              <button
                key={candidate.appId}
                type="button"
                onClick={() => setSelected(candidate.appId)}
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-[13px] transition-colors ${
                  active
                    ? "border-[var(--os-accent)] bg-[var(--os-accent-soft)] text-[var(--os-fg)]"
                    : "border-[var(--os-line)] bg-[var(--os-surface-strong)] text-[var(--os-fg)] hover:bg-[var(--os-line-soft)]"
                }`}
              >
                <span className="font-medium">{candidate.name}</span>
                {candidate.label && candidate.label !== candidate.name ? (
                  <span className="text-[12px] text-[var(--os-muted)]">{candidate.label}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] text-[var(--os-fg)]">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
            className="size-3.5 accent-[var(--os-accent)]"
          />
          <span>Luôn dùng ứng dụng này</span>
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <ToolButton onClick={close}>Huỷ</ToolButton>
          <ToolButton tone="primary" disabled={!selected} onClick={confirm}>
            Mở ứng dụng
          </ToolButton>
        </div>
      </Dialog>
    </div>
  );
}
