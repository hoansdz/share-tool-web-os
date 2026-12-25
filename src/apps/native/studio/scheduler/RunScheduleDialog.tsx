"use client";

import { useState } from "react";
import type {
  JsonSchemaObject,
  ScheduleTriggerConfig,
} from "@/runtime/autolang/scheduler/contracts/types";

interface RunScheduleDialogProps {
  open: boolean;
  scriptName: string;
  inputSchema?: JsonSchemaObject;
  onClose(): void;
  onSubmit(payload: {
    environment: "local" | "server";
    taskName: string;
    input: Record<string, unknown>;
    trigger: ScheduleTriggerConfig;
    autoDelete: boolean;
  }): void | Promise<void>;
}

function buildInitialValues(schema?: JsonSchemaObject): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const props = schema?.properties;
  if (!props) return out;
  for (const [key, def] of Object.entries(props)) {
    if (def.default !== undefined) {
      out[key] = def.default;
      continue;
    }
    const rawType = Array.isArray(def.type) ? def.type.find((t) => t !== "null") : def.type;
    if (rawType === "boolean") out[key] = false;
    else if (rawType === "integer" || rawType === "number") out[key] = 0;
    else if (rawType === "array") out[key] = [];
    else if (rawType === "object") out[key] = {};
    else out[key] = "";
  }
  return out;
}

export function RunScheduleDialog({
  open,
  scriptName,
  inputSchema,
  onClose,
  onSubmit,
}: RunScheduleDialogProps) {
  const [environment, setEnvironment] = useState<"local" | "server">("server");
  const [taskName, setTaskName] = useState("");
  const [rawMode, setRawMode] = useState(false);
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    buildInitialValues(inputSchema),
  );
  const [rawJson, setRawJson] = useState(() =>
    JSON.stringify(buildInitialValues(inputSchema), null, 2),
  );
  const [triggerType, setTriggerType] = useState<ScheduleTriggerConfig["type"]>("immediate");
  const [delaySeconds, setDelaySeconds] = useState(60);
  const [intervalSeconds, setIntervalSeconds] = useState(300);
  const [runAt, setRunAt] = useState("");
  const [cronExpr, setCronExpr] = useState("0 8 * * *");
  const [timezone, setTimezone] = useState("Asia/Ho_Chi_Minh");
  const [autoDelete, setAutoDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const props = inputSchema?.properties ?? {};
  const required = new Set(inputSchema?.required ?? []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let parsedInput: Record<string, unknown> = values;
    if (rawMode) {
      try {
        const candidate = JSON.parse(rawJson || "{}");
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
          setError("Đầu vào JSON phải là một đối tượng.");
          return;
        }
        parsedInput = candidate as Record<string, unknown>;
      } catch {
        setError("Định dạng JSON không hợp lệ.");
        return;
      }
    }

    const trigger: ScheduleTriggerConfig = { type: triggerType };
    if (triggerType === "delay") trigger.delaySeconds = delaySeconds;
    if (triggerType === "interval") trigger.intervalSeconds = intervalSeconds;
    if (triggerType === "at") trigger.runAt = runAt;
    if (triggerType === "cron") {
      trigger.cron = cronExpr;
      trigger.timezone = timezone;
    }

    await onSubmit({
      environment,
      taskName: taskName.trim() || "none",
      input: parsedInput,
      trigger,
      autoDelete,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Chạy lịch chạy ${scriptName}`}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex max-h-[85vh] w-full max-w-md flex-col gap-3 os-scroll overflow-auto rounded-lg border border-[var(--os-line)] bg-[var(--os-card-bg)] p-4 text-xs text-[var(--os-fg)] shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--os-line-soft)] pb-2">
          <h2 className="text-sm font-semibold">Chạy lịch chạy · {scriptName}</h2>
          <button
            type="button"
            onClick={() => setRawMode((v) => !v)}
            className="text-[11px] font-medium text-[var(--os-accent)] hover:underline"
          >
            {rawMode ? "Dạng biểu mẫu" : "Dạng JSON"}
          </button>
        </div>

        <label className="flex flex-col gap-1">
          <span className="font-medium">Môi trường</span>
          <select
            value={environment}
            onChange={(e) => setEnvironment(e.target.value as "local" | "server")}
            className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
          >
            <option value="server">Máy chủ</option>
            <option value="local">Cục bộ</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-medium">Tên tác vụ (để trống để tự đặt)</span>
          <input
            type="text"
            value={taskName}
            onChange={(e) => setTaskName(e.target.value)}
            placeholder="daily-sync"
            className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
          />
        </label>

        {rawMode ? (
          <label className="flex flex-col gap-1">
            <span className="font-medium">Tham số đầu vào (JSON)</span>
            <textarea
              rows={6}
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
              className="rounded border border-[var(--os-line)] bg-transparent p-2 font-mono text-[11px]"
            />
          </label>
        ) : Object.keys(props).length > 0 ? (
          <div className="space-y-2 rounded border border-[var(--os-line-soft)] p-2.5">
            <div className="font-medium">Tham số đầu vào</div>
            {Object.entries(props).map(([key, def]) => {
              const t = Array.isArray(def.type) ? def.type.find((x) => x !== "null") : def.type;
              const isReq = required.has(key);
              if (Array.isArray(def.enum) && def.enum.length > 0) {
                return (
                  <label key={key} className="flex flex-col gap-1">
                    <span>
                      {key} {isReq ? "*" : ""}
                    </span>
                    <select
                      value={String(values[key] ?? "")}
                      onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.value }))}
                      className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
                    >
                      {def.enum.map((opt) => (
                        <option key={String(opt)} value={String(opt)}>
                          {String(opt)}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (t === "boolean") {
                return (
                  <label key={key} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={Boolean(values[key])}
                      onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.checked }))}
                    />
                    <span>{key}</span>
                  </label>
                );
              }
              if (t === "integer" || t === "number") {
                return (
                  <label key={key} className="flex flex-col gap-1">
                    <span>
                      {key} {isReq ? "*" : ""}
                    </span>
                    <input
                      type="number"
                      step={t === "integer" ? 1 : "any"}
                      value={String(values[key] ?? 0)}
                      onChange={(e) =>
                        setValues((p) => ({
                          ...p,
                          [key]: t === "integer" ? parseInt(e.target.value || "0", 10) : parseFloat(e.target.value || "0"),
                        }))
                      }
                      className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
                    />
                  </label>
                );
              }
              return (
                <label key={key} className="flex flex-col gap-1">
                  <span>
                    {key} {isReq ? "*" : ""}
                  </span>
                  <input
                    type="text"
                    value={String(values[key] ?? "")}
                    onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.value }))}
                    className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
                  />
                </label>
              );
            })}
          </div>
        ) : null}

        <label className="flex flex-col gap-1">
          <span className="font-medium">Kiểu kích hoạt</span>
          <select
            value={triggerType}
            onChange={(e) => setTriggerType(e.target.value as ScheduleTriggerConfig["type"])}
            className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
          >
            <option value="immediate">Chạy ngay</option>
            <option value="delay">Trì hoãn</option>
            <option value="at">Thời điểm cụ thể</option>
            <option value="interval">Lặp theo chu kỳ</option>
            <option value="cron">Biểu thức cron</option>
          </select>
        </label>

        {triggerType === "delay" ? (
          <label className="flex flex-col gap-1">
            <span>Số giây trì hoãn</span>
            <input
              type="number"
              min={1}
              value={delaySeconds}
              onChange={(e) => setDelaySeconds(parseInt(e.target.value || "60", 10))}
              className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
            />
          </label>
        ) : triggerType === "interval" ? (
          <label className="flex flex-col gap-1">
            <span>Chu kỳ lặp (giây)</span>
            <input
              type="number"
              min={1}
              value={intervalSeconds}
              onChange={(e) => setIntervalSeconds(parseInt(e.target.value || "300", 10))}
              className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
            />
          </label>
        ) : triggerType === "at" ? (
          <label className="flex flex-col gap-1">
            <span>Thời điểm chạy (ISO UTC)</span>
            <input
              type="text"
              placeholder="2026-12-22T08:00:00Z"
              value={runAt}
              onChange={(e) => setRunAt(e.target.value)}
              className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
            />
          </label>
        ) : triggerType === "cron" ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span>Biểu thức cron</span>
              <input
                type="text"
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span>Múi giờ</span>
              <input
                type="text"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="rounded border border-[var(--os-line)] bg-transparent px-2 py-1"
              />
            </label>
          </div>
        ) : null}

        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={autoDelete}
            onChange={(e) => setAutoDelete(e.target.checked)}
          />
          <span>Tự động xóa sau khi hoàn tất (tác vụ một lần)</span>
        </label>

        {error ? <p className="text-[#be123c]">{error}</p> : null}

        <div className="flex justify-end gap-2 border-t border-[var(--os-line-soft)] pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[var(--os-line)] px-3 py-1 hover:bg-[var(--os-hover)]"
          >
            Hủy
          </button>
          <button
            type="submit"
            className="rounded bg-[var(--os-accent)] px-3 py-1 font-medium text-white"
          >
            Chạy
          </button>
        </div>
      </form>
    </div>
  );
}
