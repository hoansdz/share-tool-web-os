"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { ScheduleEntry } from "@/runtime/autolang/scheduler/contracts/types";
import {
  SchedulerHttpTransport,
  type ScheduleExportInfo,
} from "@/runtime/autolang/scheduler/transport/http-transport";
import { Dialog, Spinner } from "../../ui";
import {
  callExportLink,
  curlExportSample,
  EXPORT_MANIFEST_SNIPPET,
  exportLinkStatus,
  flutterExportSample,
  sampleExportInput,
  type ExportLinkStatus,
  type ExportTestResult,
} from "./export-link";

interface ExportLinkDialogProps {
  projectId: string;
  schedules: ScheduleEntry[];
  initialSchedule: string;
  onClose(): void;
  /** Deploys the project's schedules. Problems are reported in App Studio's Output tab. */
  onDeploy(): Promise<void>;
  onOpenManifest(schedule: ScheduleEntry): void;
}

const STATUS_LABEL: Record<ExportLinkStatus, string> = {
  undeclared: "Chưa khai báo",
  undeployed: "Chưa triển khai",
  declared: "Có thể mở API",
  open: "API đang mở",
  off: "API đã tắt",
};

const FIELD = "w-full rounded-lg border border-[var(--os-line)] bg-white px-3 text-[13px]";

function Button({
  children,
  onClick,
  disabled,
  tone = "plain",
}: {
  children: ReactNode;
  onClick(): void;
  disabled?: boolean;
  tone?: "plain" | "primary" | "danger";
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 max-md:h-11",
        tone === "primary"
          ? "border-transparent bg-[var(--os-accent)] text-white hover:opacity-90"
          : "border-[var(--os-line)] bg-white hover:bg-[var(--os-line-soft)]",
        tone === "danger" ? "text-red-700" : tone === "plain" && "text-[var(--os-fg)]",
      )}
    >
      {children}
    </button>
  );
}

function CopyButton({ text, label = "Sao chép", tone }: { text: string; label?: string; tone?: "primary" }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Button
      tone={tone}
      onClick={() => {
        // `clipboard` is missing on pages served without HTTPS.
        const write = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"));
        write.then(() => setState("done"), () => setState("failed"));
      }}
    >
      <span aria-live="polite">
        {state === "done" ? "Đã sao chép" : state === "failed" ? "Không sao chép được" : label}
      </span>
    </Button>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-slate-600">{label}</span>
      <span className="flex gap-2">
        <input readOnly value={value} onFocus={(e) => e.target.select()} className={cn(FIELD, "h-8 font-mono max-md:h-11")} />
        <CopyButton text={value} />
      </span>
    </label>
  );
}

const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export function ExportLinkDialog({
  projectId,
  schedules,
  initialSchedule,
  onClose,
  onDeploy,
  onOpenManifest,
}: ExportLinkDialogProps) {
  const transport = useMemo(() => new SchedulerHttpTransport({ baseUrl: "/api/scheduler" }), []);
  const [selected, setSelected] = useState(initialSchedule);
  const [links, setLinks] = useState<ScheduleExportInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const list = await transport.listExports(projectId);
    setLinks(list);
    return list;
  }, [transport, projectId]);

  const reload = useCallback(() => {
    setError(null);
    load().catch((err) => setError(messageOf(err, "Không tải được thông tin API.")));
  }, [load]);

  useEffect(() => {
    load().catch((err) => setError(messageOf(err, "Không tải được thông tin API.")));
  }, [load]);

  const schedule = schedules.find((s) => s.name === selected) ?? schedules[0];
  const info = links?.find((l) => l.schedule === schedule.name);
  const status = exportLinkStatus(schedule, info);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(messageOf(err, "Thao tác không thành công."));
    } finally {
      setBusy(false);
    }
  };

  const change = (action: "enable" | "disable" | "rotate") =>
    run(async () => {
      const next = await transport.changeExport(action, projectId, schedule.name);
      setLinks((list) => [...(list ?? []).filter((l) => l.schedule !== next.schedule), next]);
    });

  const deploy = () =>
    run(async () => {
      await onDeploy();
      const list = await load();
      if (exportLinkStatus(schedule, list.find((l) => l.schedule === schedule.name)) === "undeployed") {
        throw new Error("Chưa triển khai được. Xem chi tiết trong tab Output.");
      }
    });

  return (
    <Dialog title="API cho chương trình ngoài" width="max-w-xl" className="rounded-2xl" onClose={onClose}>
      <div className="flex flex-col gap-4 text-[13px] text-[var(--os-fg)]">
        <div className="flex items-end gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-xs text-slate-600">Lịch</span>
            <select
              value={schedule.name}
              disabled={busy}
              onChange={(e) => {
                setSelected(e.target.value);
                setError(null);
              }}
              className={cn(FIELD, "h-8 max-md:h-11")}
            >
              {schedules.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {links ? (
            <span
              role="status"
              className={cn(
                "flex h-8 shrink-0 items-center font-medium max-md:h-11",
                status === "open" ? "text-green-700" : "text-slate-600",
              )}
            >
              {STATUS_LABEL[status]}
            </span>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        ) : null}

        {!links ? (
          error ? (
            <div>
              <Button onClick={reload}>Thử lại</Button>
            </div>
          ) : (
            <Spinner />
          )
        ) : status === "undeclared" ? (
          <>
            <p>Lịch này chưa cho phép gọi từ ngoài. Thêm dòng sau vào manifest của lịch rồi lưu:</p>
            <CopyField label="Dòng cần thêm" value={EXPORT_MANIFEST_SNIPPET} />
            {schedule.manifestPath ? (
              <div>
                <Button tone="primary" onClick={() => onOpenManifest(schedule)}>
                  Mở manifest
                </Button>
              </div>
            ) : (
              <p className="text-slate-600">Lịch chưa có tệp schedule/{schedule.name}.manifest.json, hãy tạo tệp này trước.</p>
            )}
          </>
        ) : status === "undeployed" ? (
          <>
            <p>Manifest đã khai báo nhưng máy chủ chưa chạy bản này. Triển khai xong mới mở được link.</p>
            <div>
              <Button tone="primary" disabled={busy} onClick={() => void deploy()}>
                {busy ? "Đang triển khai" : "Triển khai"}
              </Button>
            </div>
          </>
        ) : status !== "open" || !info?.url || !info.key ? (
          <>
            <p>
              {status === "off"
                ? "Link đang tắt, mọi lượt gọi bị từ chối. Mở lại thì link và khóa cũ dùng được tiếp."
                : "Mở để tạo link và khóa. Ai có cả hai đều chạy được lịch này."}
            </p>
            <div>
              <Button tone="primary" disabled={busy} onClick={() => void change("enable")}>
                {status === "off" ? "Mở lại API" : "Mở API"}
              </Button>
            </div>
          </>
        ) : (
          <OpenLink
            key={`${schedule.name}:${info.key}`}
            schedule={schedule}
            info={{ ...info, url: info.url, key: info.key }}
            busy={busy}
            onDisable={() => void change("disable")}
            onRotate={() => void change("rotate")}
            onCalled={() => void load().catch(() => undefined)}
          />
        )}
      </div>
    </Dialog>
  );
}

function OpenLink({
  schedule,
  info,
  busy,
  onDisable,
  onRotate,
  onCalled,
}: {
  schedule: ScheduleEntry;
  info: ScheduleExportInfo & { url: string; key: string };
  busy: boolean;
  onDisable(): void;
  onRotate(): void;
  onCalled(): void;
}) {
  const [language, setLanguage] = useState<"flutter" | "curl">("flutter");
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [inputText, setInputText] = useState(() => JSON.stringify(sampleExportInput(schedule), null, 2));
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportTestResult | null>(null);

  const options = { schedule: schedule.name, url: info.url, key: info.key, input: sampleExportInput(schedule) };
  const sample = language === "flutter" ? flutterExportSample(options) : curlExportSample(options);

  const test = async () => {
    setResult(null);
    setTestError(null);
    let input: unknown;
    try {
      input = JSON.parse(inputText || "{}");
    } catch {
      setTestError("Dữ liệu gửi chưa phải JSON hợp lệ.");
      return;
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      setTestError("Dữ liệu gửi phải là một đối tượng JSON.");
      return;
    }
    setTesting(true);
    try {
      setResult(await callExportLink(info, input as Record<string, unknown>));
      onCalled();
    } catch (err) {
      setTestError(
        err instanceof Error && err.name === "TimeoutError"
          ? "Quá 40 giây chưa có kết quả."
          : "Không gọi được máy chủ. Kiểm tra mạng rồi thử lại.",
      );
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      {schedule.manifest?.export ? null : (
        <p className="text-amber-700">Manifest hiện tại đã bỏ export. Link sẽ ngừng khi bạn triển khai bản này.</p>
      )}
      <CopyField label="Link" value={info.url} />
      <CopyField label="Khóa" value={info.key} />
      <p className="text-xs text-slate-600">
        Tối đa {info.rateLimitPerMinute} lượt mỗi phút. Khóa nằm trong ứng dụng phát hành có thể bị lấy ra, chỉ dùng
        với dữ liệu không nhạy cảm.
      </p>

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-base font-semibold">Mã mẫu</h3>
          <select
            aria-label="Ngôn ngữ mã mẫu"
            value={language}
            onChange={(e) => setLanguage(e.target.value as "flutter" | "curl")}
            className="h-8 rounded-lg border border-[var(--os-line)] bg-white px-2 text-[13px] max-md:h-11"
          >
            <option value="flutter">Flutter</option>
            <option value="curl">curl</option>
          </select>
          <CopyButton text={sample} label="Sao chép mã" tone="primary" />
        </div>
        <pre
          tabIndex={0}
          aria-label="Mã mẫu"
          className="os-scroll max-h-56 overflow-auto rounded-lg border border-[var(--os-line-soft)] bg-slate-50 p-3 font-mono text-xs"
        >
          {sample}
        </pre>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-base font-semibold">Gọi thử</h3>
        <p className="text-xs text-slate-600">Lịch chạy thật trên máy chủ và có thể ghi dữ liệu.</p>
        <textarea
          aria-label="Dữ liệu gửi (JSON)"
          rows={4}
          spellCheck={false}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          className={cn(FIELD, "resize-y py-2 font-mono text-xs")}
        />
        <div>
          <Button disabled={testing} onClick={() => void test()}>
            {testing ? "Đang gọi" : "Gọi thử"}
          </Button>
        </div>
        <div aria-live="polite" className="flex flex-col gap-2">
          {testError ? <p className="text-red-700">{testError}</p> : null}
          {result ? (
            <>
              <p className={result.ok ? "text-green-700" : "text-red-700"}>
                {result.ok ? "Thành công" : "Bị từ chối hoặc lỗi"} (HTTP {result.status},{" "}
                {(result.durationMs / 1000).toFixed(1).replace(".", ",")} giây)
              </p>
              <pre className="os-scroll max-h-40 overflow-auto rounded-lg border border-[var(--os-line-soft)] bg-slate-50 p-3 font-mono text-xs">
                {result.body}
              </pre>
            </>
          ) : null}
        </div>
        <p className="text-xs text-slate-600">
          Đã gọi {info.callCount} lượt, {info.errorCount} lỗi.
          {info.lastError ? ` Lỗi gần nhất: ${info.lastError}` : ""}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--os-line-soft)] pt-3">
        {confirmRotate ? (
          <>
            <p className="w-full">Khóa cũ ngừng ngay. Ứng dụng đã phát hành phải cập nhật khóa mới mới gọi được.</p>
            <Button tone="danger" disabled={busy} onClick={onRotate}>
              Đổi khóa
            </Button>
            <Button disabled={busy} onClick={() => setConfirmRotate(false)}>
              Giữ khóa cũ
            </Button>
          </>
        ) : (
          <>
            <Button disabled={busy} onClick={onDisable}>
              Tắt API
            </Button>
            <Button disabled={busy} onClick={() => setConfirmRotate(true)}>
              Đổi khóa
            </Button>
          </>
        )}
      </div>
    </>
  );
}
