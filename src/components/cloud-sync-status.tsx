"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  getCloudStorageStatus,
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
 * Displays local-first cloud synchronization state with retry and conflict detail controls.
 */
export function CloudSyncStatusBadge({ userId, className, placement = "bottom" }: CloudSyncStatusBadgeProps) {
  const [status, setStatus] = useState<CloudStorageStatus>(() => getCloudStorageStatus(userId));
  const [conflicts, setConflicts] = useState<SyncOperation[]>([]);
  const [showDetails, setShowDetails] = useState(false);
  const [retrying, setRetrying] = useState(false);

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

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await retryUserSyncQueue(userId);
    } finally {
      setRetrying(false);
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
    <div className={cn("relative inline-flex items-center gap-2 text-[11px] text-[var(--os-fg)]", className)}>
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
          className="rounded border border-rose-500/40 px-1.5 py-0.5 text-[10px] text-rose-700 hover:bg-rose-50"
        >
          Xem chi tiết
        </button>
      ) : null}

      {showDetails && conflicts.length > 0 ? (
        <div
          className={cn(
            "absolute right-0 z-[9700] w-72 rounded border border-[var(--os-line)] bg-[var(--os-card-bg)] p-2 shadow-lg",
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
          <ul className="space-y-1 text-[10px]">
            {conflicts.map((op) => (
              <li key={op.id} className="rounded border border-[var(--os-line-soft)] p-1.5">
                <div className="truncate font-medium">{op.path}</div>
                <div className="text-[var(--os-muted)]">{op.lastError || "Có thay đổi từ thiết bị khác."}</div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
