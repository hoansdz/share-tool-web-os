export type GitProvider = "github" | "gitlab" | "gitea";

export interface GitRemoteConfig {
  provider: GitProvider;
  baseUrl?: string;
  repo: string;
  branch: string;
  subPath: string;
  token: string;
}

export interface GitCommitEntry {
  sha: string;
  fullSha: string;
  message: string;
  author: string;
  date: string;
}

export type GitFileStatusKind = "added" | "modified" | "deleted" | "unchanged";

export interface GitFileStatus {
  path: string;
  status: GitFileStatusKind;
  localContent?: string;
  remoteContent?: string;
}

export interface GitOmittedFile {
  path: string;
  reason: "too-many" | "too-large" | "total-limit" | "binary";
}

export interface GitPullResult {
  headSha: string;
  files: Record<string, string>;
  /** Files that exist in the repository but were not downloaded. */
  omitted?: GitOmittedFile[];
  /** The repository listing itself was cut short. */
  truncated?: boolean;
}

const OMITTED_REASONS: Record<GitOmittedFile["reason"], string> = {
  "too-many": "vượt giới hạn 60 tệp",
  "too-large": "lớn hơn 128 KB",
  "total-limit": "vượt tổng 1 MB",
  binary: "không phải văn bản",
};

/** Tells the user which repository files are not part of the comparison. */
export function describeOmitted(result: GitPullResult): string {
  const parts: string[] = [];
  const omitted = result.omitted ?? [];
  if (omitted.length > 0) {
    const shown = omitted.slice(0, 3).map((item) => `${item.path} (${OMITTED_REASONS[item.reason]})`);
    const rest = omitted.length - shown.length;
    parts.push(`Bỏ qua ${omitted.length} tệp: ${shown.join(", ")}${rest > 0 ? ` và ${rest} tệp khác` : ""}.`);
  }
  if (result.truncated) parts.push("Kho quá lớn nên danh sách tệp chưa đầy đủ; hãy chọn Thư mục con.");
  return parts.join(" ");
}

const META_STORAGE_PREFIX = "webos.studio.git-remote.v1:";

/**
 * Persists only non-secret repository coordinates per project (provider, repo,
 * branch, subPath). Personal access tokens stay in memory only for the session.
 */
export function loadGitRemoteMeta(appId: string): Omit<GitRemoteConfig, "token"> {
  const fallback: Omit<GitRemoteConfig, "token"> = {
    provider: "github",
    baseUrl: "",
    repo: "",
    branch: "main",
    subPath: "",
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(`${META_STORAGE_PREFIX}${appId}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Omit<GitRemoteConfig, "token">>;
    return {
      provider: parsed.provider === "gitlab" || parsed.provider === "gitea" ? parsed.provider : "github",
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
      repo: typeof parsed.repo === "string" ? parsed.repo : "",
      branch: typeof parsed.branch === "string" && parsed.branch ? parsed.branch : "main",
      subPath: typeof parsed.subPath === "string" ? parsed.subPath : "",
    };
  } catch {
    return fallback;
  }
}

export function saveGitRemoteMeta(appId: string, config: Omit<GitRemoteConfig, "token">): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${META_STORAGE_PREFIX}${appId}`,
      JSON.stringify({
        provider: config.provider,
        baseUrl: config.baseUrl ?? "",
        repo: config.repo,
        branch: config.branch,
        subPath: config.subPath,
      }),
    );
  } catch {
    /* ignore storage errors */
  }
}

export function compareLocalAndRemote(
  localFiles: Record<string, string>,
  remoteFiles: Record<string, string>,
  omittedPaths: readonly string[] = [],
): GitFileStatus[] {
  // An omitted file exists remotely with unknown content: calling it "added"
  // would push over it without the user ever seeing the remote version.
  const omitted = new Set(omittedPaths);
  const allPaths = Array.from(new Set([...Object.keys(localFiles), ...Object.keys(remoteFiles)]))
    .filter((path) => !omitted.has(path))
    .sort();
  return allPaths.map((path) => {
    const hasLocal = Object.prototype.hasOwnProperty.call(localFiles, path);
    const hasRemote = Object.prototype.hasOwnProperty.call(remoteFiles, path);
    if (hasLocal && !hasRemote) {
      return { path, status: "added", localContent: localFiles[path] };
    }
    if (!hasLocal && hasRemote) {
      return { path, status: "deleted", remoteContent: remoteFiles[path] };
    }
    if (localFiles[path] !== remoteFiles[path]) {
      return { path, status: "modified", localContent: localFiles[path], remoteContent: remoteFiles[path] };
    }
    return { path, status: "unchanged", localContent: localFiles[path], remoteContent: remoteFiles[path] };
  });
}

async function callGitProxy<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/git/remote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // A proxy or server failure may answer with an HTML page.
  const data = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: string } & T) | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error ?? `Lỗi kết nối Git (HTTP ${res.status})`);
  }
  return data;
}

export async function pullRemoteFiles(config: GitRemoteConfig): Promise<GitPullResult> {
  return callGitProxy<GitPullResult>({ action: "pull", config });
}

export async function fetchRemoteLog(config: GitRemoteConfig): Promise<{ commits: GitCommitEntry[] }> {
  return callGitProxy<{ commits: GitCommitEntry[] }>({ action: "log", config });
}

export async function pushRemoteChanges(
  config: GitRemoteConfig,
  message: string,
  updates: Array<{ path: string; content: string }>,
  deletes: string[] = [],
  expectedHeadSha?: string,
): Promise<{ commitSha: string; fullSha: string }> {
  return callGitProxy<{ commitSha: string; fullSha: string }>({
    action: "push",
    config,
    message,
    updates,
    deletes,
    expectedHeadSha: expectedHeadSha || undefined,
  });
}
