"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CircleAlert, Link, RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ScheduleExportInfo, SchedulerHttpTransport } from "@/runtime/autolang/scheduler/transport/http-transport";
import { API_LINK_STATE_LABEL, formatWhen, sortApiLinks } from "./schedules-model";
import { Button, CopyField, messageOf } from "./studio/scheduler/export-link-ui";
import { Dialog, EmptyState, NATIVE_APP_CLASS, Spinner } from "./ui";

const REFRESH_MS = 30_000;

const linkId = (link: ScheduleExportInfo) => `${link.projectId}/${link.schedule}`;

interface ApiLinksPanelProps {
  transport: SchedulerHttpTransport;
  resolveAppName(projectId?: string): string;
  onBack(): void;
}

/** Every schedule that outside programs can call, across all apps. Schedules themselves are edited in App Studio. */
export function ApiLinksPanel({ transport, resolveAppName, onBack }: ApiLinksPanelProps) {
  const [links, setLinks] = useState<ScheduleExportInfo[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; text: string } | null>(null);
  const [rotating, setRotating] = useState<ScheduleExportInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Only the newest answer counts, so a slow reload cannot undo a change made meanwhile.
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const list = await transport.listExports();
      if (request !== requestRef.current) return;
      setLinks(list);
      setLoadError(null);
      setNow(Date.now());
    } catch (err) {
      if (request === requestRef.current) setLoadError(messageOf(err, "Không tải được danh sách link API."));
    }
  }, [transport]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      requestRef.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  const reload = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const change = async (action: "enable" | "disable" | "rotate", link: ScheduleExportInfo) => {
    const id = linkId(link);
    setBusyId(id);
    setActionError(null);
    try {
      const next = await transport.changeExport(action, link.projectId, link.schedule);
      requestRef.current++;
      setLinks((list) => (list ?? []).map((item) => (linkId(item) === id ? next : item)));
    } catch (err) {
      setActionError({ id, text: messageOf(err, "Thao tác không thành công.") });
    } finally {
      setBusyId(null);
    }
  };

  const sorted = useMemo(() => sortApiLinks(links ?? [], resolveAppName), [links, resolveAppName]);

  return (
    <div className={cn(NATIVE_APP_CLASS, "text-[13px] text-[var(--os-fg)]")}>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--os-line-soft)] px-3 py-2">
        <Button onClick={onBack}>
          <ArrowLeft className="mr-1.5 size-4" aria-hidden />
          Lịch chạy
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">Link API</h2>
        <Button disabled={refreshing} onClick={() => void reload()}>
          <RefreshCw className={cn("mr-1.5 size-4", refreshing && "animate-spin")} aria-hidden />
          Tải lại
        </Button>
      </div>

      <div className="os-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {loadError && links ? (
          <p role="alert" className="mb-3 text-red-700">
            Chưa cập nhật được: {loadError}
          </p>
        ) : null}

        {!links ? (
          loadError ? (
            <EmptyState
              icon={<CircleAlert className="size-5 text-red-700" aria-hidden />}
              title="Chưa tải được link API"
              hint={loadError}
              action={<Button onClick={() => void reload()}>Thử lại</Button>}
            />
          ) : (
            <Spinner label="Đang tải link API" />
          )
        ) : sorted.length === 0 ? (
          <EmptyState
            icon={<Link className="size-5" aria-hidden />}
            title="Chưa có lịch nào cho gọi từ ngoài"
            hint="Trong App Studio, mở dự án rồi chọn Lấy link API trong menu ba chấm."
          />
        ) : (
          <ul className="mx-auto flex max-w-3xl flex-col gap-3">
            {sorted.map((link) => {
              const id = linkId(link);
              return (
                <ApiLinkCard
                  key={id}
                  link={link}
                  appName={resolveAppName(link.projectId)}
                  now={now}
                  busy={busyId !== null}
                  error={actionError?.id === id ? actionError.text : null}
                  onEnable={() => void change("enable", link)}
                  onDisable={() => void change("disable", link)}
                  onRotate={() => setRotating(link)}
                />
              );
            })}
          </ul>
        )}
      </div>

      {rotating ? (
        <Dialog
          title="Đổi khóa?"
          className="rounded-2xl"
          onClose={() => setRotating(null)}
          footer={
            <div className="flex justify-end gap-2">
              <Button onClick={() => setRotating(null)}>Giữ khóa cũ</Button>
              <Button
                tone="danger"
                onClick={() => {
                  setRotating(null);
                  void change("rotate", rotating);
                }}
              >
                Đổi khóa
              </Button>
            </div>
          }
        >
          <p className="text-sm">
            Khóa cũ của {rotating.schedule} ({resolveAppName(rotating.projectId)}) ngừng ngay. Ứng dụng đã phát hành
            phải cập nhật khóa mới mới gọi được.
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}

function ApiLinkCard({
  link,
  appName,
  now,
  busy,
  error,
  onEnable,
  onDisable,
  onRotate,
}: {
  link: ScheduleExportInfo;
  appName: string;
  now: number;
  busy: boolean;
  error: string | null;
  onEnable(): void;
  onDisable(): void;
  onRotate(): void;
}) {
  const open = link.state === "open";
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-[var(--os-line)] bg-white p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-semibold">{link.schedule}</h3>
          <p className="break-words text-xs text-slate-600">
            {appName}
            {link.description ? ` · ${link.description}` : ""}
          </p>
        </div>
        <span role="status" className={cn("shrink-0 font-medium", open ? "text-green-700" : "text-slate-600")}>
          {API_LINK_STATE_LABEL[link.state]}
        </span>
      </div>

      {open && link.url && link.key ? (
        <>
          <CopyField label="Link" value={link.url} />
          <CopyField label="Khóa" value={link.key} />
        </>
      ) : null}

      {link.state === "removed" ? (
        <p className="text-slate-600">Bản đang chạy không còn khai báo export nên link ngừng hoạt động.</p>
      ) : null}

      {link.state === "declared" ? (
        <p className="text-slate-600">Mở để tạo link và khóa. Ai có cả hai đều chạy được lịch này.</p>
      ) : (
        <div className="text-xs text-slate-600">
          <p>
            Đã gọi {link.callCount} lượt, {link.errorCount} lỗi. Tối đa {link.rateLimitPerMinute} lượt mỗi phút.
            {link.lastCalledAt ? ` Lần gọi cuối: ${formatWhen(link.lastCalledAt, now)}.` : ""}
          </p>
          {link.lastError ? (
            <p className="mt-1 break-words text-red-700">
              Lỗi gần nhất{link.lastErrorAt ? ` (${formatWhen(link.lastErrorAt, now)})` : ""}: {link.lastError}
            </p>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      ) : null}

      {link.state === "removed" ? null : (
        <div className="flex flex-wrap gap-2">
          {open ? (
            <>
              <Button disabled={busy} onClick={onDisable}>
                Tắt API
              </Button>
              <Button disabled={busy} onClick={onRotate}>
                Đổi khóa
              </Button>
            </>
          ) : (
            <Button disabled={busy} onClick={onEnable}>
              {link.state === "off" ? "Mở lại API" : "Mở API"}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
