"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  getCloudStorageStatus,
  resolveSyncConflict,
  retryUserSyncQueue,
  subscribeCloudStorageStatus,
  type CloudStorageStatus,
} from "@/lib/supabase-storage";
import { getSyncQueueSnapshot, subscribeSyncQueue, type SyncOperation } from "@/lib/sync-queue";

export interface CloudSyncStatusBadgeProps {
  userId: string;
  className?: string;
  placement?: "top" | "bottom";
}

/**
 * Displays local-first cloud synchronization state with retry and conflict resolution controls.
 */
export function CloudSyncStatusBadge({ userId, className, placement = "bottom" }: CloudSyncStatusBadgeProps) {
  const [status, setStatus] = useState<CloudStorageStatus>(() => getCloudStorageStatus(userId));
  const [conflicts, setConflicts] = useState<SyncOperation[]>([]);
  const [showDetails, setShowDetails] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [errorByOp, setErrorByOp] = useState<Record<string, string>>({});
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const update = () => {
      setStatus(getCloudStorageStatus(userId));
      const snap = getSyncQueueSnapshot(userId);
      setConflicts(snap.operations.filter((op) => op.status === "conflict"));
    };
    update();
    const unsub1 = subscribeCloudStorageStatus(update);
    const unsub2 = subscribeSyncQueue(update);
    return () => {
      unsub1();
      unsub2();
    };
  }, [userId]);

  useEffect(() => {
    if (!showDetails) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowDetails(false);
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowDetails(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [showDetails]);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await retryUserSyncQueue(userId);
    } finally {
      setRetrying(false);
    }
  };

  const handleResolve = async (opId: string, resolution: "keep-local" | "use-cloud") => {
    if (resolvingId) return;
    setResolvingId(opId);
    setErrorByOp((prev) => {
      if (!(opId in prev)) return prev;
      const next = { ...prev };
      delete next[opId];
      return next;
    });
    try {
      const result = await resolveSyncConflict(userId, opId, resolution);
      if (!result.ok) {
        setErrorByOp((prev) => ({ ...prev, [opId]: result.error || "Không thể xử lý xung đột." }));
      }
    } finally {
      setResolvingId(null);
    }
  };

  let dotClass = "bg-slate-400";
  let label = "Đã đồng bộ";

  if (status.state === "offline") {
    dotClass = "bg-slate-400";
    label = "Ngoại tuyến — Đã lưu trên thiết bị";
  } else if (status.state === "conflict" && status.conflictCount > 0) {
    dotClass = "bg-rose-500";
    label = `${status.conflictCount} tệp xung đột`;
  } else if (status.state === "error" && status.failedCount > 0) {
    dotClass = "bg-amber-500";
    label = `${status.failedCount} tệp chưa đồng bộ`;
  } else if (status.state === "syncing") {
    dotClass = "bg-sky-500";
    label = status.pendingCount > 0 ? `Đang đồng bộ ${status.pendingCount} tệp` : "Đang đồng bộ";
  } else if (status.state === "synced") {
    dotClass = "bg-emerald-500";
    label = "Đã đồng bộ";
  } else if (status.state === "local-only") {
    dotClass = "bg-slate-400";
    label = "Đã lưu trên thiết bị";
  }

  return (
    <div ref={containerRef} className={cn("relative inline-flex items-center gap-2 text-[11px] text-[var(--os-fg)]", className)}>
      <span className={cn("inline-block size-2 rounded-full", dotClass)} aria-hidden />
      <span>{label}</span>

      {status.state === "error" && status.failedCount > 0 ? (
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={retrying}
          className="inline-flex items-center gap-1 rounded border border-[var(--os-line)] px-1.5 py-0.5 text-[10px] hover:bg-[var(--os-hover)] disabled:opacity-50"
        >
          <RefreshCw className={cn("size-2.5", retrying && "animate-spin")} aria-hidden />
          <span>Thử lại</span>
        </button>
      ) : null}

      {status.state === "conflict" && conflicts.length > 0 ? (
        <button
          type="button"
          onClick={() => setShowDetails((prev) => !prev)}
          className="rounded border border-[var(--os-red)] px-1.5 py-0.5 text-[10px] text-[var(--os-red)] hover:bg-[var(--os-hover)]"
        >
          Xem chi tiết
        </button>
      ) : null}

      {showDetails && conflicts.length > 0 ? (
        <div
          className={cn(
            "absolute right-0 z-[9700] w-80 rounded border border-[var(--os-line)] bg-[var(--os-surface-strong)] backdrop-blur-xl p-2.5 text-[var(--os-fg)] shadow-lg",
            placement === "top" ? "bottom-full mb-1.5" : "top-full mt-1",
          )}
        >
          <div className="mb-1.5 flex items-center justify-between border-b border-[var(--os-line-soft)] pb-1">
            <span className="font-semibold">Tệp bị xung đột</span>
            <button
              type="button"
              onClick={() => setShowDetails(false)}
              className="text-[10px] text-[var(--os-muted)] hover:text-[var(--os-fg)]"
            >
              Đóng
            </button>
          </div>
          <p className="mb-2 text-[10px] text-[var(--os-muted)]">
            Khi dùng bản trên đám mây, bản trên máy sẽ được sao lưu vào ~/Documents.
          </p>
          <ul className="space-y-2 text-[10px]">
            {conflicts.map((op) => {
              const busy = resolvingId === op.id;
              const disabled = resolvingId !== null;
              const opError = errorByOp[op.id];
              return (
                <li key={op.id} className="rounded border border-[var(--os-line-soft)] bg-[var(--os-surface)] p-2">
                  <div className="truncate font-medium">{op.path}</div>
                  <div className="mt-0.5 text-[var(--os-muted)]">{op.lastError || "Có thay đổi từ thiết bị khác."}</div>
                  {opError ? (
                    <div className="mt-1 text-[var(--os-red)]">{opError}</div>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => void handleResolve(op.id, "keep-local")}
                      className="rounded border border-[var(--os-accent)] px-2 py-0.5 text-[10px] text-[var(--os-accent)] hover:bg-[var(--os-hover)] disabled:opacity-50"
                    >
                      {busy ? "Đang xử lý..." : "Giữ bản trên máy"}
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => void handleResolve(op.id, "use-cloud")}
                      className="rounded border border-[var(--os-line)] px-2 py-0.5 text-[10px] text-[var(--os-fg)] hover:bg-[var(--os-hover)] disabled:opacity-50"
                    >
                      {busy ? "Đang xử lý..." : "Dùng bản trên đám mây"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
