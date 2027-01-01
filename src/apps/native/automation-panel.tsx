"use client";

import { useState } from "react";
import { Bell, Plus, Send, Settings2, Trash2, Webhook } from "lucide-react";
import { notifySystem } from "@/components/notifications/notify";
import { cn } from "@/lib/cn";
import { Dialog, EmptyState, TextField, ToolButton } from "./ui";

type AutomationKind = "notify" | "webhook" | "telegram";

interface AutomationRule {
  id: string;
  title: string;
  kind: AutomationKind;
  target: string;
  schedule: string;
  enabled: boolean;
  createdAt: number;
}

interface AutomationDefaults {
  webhookUrl: string;
  telegramChatId: string;
}

const RULES_STORAGE_KEY = "webos.automation.rules";
const DEFAULTS_STORAGE_KEY = "webos.automation.defaults";

const KIND_LABELS: Record<AutomationKind, string> = {
  notify: "Thông báo nhắc việc",
  webhook: "Gọi Webhook",
  telegram: "Gửi Telegram",
};

function readRules(): AutomationRule[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AutomationRule[]) : [];
  } catch {
    return [];
  }
}

function saveRules(rules: AutomationRule[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    /* ignore storage errors */
  }
}

function readDefaults(): AutomationDefaults {
  if (typeof localStorage === "undefined") return { webhookUrl: "", telegramChatId: "" };
  try {
    const raw = localStorage.getItem(DEFAULTS_STORAGE_KEY);
    if (!raw) return { webhookUrl: "", telegramChatId: "" };
    const parsed = JSON.parse(raw) as Partial<AutomationDefaults>;
    return {
      webhookUrl: typeof parsed.webhookUrl === "string" ? parsed.webhookUrl : "",
      telegramChatId: typeof parsed.telegramChatId === "string" ? parsed.telegramChatId : "",
    };
  } catch {
    return { webhookUrl: "", telegramChatId: "" };
  }
}

function saveDefaults(defaults: AutomationDefaults): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(DEFAULTS_STORAGE_KEY, JSON.stringify(defaults));
  } catch {
    /* ignore storage errors */
  }
}

export function AutomationPanel() {
  const [rules, setRules] = useState<AutomationRule[]>(readRules);
  const [defaults, setDefaults] = useState<AutomationDefaults>(readDefaults);
  const [createOpen, setCreateOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<AutomationKind>("notify");
  const [target, setTarget] = useState("");
  const [schedule, setSchedule] = useState("Hằng ngày 08:00");
  const [formError, setFormError] = useState<string | null>(null);

  const [draftWebhook, setDraftWebhook] = useState(defaults.webhookUrl);
  const [draftTelegram, setDraftTelegram] = useState(defaults.telegramChatId);

  const openCreate = () => {
    setTitle("");
    setKind("notify");
    setTarget("");
    setSchedule("Hằng ngày 08:00");
    setFormError(null);
    setCreateOpen(true);
  };

  const handleKindChange = (next: AutomationKind) => {
    setKind(next);
    setFormError(null);
    if (next === "webhook" && !target && defaults.webhookUrl) setTarget(defaults.webhookUrl);
    if (next === "telegram" && !target && defaults.telegramChatId) setTarget(defaults.telegramChatId);
  };

  const handleCreate = () => {
    const cleanTitle = title.trim();
    const cleanTarget = target.trim();
    if (!cleanTitle) {
      setFormError("Vui lòng nhập tên tác vụ tự động hóa.");
      return;
    }
    if (kind === "webhook" && !cleanTarget) {
      setFormError("Vui lòng nhập đường dẫn Webhook.");
      return;
    }
    if (kind === "telegram" && !cleanTarget) {
      setFormError("Vui lòng nhập Telegram Chat ID.");
      return;
    }
    const nextRule: AutomationRule = {
      id: `auto-${Date.now()}`,
      title: cleanTitle,
      kind,
      target: cleanTarget,
      schedule: schedule.trim() || "Thủ công",
      enabled: true,
      createdAt: Date.now(),
    };
    const next = [nextRule, ...rules];
    setRules(next);
    saveRules(next);
    setCreateOpen(false);
    setFormError(null);
    notifySystem("info", `Đã tạo tác vụ "${cleanTitle}".`);
  };

  const handleToggle = (id: string) => {
    const next = rules.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item));
    setRules(next);
    saveRules(next);
  };

  const handleDelete = (id: string) => {
    const next = rules.filter((item) => item.id !== id);
    setRules(next);
    saveRules(next);
    notifySystem("info", "Đã xóa tác vụ tự động hóa.");
  };

  const handleSaveDefaults = () => {
    const next: AutomationDefaults = {
      webhookUrl: draftWebhook.trim(),
      telegramChatId: draftTelegram.trim(),
    };
    setDefaults(next);
    saveDefaults(next);
    setConfigOpen(false);
    notifySystem("info", "Đã lưu cấu hình Webhook và Telegram mặc định.");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--os-line-soft)] bg-[var(--os-theme-surface)] px-3 py-2">
        <ToolButton tone="primary" onClick={openCreate}>
          <Plus className="size-3.5" aria-hidden />
          Tạo tác vụ
        </ToolButton>
        <ToolButton
          onClick={() => {
            setDraftWebhook(defaults.webhookUrl);
            setDraftTelegram(defaults.telegramChatId);
            setConfigOpen(true);
          }}
        >
          <Settings2 className="size-3.5" aria-hidden />
          Cấu hình mặc định
        </ToolButton>
        <span className="ml-auto text-[11px] text-[var(--os-muted)]">{rules.length} tác vụ</span>
      </div>

      <div className="os-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {rules.length === 0 ? (
          <EmptyState
            icon={<Webhook className="size-5" aria-hidden />}
            title="Chưa có tác vụ tự động hóa nào"
            hint="Tạo tác vụ nhắc việc, gọi Webhook hoặc gửi tin nhắn Telegram ngay tại đây."
          />
        ) : (
          <ul className="space-y-2">
            {rules.map((rule) => {
              const Icon = rule.kind === "webhook" ? Webhook : rule.kind === "telegram" ? Send : Bell;
              return (
                <li
                  key={rule.id}
                  className={cn(
                    "flex flex-wrap items-center gap-3 rounded-xl border border-[var(--os-line-soft)] bg-[var(--os-card-bg)] p-3",
                    !rule.enabled && "opacity-60",
                  )}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--os-accent)]/10 text-[var(--os-accent)]">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-[var(--os-fg)]">{rule.title}</span>
                      <span className="rounded border border-[var(--os-line)] px-1.5 py-0.5 text-[10px] text-[var(--os-muted)]">
                        {KIND_LABELS[rule.kind]}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--os-muted)]">
                      {rule.schedule}
                      {rule.target ? ` · ${rule.target}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <ToolButton onClick={() => handleToggle(rule.id)}>
                      {rule.enabled ? "Tạm tắt" : "Bật"}
                    </ToolButton>
                    <ToolButton tone="danger" title={`Xóa ${rule.title}`} onClick={() => handleDelete(rule.id)}>
                      <Trash2 className="size-3.5" aria-hidden />
                    </ToolButton>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {createOpen ? (
        <Dialog
          title="Tạo tác vụ tự động hóa"
          onClose={() => {
            setCreateOpen(false);
            setFormError(null);
          }}
          footer={
            <div className="flex justify-end gap-1.5">
              <ToolButton
                onClick={() => {
                  setCreateOpen(false);
                  setFormError(null);
                }}
              >
                Hủy
              </ToolButton>
              <ToolButton tone="primary" onClick={handleCreate}>
                Lưu tác vụ
              </ToolButton>
            </div>
          }
        >
          <div className="space-y-3">
            <TextField
              autoFocus
              label="Tên tác vụ"
              value={title}
              onChange={(value) => {
                setTitle(value);
                if (formError) setFormError(null);
              }}
              placeholder="Ví dụ: Gửi báo cáo sáng"
            />
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium text-[var(--os-muted)]">Loại hành động</span>
              <select
                value={kind}
                onChange={(event) => handleKindChange(event.target.value as AutomationKind)}
                className="os-field w-full rounded-md px-2.5 py-1.5 text-[12px] text-[var(--os-fg)]"
              >
                <option value="notify">{KIND_LABELS.notify}</option>
                <option value="webhook">{KIND_LABELS.webhook}</option>
                <option value="telegram">{KIND_LABELS.telegram}</option>
              </select>
            </label>
            <TextField
              label={
                kind === "webhook"
                  ? "Đường dẫn Webhook"
                  : kind === "telegram"
                    ? "Telegram Chat ID"
                    : "Nội dung nhắc việc (tùy chọn)"
              }
              value={target}
              onChange={(value) => {
                setTarget(value);
                if (formError) setFormError(null);
              }}
              placeholder={
                kind === "webhook"
                  ? "https://hooks.example.com/..."
                  : kind === "telegram"
                    ? "123456789"
                    : "Nội dung hiển thị khi đến giờ"
              }
              mono={kind !== "notify"}
            />
            <TextField
              label="Lịch chạy"
              value={schedule}
              onChange={setSchedule}
              placeholder="Ví dụ: Hằng ngày 08:00"
            />
            {formError ? (
              <p className="rounded-md border border-[#dc2626]/25 bg-[#fef2f2] px-2.5 py-1.5 text-[11px] text-[#b91c1c]" role="alert">
                {formError}
              </p>
            ) : null}
          </div>
        </Dialog>
      ) : null}

      {configOpen ? (
        <Dialog
          title="Cấu hình mặc định"
          onClose={() => setConfigOpen(false)}
          footer={
            <div className="flex justify-end gap-1.5">
              <ToolButton onClick={() => setConfigOpen(false)}>Hủy</ToolButton>
              <ToolButton tone="primary" onClick={handleSaveDefaults}>
                Lưu cấu hình
              </ToolButton>
            </div>
          }
        >
          <div className="space-y-3">
            <TextField
              label="Webhook URL mặc định"
              value={draftWebhook}
              onChange={setDraftWebhook}
              placeholder="https://hooks.example.com/..."
              mono
            />
            <TextField
              label="Telegram Chat ID mặc định"
              value={draftTelegram}
              onChange={setDraftTelegram}
              placeholder="123456789"
              mono
            />
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
