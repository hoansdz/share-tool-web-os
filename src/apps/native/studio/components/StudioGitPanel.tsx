"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { ToolButton, Dialog } from "../../ui";
import {
  compareLocalAndRemote,
  describeOmitted,
  fetchRemoteLog,
  loadGitRemoteMeta,
  pullRemoteFiles,
  pushRemoteChanges,
  saveGitRemoteMeta,
  type GitCommitEntry,
  type GitFileStatus,
  type GitProvider,
  type GitRemoteConfig,
} from "../studio-git-remote";
import { StudioDiffView } from "./StudioDiffView";

interface StudioGitPanelProps {
  activeAppId: string | null;
  canWrite: boolean;
  readLocalProjectFiles(): Promise<Record<string, string>>;
  applyRemotePull(remoteFiles: Record<string, string>): Promise<void>;
  appendOutput(line: string): void;
}

const STATUS_LABELS: Record<GitFileStatus["status"], string> = {
  added: "Mới",
  modified: "Sửa",
  deleted: "Chỉ ở xa",
  unchanged: "Giống",
};

export function StudioGitPanel({
  activeAppId,
  canWrite,
  readLocalProjectFiles,
  applyRemotePull,
  appendOutput,
}: StudioGitPanelProps) {
  const [provider, setProvider] = useState<GitProvider>("github");
  const [baseUrl, setBaseUrl] = useState("");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [subPath, setSubPath] = useState("");
  const [token, setToken] = useState("");
  const [commitMessage, setCommitMessage] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [remoteFiles, setRemoteFiles] = useState<Record<string, string> | null>(null);
  const [omittedPaths, setOmittedPaths] = useState<string[]>([]);
  const [remoteHead, setRemoteHead] = useState("");
  const [remoteTruncated, setRemoteTruncated] = useState(false);
  const [localFiles, setLocalFiles] = useState<Record<string, string>>({});
  const [commits, setCommits] = useState<GitCommitEntry[]>([]);
  const [diffItem, setDiffItem] = useState<GitFileStatus | null>(null);
  const [subTab, setSubTab] = useState<"changes" | "history">("changes");

  // Results of a request started for one project must not land on another.
  const appIdRef = useRef(activeAppId);
  const tokenHostRef = useRef("");

  useEffect(() => {
    appIdRef.current = activeAppId;
    if (!activeAppId) return;
    const meta = loadGitRemoteMeta(activeAppId);
    // A token belongs to the server it was typed for.
    const host = `${meta.provider} ${meta.baseUrl ?? ""}`;
    if (tokenHostRef.current !== host) setToken("");
    tokenHostRef.current = host;
    setProvider(meta.provider);
    setBaseUrl(meta.baseUrl ?? "");
    setRepo(meta.repo);
    setBranch(meta.branch);
    setSubPath(meta.subPath);
    setRemoteFiles(null);
    setCommits([]);
    setDiffItem(null);
    setError(null);
    setNotice(null);
  }, [activeAppId]);

  // A comparison only holds for the repository it was made against.
  useEffect(() => {
    setRemoteFiles(null);
    setOmittedPaths([]);
  }, [provider, baseUrl, repo, branch, subPath]);

  const buildConfig = useCallback((): GitRemoteConfig | null => {
    const trimmedRepo = repo.trim();
    const trimmedBranch = branch.trim() || "main";
    if (!trimmedRepo) {
      setError("Hãy nhập tên kho theo dạng chu-so-huu/ten-kho.");
      return null;
    }
    const cfg: GitRemoteConfig = {
      provider,
      baseUrl: provider === "github" ? undefined : baseUrl.trim() || undefined,
      repo: trimmedRepo,
      branch: trimmedBranch,
      subPath: subPath.trim(),
      token: token.trim(),
    };
    tokenHostRef.current = `${cfg.provider} ${cfg.baseUrl ?? ""}`;
    if (activeAppId) {
      saveGitRemoteMeta(activeAppId, {
        provider: cfg.provider,
        baseUrl: cfg.baseUrl ?? "",
        repo: cfg.repo,
        branch: cfg.branch,
        subPath: cfg.subPath,
      });
    }
    return cfg;
  }, [activeAppId, baseUrl, branch, provider, repo, subPath, token]);

  const statuses = useMemo(
    () => (remoteFiles ? compareLocalAndRemote(localFiles, remoteFiles, omittedPaths) : []),
    [localFiles, omittedPaths, remoteFiles],
  );
  const changedStatuses = useMemo(
    () => statuses.filter((item) => item.status !== "unchanged"),
    [statuses],
  );

  const handleCheckRemote = useCallback(async () => {
    const cfg = buildConfig();
    if (!cfg) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const [local, remote] = await Promise.all([readLocalProjectFiles(), pullRemoteFiles(cfg)]);
      if (appIdRef.current !== activeAppId) return;
      setLocalFiles(local);
      setRemoteFiles(remote.files);
      setOmittedPaths((remote.omitted ?? []).map((item) => item.path));
      setRemoteHead(remote.headSha);
      setRemoteTruncated(Boolean(remote.truncated));
      setNotice(
        `Đã đối chiếu với ${cfg.repo}@${cfg.branch} (${Object.keys(remote.files).length} tệp). ${describeOmitted(remote)}`.trim(),
      );
      appendOutput(`Git: đã đối chiếu ${cfg.repo}@${cfg.branch}`);
    } catch (cause) {
      if (appIdRef.current === activeAppId) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [activeAppId, appendOutput, buildConfig, readLocalProjectFiles]);

  const handlePull = useCallback(async () => {
    if (!canWrite) {
      setError("Tài khoản hiện tại chỉ có quyền xem, không thể kéo tệp về.");
      return;
    }
    const cfg = buildConfig();
    if (!cfg) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const remote = await pullRemoteFiles(cfg);
      if (appIdRef.current !== activeAppId) return;
      await applyRemotePull(remote.files);
      const local = await readLocalProjectFiles();
      if (appIdRef.current !== activeAppId) return;
      setLocalFiles(local);
      setRemoteFiles(remote.files);
      setOmittedPaths((remote.omitted ?? []).map((item) => item.path));
      setRemoteHead(remote.headSha);
      setRemoteTruncated(Boolean(remote.truncated));
      setNotice(
        `Đã kéo ${Object.keys(remote.files).length} tệp từ ${cfg.repo}@${cfg.branch}. ${describeOmitted(remote)}`.trim(),
      );
      appendOutput(`Git Pull: đã cập nhật từ ${cfg.repo}@${cfg.branch}`);
    } catch (cause) {
      if (appIdRef.current === activeAppId) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [activeAppId, appendOutput, applyRemotePull, buildConfig, canWrite, readLocalProjectFiles]);

  const handlePush = useCallback(async () => {
    const cfg = buildConfig();
    if (!cfg) return;
    if (!commitMessage.trim()) {
      setError("Hãy nhập nội dung ghi chú cho lần đẩy này.");
      return;
    }
    if (!remoteFiles) {
      setError("Hãy bấm Kiểm tra trước khi đẩy thay đổi lên kho.");
      return;
    }
    if (remoteTruncated) {
      setError("Danh sách tệp của kho chưa đầy đủ nên có thể ghi đè tệp chưa thấy. Hãy chọn Thư mục con rồi Kiểm tra lại.");
      return;
    }

    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const local = await readLocalProjectFiles();
      const updates = compareLocalAndRemote(local, remoteFiles, omittedPaths)
        .filter((item) => item.status === "added" || item.status === "modified")
        .map((item) => ({ path: item.path, content: item.localContent ?? "" }));
      if (updates.length === 0) {
        setNotice("Không có tệp mới hoặc đã sửa nào để đẩy lên.");
        return;
      }
      const res = await pushRemoteChanges(cfg, commitMessage.trim(), updates, [], remoteHead);
      appendOutput(`Git Push: ${cfg.repo}@${cfg.branch} ${res.commitSha}`);
      if (appIdRef.current !== activeAppId) return;
      setRemoteHead(res.fullSha);
      setCommitMessage("");
      setLocalFiles(local);
      setRemoteFiles({ ...remoteFiles, ...Object.fromEntries(updates.map((u) => [u.path, u.content])) });
      setNotice(`Đã đẩy ${updates.length} tệp lên ${cfg.branch} (${res.commitSha || "hoàn tất"}).`);
    } catch (cause) {
      if (appIdRef.current === activeAppId) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [activeAppId, appendOutput, buildConfig, commitMessage, omittedPaths, readLocalProjectFiles, remoteFiles, remoteHead, remoteTruncated]);

  const handleLoadHistory = useCallback(async () => {
    const cfg = buildConfig();
    if (!cfg) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchRemoteLog(cfg);
      if (appIdRef.current !== activeAppId) return;
      setCommits(res.commits);
      setSubTab("history");
    } catch (cause) {
      if (appIdRef.current === activeAppId) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [activeAppId, buildConfig]);

  if (!activeAppId) {
    return (
      <p className="p-3 text-[11px] leading-relaxed text-[var(--os-muted)]">
        Hãy mở một tệp trong dự án thuộc thư mục ~/Apps để kết nối và đồng bộ với kho Git từ xa.
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2 text-[11px]">
      <div className="os-scroll min-h-0 flex-1 space-y-2 overflow-auto pr-0.5">
        <fieldset
          disabled={busy}
          className="min-w-0 space-y-1.5 rounded-md border border-[var(--os-line-soft)] bg-[var(--os-field-bg)] p-2"
        >
          <div className="flex items-center justify-between gap-1">
            <label className="text-[10px] font-medium text-[var(--os-muted)]">Nhà cung cấp</label>
            <select
              value={provider}
              onChange={(event) => setProvider(event.target.value as GitProvider)}
              aria-label="Nhà cung cấp Git"
              className="os-field rounded px-1.5 py-0.5 text-[11px]"
            >
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
              <option value="gitea">Gitea</option>
            </select>
          </div>

          {provider !== "github" ? (
            <input
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder={provider === "gitlab" ? "https://gitlab.com" : "https://git.ten-mien.com"}
              aria-label="Địa chỉ máy chủ Git"
              className="os-field w-full rounded px-2 py-1 font-mono text-[10px]"
            />
          ) : null}

          <input
            value={repo}
            onChange={(event) => setRepo(event.target.value)}
            placeholder={provider === "gitlab" ? "nhom/nhom-con/ten-kho" : "chu-so-huu/ten-kho"}
            aria-label="Tên kho Git"
            className="os-field w-full rounded px-2 py-1 font-mono text-[10px]"
          />

          <div className="grid grid-cols-2 gap-1.5">
            <input
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              placeholder="main"
              aria-label="Nhánh Git"
              className="os-field w-full rounded px-2 py-1 font-mono text-[10px]"
            />
            <input
              value={subPath}
              onChange={(event) => setSubPath(event.target.value)}
              placeholder="Thư mục con"
              aria-label="Thư mục con trong kho"
              className="os-field w-full rounded px-2 py-1 font-mono text-[10px]"
            />
          </div>

          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="Mã truy cập (chỉ giữ trong phiên)"
            aria-label="Mã truy cập Git"
            className="os-field w-full rounded px-2 py-1 font-mono text-[10px]"
          />

          <div className="flex flex-wrap gap-1 pt-0.5">
            <ToolButton disabled={busy} onClick={() => void handleCheckRemote()}>
              Kiểm tra
            </ToolButton>
            <ToolButton disabled={busy || !canWrite} onClick={() => void handlePull()}>
              Kéo về
            </ToolButton>
            <ToolButton disabled={busy} onClick={() => void handleLoadHistory()}>
              Lịch sử
            </ToolButton>
          </div>
        </fieldset>

        {error ? (
          <div className="rounded border border-[#fb7185]/40 bg-[#fff1f2] px-2 py-1.5 text-[10px] text-[#9f1239]">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="rounded border border-[#0f766e]/30 bg-[#f0fdfa] px-2 py-1.5 text-[10px] text-[#115e59]">
            {notice}
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-1 rounded bg-[var(--os-line-soft)] p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setSubTab("changes")}
            className={cn(
              "rounded py-1 font-medium",
              subTab === "changes" ? "bg-white text-[var(--os-fg)] shadow-xs" : "text-[var(--os-muted)]",
            )}
          >
            Thay đổi ({changedStatuses.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("history")}
            className={cn(
              "rounded py-1 font-medium",
              subTab === "history" ? "bg-white text-[var(--os-fg)] shadow-xs" : "text-[var(--os-muted)]",
            )}
          >
            Lịch sử ({commits.length})
          </button>
        </div>

        {subTab === "changes" ? (
          <div className="space-y-1.5">
            <input
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder="Ghi chú bản cập nhật..."
              aria-label="Ghi chú bản cập nhật Git"
              className="os-field w-full rounded px-2 py-1 text-[11px]"
            />
            <ToolButton tone="primary" disabled={busy || !remoteFiles} onClick={() => void handlePush()}>
              Đẩy thay đổi lên kho
            </ToolButton>

            {remoteFiles ? (
              changedStatuses.length === 0 ? (
                <p className="py-2 text-[10px] text-[#0f766e]">Dự án cục bộ đang khớp hoàn toàn với kho từ xa.</p>
              ) : (
                <div className="divide-y divide-[var(--os-line-soft)] rounded border border-[var(--os-line-soft)]">
                  {changedStatuses.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => setDiffItem(item)}
                      className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-[var(--os-line-soft)]"
                    >
                      <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{item.path}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded px-1.5 py-0.5 text-[9px] font-medium",
                          item.status === "added" && "bg-[#dcfce7] text-[#166534]",
                          item.status === "modified" && "bg-[#fef3c7] text-[#92400e]",
                          item.status === "deleted" && "bg-[#ffe4e6] text-[#9f1239]",
                        )}
                      >
                        {STATUS_LABELS[item.status]}
                      </span>
                    </button>
                  ))}
                </div>
              )
            ) : (
              <p className="text-[10px] text-[var(--os-muted)]">
                Nhấn Kiểm tra để so sánh dự án hiện tại với kho từ xa.
              </p>
            )}
          </div>
        ) : commits.length === 0 ? (
          <p className="py-2 text-[10px] text-[var(--os-muted)]">
            Nhấn Lịch sử để tải các bản ghi mới nhất từ kho.
          </p>
        ) : (
          <div className="divide-y divide-[var(--os-line-soft)] rounded border border-[var(--os-line-soft)]">
            {commits.map((c) => (
              <div key={c.fullSha} className="space-y-0.5 px-2 py-1.5">
                <div className="truncate text-[11px] font-medium text-[var(--os-fg)]">{c.message}</div>
                <div className="flex items-center justify-between gap-2 font-mono text-[9px] text-[var(--os-muted)]">
                  <span>{c.sha}</span>
                  <span className="truncate">{c.author}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {diffItem ? (
        <Dialog title={`So sánh Git — ${diffItem.path}`} onClose={() => setDiffItem(null)} width="max-w-3xl">
          <StudioDiffView
            beforeLabel="Kho từ xa"
            afterLabel="Dự án cục bộ"
            beforeText={diffItem.remoteContent ?? ""}
            afterText={diffItem.localContent ?? ""}
          />
          <div className="mt-3 flex justify-end">
            <ToolButton onClick={() => setDiffItem(null)}>Đóng</ToolButton>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
