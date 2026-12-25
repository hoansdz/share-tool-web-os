"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, Trash2, Plus } from "lucide-react";

interface CloudFileItem {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  updatedAt: string;
}

interface CloudKvItem {
  key: string;
  value: string;
  value_type: "string" | "int" | "double" | "bool";
  size_bytes: number;
  updated_at: string;
}

interface CloudUsage {
  appId: string;
  fileBytes: number;
  kvBytes: number;
  usedBytes: number;
  quotaBytes: number;
}

interface CacheEntryMeta {
  key: string;
  sizeBytes: number;
  ttlSeconds: number;
  expiresAt: string;
}

interface CacheUsage {
  projectId: string;
  usedBytes: number;
  quotaBytes: number;
}

type ResourceTab = "files" | "variables" | "cache" | "usage";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface StudioResourcesPanelProps {
  projectId: string;
}

export function StudioResourcesPanel({ projectId }: StudioResourcesPanelProps) {
  const [tab, setTab] = useState<ResourceTab>("files");
  const [files, setFiles] = useState<CloudFileItem[]>([]);
  const [kvItems, setKvItems] = useState<CloudKvItem[]>([]);
  const [cacheItems, setCacheItems] = useState<CacheEntryMeta[]>([]);
  const [cacheUsage, setCacheUsage] = useState<CacheUsage | null>(null);
  const [usage, setUsage] = useState<CloudUsage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<{ path: string; content: string } | null>(null);

  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const [newType, setNewType] = useState<"string" | "int" | "double" | "bool">("string");

  // Clear project-scoped resources immediately when switching projects.
  useEffect(() => {
    setFiles([]);
    setKvItems([]);
    setCacheItems([]);
    setCacheUsage(null);
    setUsage(null);
    setPreviewText(null);
    setError(null);
  }, [projectId]);

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const encoded = encodeURIComponent(projectId);
      const [filesRes, kvRes, usageRes, cacheRes, cacheUsageRes] = await Promise.all([
        fetch(`/api/cloud/files/list?appId=${encoded}`),
        fetch(`/api/cloud/kv/keys?appId=${encoded}`),
        fetch(`/api/cloud/usage?appId=${encoded}`),
        fetch(`/api/scheduler/v1/cache?projectId=${encoded}`).catch(() => null),
        fetch(`/api/scheduler/v1/cache/usage?projectId=${encoded}`).catch(() => null),
      ]);
      if (!filesRes.ok || !kvRes.ok || !usageRes.ok) {
        const failed = !filesRes.ok ? filesRes : !kvRes.ok ? kvRes : usageRes;
        const payload = await failed.json().catch(() => null);
        throw new Error(payload?.error || `HTTP ${failed.status}`);
      }
      setFiles((await filesRes.json()) as CloudFileItem[]);
      setKvItems((await kvRes.json()) as CloudKvItem[]);
      setUsage((await usageRes.json()) as CloudUsage);
      if (cacheRes && cacheRes.ok) {
        const list = (await cacheRes.json()) as CacheEntryMeta[];
        setCacheItems(Array.isArray(list) ? list : []);
      } else {
        setCacheItems([]);
      }
      if (cacheUsageRes && cacheUsageRes.ok) {
        setCacheUsage((await cacheUsageRes.json()) as CacheUsage);
      } else {
        setCacheUsage(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể tải tài nguyên Cloud.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const handleDeleteCacheKey = async (key?: string) => {
    try {
      const qs = new URLSearchParams({ projectId });
      if (key) qs.set("key", key);
      const res = await fetch(`/api/scheduler/v1/cache?${qs.toString()}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể xóa cache.");
    }
  };

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleDeleteFile = async (path: string) => {
    try {
      const res = await fetch(
        `/api/cloud/files?appId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (previewText?.path === path) setPreviewText(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể xóa tệp.");
    }
  };

  const handlePreviewFile = async (path: string) => {
    try {
      const res = await fetch(
        `/api/cloud/files?appId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}&encoding=utf8`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { content?: string };
      setPreviewText({ path, content: data.content ?? "" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể đọc tệp.");
    }
  };

  const handleSaveKv = async () => {
    if (!newKey.trim()) return;
    try {
      const res = await fetch("/api/cloud/kv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: projectId,
          key: newKey.trim(),
          value: newValue,
          valueType: newType,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setNewKey("");
      setNewValue("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể lưu biến.");
    }
  };

  const handleDeleteKv = async (key: string) => {
    try {
      const res = await fetch(
        `/api/cloud/kv?appId=${encodeURIComponent(projectId)}&key=${encodeURIComponent(key)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể xóa biến.");
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-3 text-xs text-foreground">
      <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
        <div className="flex items-center gap-1">
          {(["files", "variables", "cache", "usage"] as ResourceTab[]).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded px-2.5 py-1 font-medium transition ${
                tab === id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted"
              }`}
            >
              {id === "files"
                ? "Cloud Storage"
                : id === "variables"
                  ? "Cloud Variables"
                  : id === "cache"
                    ? "Cache"
                    : "Storage Usage"}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-muted disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Làm mới</span>
        </button>
      </div>

      {error && (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-destructive">
          {error}
        </div>
      )}

      {tab === "files" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 os-scroll overflow-auto">
          {files.length === 0 && !loading && !error && (
            <div className="py-6 text-center text-muted-foreground">Chưa có tệp nào trên Cloud Storage.</div>
          )}
          {files.map((item) => (
            <div
              key={item.path}
              className="flex items-center justify-between gap-2 rounded border border-border bg-background/60 px-2.5 py-1.5"
            >
              <button
                type="button"
                className="truncate text-left font-medium hover:underline"
                onClick={() => !item.isDir && void handlePreviewFile(item.path)}
              >
                {item.path}
              </button>
              <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
                <span>{item.isDir ? "Thư mục" : formatBytes(item.size)}</span>
                {!item.isDir && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteFile(item.path)}
                    className="rounded p-1 hover:bg-destructive/10 hover:text-destructive"
                    title="Xóa tệp"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {previewText && (
            <div className="mt-2 rounded border border-border bg-muted/40 p-2">
              <div className="mb-1 font-medium">{previewText.path}</div>
              <pre className="max-h-40 os-scroll overflow-auto whitespace-pre-wrap font-mono text-[11px]">
                {previewText.content}
              </pre>
            </div>
          )}
        </div>
      )}

      {tab === "variables" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 os-scroll overflow-auto">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              placeholder="Tên khóa"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              className="min-w-28 flex-1 rounded border border-border bg-background px-2 py-1"
            />
            <input
              type="text"
              placeholder="Giá trị"
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              className="min-w-28 flex-1 rounded border border-border bg-background px-2 py-1"
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as "string" | "int" | "double" | "bool")}
              className="rounded border border-border bg-background px-2 py-1"
            >
              <option value="string">string</option>
              <option value="int">int</option>
              <option value="double">double</option>
              <option value="bool">bool</option>
            </select>
            <button
              type="button"
              onClick={() => void handleSaveKv()}
              className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-primary-foreground"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Lưu</span>
            </button>
          </div>
          {kvItems.length === 0 && !loading && !error && (
            <div className="py-6 text-center text-muted-foreground">Chưa có biến Cloud nào.</div>
          )}
          {kvItems.map((kv) => (
            <div
              key={kv.key}
              className="flex items-center justify-between gap-2 rounded border border-border bg-background/60 px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="font-medium">{kv.key}</div>
                <div className="truncate text-muted-foreground">
                  {kv.value} ({kv.value_type})
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleDeleteKv(kv.key)}
                className="rounded p-1 hover:bg-destructive/10 hover:text-destructive"
                title="Xóa biến"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "cache" && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 os-scroll overflow-auto">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>
              {cacheUsage
                ? `${formatBytes(cacheUsage.usedBytes)} / ${formatBytes(cacheUsage.quotaBytes)}`
                : "Chưa kết nối dịch vụ cache"}
            </span>
            {cacheItems.length > 0 && (
              <button
                type="button"
                onClick={() => void handleDeleteCacheKey()}
                className="rounded border border-border px-2 py-0.5 hover:bg-destructive/10 hover:text-destructive"
              >
                Xóa tất cả
              </button>
            )}
          </div>
          {cacheItems.length === 0 && !loading && (
            <div className="py-6 text-center text-muted-foreground">Chưa có khóa cache nào.</div>
          )}
          {cacheItems.map((entry) => (
            <div
              key={entry.key}
              className="flex items-center justify-between gap-2 rounded border border-border bg-background/60 px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{entry.key}</div>
                <div className="text-muted-foreground">
                  {formatBytes(entry.sizeBytes)} · TTL {entry.ttlSeconds}s
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleDeleteCacheKey(entry.key)}
                className="rounded p-1 hover:bg-destructive/10 hover:text-destructive"
                title="Xóa khóa cache"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "usage" && (
        <div className="space-y-2 py-2">
          {!usage ? (
            <div className="text-muted-foreground">Chưa có thông tin dung lượng.</div>
          ) : (
            <>
              <div className="flex justify-between">
                <span>Cloud Files</span>
                <span>{formatBytes(usage.fileBytes)}</span>
              </div>
              <div className="flex justify-between">
                <span>Cloud Variables</span>
                <span>{formatBytes(usage.kvBytes)}</span>
              </div>
              <div className="flex justify-between border-t border-border pt-2 font-medium">
                <span>Tổng đã dùng</span>
                <span>
                  {formatBytes(usage.usedBytes)} / {formatBytes(usage.quotaBytes)}
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
