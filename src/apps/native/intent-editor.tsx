"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { textEditSchema, type TextEditRequest } from "@/runtime/contracts/intent";
import { cancelIntent, finishIntent } from "@/runtime/shell/intents";
import { useAuthStore } from "@/store/auth-store";
import type { OpenIntent } from "@/store/intent-store";
import { useShellStore } from "@/store/shell-store";
import {
  clearIntentDraft,
  countWords,
  formatDraftTime,
  intentDraftKey,
  pruneIntentDrafts,
  readIntentDraft,
  saveIntentDraft,
  type IntentDraft,
} from "./intent-draft";
import { ToolButton } from "./ui";

const DRAFT_SAVE_DEBOUNCE_MS = 400;

function getBrowserStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function parseTextEditPayload(raw: string): TextEditRequest | null {
  try {
    const json: unknown = JSON.parse(raw);
    const parsed = textEditSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function IntentEditor({ instanceId, intent }: { instanceId: string; intent: OpenIntent }) {
  const request = useMemo(() => parseTextEditPayload(intent.data), [intent.data]);
  if (!request) {
    return <InvalidIntentPayload instanceId={instanceId} callerName={intent.callerName} />;
  }
  return <ValidIntentEditor instanceId={instanceId} intent={intent} request={request} />;
}

function InvalidIntentPayload({ instanceId, callerName }: { instanceId: string; callerName: string }) {
  useEffect(() => {
    useShellStore.getState().setWindowMeta(instanceId, {
      title: callerName ? `Không thể mở — ${callerName}` : "Không thể mở",
      dirty: false,
    });
  }, [callerName, instanceId]);

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-3 bg-[var(--os-surface-strong)] p-6 text-center">
      <p className="max-w-sm text-[13px] font-medium text-[var(--os-fg)]">
        Yêu cầu soạn thảo không hợp lệ nên không thể mở nội dung.
      </p>
      <ToolButton tone="primary" onClick={() => cancelIntent(instanceId)}>
        Đóng
      </ToolButton>
    </div>
  );
}

function ValidIntentEditor({
  instanceId,
  intent,
  request,
}: {
  instanceId: string;
  intent: OpenIntent;
  request: TextEditRequest;
}) {
  const userId = useAuthStore((state) => state.user.id);
  const draftKey = intentDraftKey(userId, intent.callerAppId, intent.requestId);
  const base = request.text;
  const heading = request.title.trim() || "Soạn thảo";

  const [text, setText] = useState(base);
  // The text stays read-only until the user picks, so neither version can overwrite the other.
  const [found, setFound] = useState<IntentDraft | null>(() => {
    const storage = getBrowserStorage();
    if (!storage) return null;
    pruneIntentDrafts(storage);
    const stored = readIntentDraft(storage, draftKey);
    return stored && stored.text !== base ? stored : null;
  });
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const closed = useRef(false);

  const words = useMemo(() => countWords(text), [text]);

  useEffect(() => {
    useShellStore.getState().setWindowMeta(instanceId, { title: heading, dirty: saveFailed });
  }, [heading, instanceId, saveFailed]);

  const saveDraft = useCallback(() => {
    if (closed.current || found) return;
    const storage = getBrowserStorage();
    const saved = storage
      ? saveIntentDraft(storage, draftKey, { base, text, at: Date.now() })
      : text === base;
    setSaveFailed(!saved);
  }, [base, draftKey, found, text]);

  const latestSave = useRef(saveDraft);
  useEffect(() => {
    latestSave.current = saveDraft;
    const timer = setTimeout(saveDraft, DRAFT_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [saveDraft]);

  useEffect(() => {
    const save = () => latestSave.current();
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, []);

  const forgetDraft = () => {
    const storage = getBrowserStorage();
    if (storage) clearIntentDraft(storage, draftKey);
  };

  const finish = async () => {
    if (sending || found) return;
    setSending(true);
    setError(null);
    const result = await finishIntent(instanceId, text);
    if (result.ok) {
      closed.current = true;
      forgetDraft();
      return;
    }
    setError(result.error);
    setSending(false);
  };

  const discard = () => {
    closed.current = true;
    forgetDraft();
    cancelIntent(instanceId);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--os-surface-strong)]">
      <header className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-[var(--os-line-soft)] bg-[var(--os-card-bg)] px-4 py-2.5">
        <h1 className="min-w-0 truncate text-[14px] font-semibold text-[var(--os-fg)]">{heading}</h1>
        <span className="shrink-0 text-[12px] text-[var(--os-muted)]">Đang viết cho {intent.callerName}</span>
      </header>

      {found ? (
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-[12px] text-amber-900"
          role="status"
        >
          <span className="min-w-0 flex-1 basis-48">
            Có bản đang viết dở lúc {formatDraftTime(found.at)}
          </span>
          <ToolButton tone="primary" onClick={() => { setText(found.text); setFound(null); }}>
            Dùng bản này
          </ToolButton>
          <ToolButton onClick={() => setFound(null)}>Bỏ</ToolButton>
        </div>
      ) : null}

      {error ? (
        <div
          className="shrink-0 border-b border-[#dc2626]/20 bg-[#fef2f2] px-4 py-2 text-[12px] text-[#b91c1c]"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {saveFailed ? (
        <div
          className="shrink-0 border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-[12px] text-amber-900"
          role="status"
        >
          Chưa lưu được bản nháp trên máy này
        </div>
      ) : null}

      {confirmDiscard ? (
        <div
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-[12px] text-amber-900"
          role="alert"
        >
          <span className="min-w-0 flex-1 basis-40">Bỏ phần vừa viết?</span>
          <ToolButton tone="danger" onClick={discard}>
            Bỏ
          </ToolButton>
          <ToolButton onClick={() => setConfirmDiscard(false)}>Viết tiếp</ToolButton>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 justify-center overflow-hidden bg-[var(--os-field-bg)]">
        <textarea
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (confirmDiscard) setConfirmDiscard(false);
          }}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void finish();
            }
          }}
          readOnly={sending || found !== null}
          spellCheck
          autoFocus
          aria-label={heading}
          placeholder="Bắt đầu viết…"
          // The page is one large field; the global focus ring would only draw two stray lines.
          style={{ outline: "none" }}
          className="os-scroll h-full w-full max-w-3xl resize-none bg-transparent px-4 py-4 text-[16px] leading-relaxed text-[var(--os-fg)] outline-none sm:px-6 sm:py-5"
        />
      </div>

      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--os-line)] bg-[var(--os-card-bg)] px-4 py-2">
        <span className="text-[12px] text-[var(--os-muted)]">
          {request.minWords > 0 ? `${words} / ${request.minWords} từ` : `${words} từ`}
        </span>
        <div className="flex items-center gap-2">
          <ToolButton disabled={sending || found !== null} onClick={() => (text === base ? discard() : setConfirmDiscard(true))}>
            Huỷ
          </ToolButton>
          <ToolButton tone="primary" disabled={sending || found !== null} onClick={() => void finish()}>
            Xong
          </ToolButton>
        </div>
      </footer>
    </div>
  );
}
