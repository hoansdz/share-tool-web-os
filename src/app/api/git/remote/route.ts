import { NextResponse } from "next/server";
import { z } from "zod";
import { validateOutboundHost } from "@/lib/scheduled-tasks";
import { createClient } from "@/utils/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILES = 60;
const MAX_FILE_BYTES = 128 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;

const MAX_REL_PATH_LENGTH = 512;
const REPO_RE = /^[A-Za-z0-9_.\-]+(?:\/[A-Za-z0-9_.\-]+)+$/;
const REPO_ERROR = "Tên kho phải theo định dạng chu-so-huu/ten-kho";
const BRANCH_RE = /^[A-Za-z0-9._\-\/]+$/;

/** Only GitLab nests projects in subgroups; `.` and `..` would rewrite the API path. */
function isValidRepo(provider: string, repo: string): boolean {
  const segments = repo.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) return false;
  return provider === "gitlab" || segments.length === 2;
}

/** Any file name Git hosts accept, spaces and Vietnamese included, that stays inside the project folder. */
function isSafeRelPath(path: string): boolean {
  if (!path || path.length > MAX_REL_PATH_LENGTH) return false;
  // Lone surrogates cannot be URL-encoded.
  if (/[\\\p{Cc}\p{Cs}]/u.test(path)) return false;
  return path
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== ".." && segment.toLowerCase() !== ".git");
}

const relPathSchema = z.string().refine(isSafeRelPath, {
  error: (issue) => `Đường dẫn tệp không hợp lệ: ${JSON.stringify(String(issue.input).slice(0, 120))}`,
});

const configSchema = z.object({
  provider: z.enum(["github", "gitlab", "gitea"]),
  baseUrl: z.string().url().optional(),
  repo: z.string().max(300).regex(REPO_RE, REPO_ERROR),
  branch: z.string().min(1).max(120).regex(BRANCH_RE, "Tên nhánh không hợp lệ"),
  subPath: z.string().max(180).optional().default(""),
  token: z.string().max(300).optional().default(""),
}).refine((config) => isValidRepo(config.provider, config.repo), { message: REPO_ERROR, path: ["repo"] });

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), config: configSchema }),
  z.object({ action: z.literal("pull"), config: configSchema }),
  z.object({ action: z.literal("log"), config: configSchema }),
  z.object({
    action: z.literal("push"),
    config: configSchema,
    message: z.string().min(1).max(300),
    updates: z
      .array(
        z.object({
          path: relPathSchema,
          content: z.string(),
        }),
      )
      .max(MAX_FILES, `Mỗi lần chỉ đẩy được tối đa ${MAX_FILES} tệp`),
    deletes: z.array(relPathSchema).max(MAX_FILES).default([]),
    /** Head the user compared against; a newer commit must be reviewed before pushing over it. */
    expectedHeadSha: z.string().max(100).optional(),
  }),
]);

function normalizeSubPath(raw: string): string {
  const cleaned = raw.trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned) return "";
  if (cleaned.includes("..")) throw new Error("Thư mục con không hợp lệ.");
  return cleaned;
}

async function requireUser() {
  const client = await createClient();
  if (!client) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: "Dịch vụ xác thực chưa được cấu hình." },
        { status: 503 },
      ),
    };
  }
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { ok: false, error: "Yêu cầu đăng nhập để sử dụng kết nối Git." },
        { status: 401 },
      ),
    };
  }
  return { ok: true as const, userId: data.user.id };
}

async function resolveApiBase(config: z.infer<typeof configSchema>): Promise<string> {
  if (config.provider === "github") {
    return "https://api.github.com";
  }
  const fallback = config.provider === "gitlab" ? "https://gitlab.com" : "";
  const candidate = (config.baseUrl?.trim() || fallback).replace(/\/+$/, "");
  if (!candidate) {
    throw new Error("Cần cung cấp địa chỉ máy chủ HTTPS cho nhà cung cấp Git này.");
  }
  const parsed = new URL(candidate);
  if (parsed.protocol !== "https:") {
    throw new Error("Chỉ hỗ trợ kết nối Git qua HTTPS.");
  }
  if (parsed.hostname.replace(/\.$/, "").endsWith(".local") || !(await validateOutboundHost(parsed.origin)).ok) {
    throw new Error("Không cho phép kết nối tới địa chỉ mạng nội bộ.");
  }
  return config.provider === "gitlab" ? `${parsed.origin}/api/v4` : `${parsed.origin}/api/v1`;
}

interface RemoteEntry {
  path: string;
  size: number;
  sha: string;
}

interface OmittedFile {
  path: string;
  reason: "too-many" | "too-large" | "total-limit" | "binary";
}

const DOWNLOAD_CONCURRENCY = 6;
const TREE_PAGE_SIZE = 100;
const MAX_TREE_PAGES = 20;

/**
 * Downloads text files within the size limits. Everything left out is reported:
 * the client must not mistake an omitted file for one missing from the repo.
 */
async function collectContents(
  entries: RemoteEntry[],
  download: (entry: RemoteEntry) => Promise<{ content: string; encoding: string }>,
): Promise<{ files: Record<string, string>; omitted: OmittedFile[] }> {
  const omitted: OmittedFile[] = [];
  const planned: RemoteEntry[] = [];
  let plannedBytes = 0;
  for (const entry of entries) {
    if (entry.size > MAX_FILE_BYTES) omitted.push({ path: entry.path, reason: "too-large" });
    else if (planned.length >= MAX_FILES) omitted.push({ path: entry.path, reason: "too-many" });
    else if (plannedBytes + entry.size > MAX_TOTAL_BYTES) omitted.push({ path: entry.path, reason: "total-limit" });
    else {
      planned.push(entry);
      plannedBytes += entry.size;
    }
  }

  const files: Record<string, string> = {};
  let totalBytes = 0;
  for (let start = 0; start < planned.length; start += DOWNLOAD_CONCURRENCY) {
    const batch = planned.slice(start, start + DOWNLOAD_CONCURRENCY);
    // GitLab does not list sizes, so the limits are checked again on real bytes.
    const blobs = await Promise.all(
      batch.map((entry) => (totalBytes > MAX_TOTAL_BYTES ? Promise.resolve(null) : download(entry))),
    );
    blobs.forEach((blob, index) => {
      const { path } = batch[index];
      const bytes = blob?.encoding === "base64" ? Buffer.from(blob.content.replace(/\s+/g, ""), "base64") : null;
      if (!blob) omitted.push({ path, reason: "total-limit" });
      else if (!bytes || bytes.includes(0)) omitted.push({ path, reason: "binary" });
      else if (bytes.length > MAX_FILE_BYTES) omitted.push({ path, reason: "too-large" });
      else if (totalBytes + bytes.length > MAX_TOTAL_BYTES) omitted.push({ path, reason: "total-limit" });
      else {
        files[path] = bytes.toString("utf8");
        totalBytes += bytes.length;
      }
    });
  }
  return { files, omitted };
}

function encodeRemotePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

function encodeBase64Utf8(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

class GitHttpError extends Error {
  constructor(
    readonly status: number,
    detail: string,
  ) {
    super(`Yêu cầu kho Git thất bại: ${detail}`);
  }
}

/** Resolves to null only on 404; any other failure must not look like a new file. */
async function fetchJsonOrMissing<T>(url: string, init?: RequestInit): Promise<T | null> {
  try {
    return await fetchJson<T>(url, init);
  } catch (cause) {
    if (cause instanceof GitHttpError && cause.status === 404) return null;
    throw cause;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, cache: "no-store", redirect: "error" });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      if (body.message) detail = body.message;
      else if (body.error) detail = body.error;
    } catch {
      /* ignore parse failure */
    }
    throw new GitHttpError(res.status, detail);
  }
  return (await res.json()) as T;
}

function githubHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "webos-app-studio",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function gitlabHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "webos-app-studio",
  };
  if (token) headers["PRIVATE-TOKEN"] = token;
  return headers;
}

function giteaHeaders(token: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "webos-app-studio",
  };
  if (token) headers.Authorization = `token ${token}`;
  return headers;
}

/** Branch head on GitLab and Gitea. */
async function fetchBranchHead(projectUrl: string, branchEnc: string, headers: Record<string, string>): Promise<string> {
  const branch = await fetchJson<{ commit?: { id?: string } }>(`${projectUrl}/branches/${branchEnc}`, { headers });
  return branch.commit?.id ?? "";
}

function assertSameHead(expected: string | undefined, actual: string): void {
  if (expected && actual && expected !== actual) {
    throw new Error("Kho đã có thay đổi mới kể từ lần kiểm tra trước. Hãy bấm Kiểm tra lại trước khi đẩy.");
  }
}

async function handleGithub(payload: z.infer<typeof requestSchema>) {
  const { config } = payload;
  const api = await resolveApiBase(config);
  const headers = githubHeaders(config.token);
  const [owner, repo] = config.repo.split("/");
  const branchEnc = encodeURIComponent(config.branch);
  const subPath = normalizeSubPath(config.subPath);
  const prefix = subPath ? `${subPath}/` : "";

  if (payload.action === "log") {
    const query = subPath ? `&path=${encodeURIComponent(subPath)}` : "";
    const commits = await fetchJson<
      Array<{
        sha: string;
        commit: { message: string; author?: { name?: string; date?: string } };
      }>
    >(`${api}/repos/${owner}/${repo}/commits?sha=${branchEnc}&per_page=20${query}`, { headers });
    return {
      commits: commits.map((c) => ({
        sha: c.sha.slice(0, 7),
        fullSha: c.sha,
        message: c.commit.message.split("\n")[0],
        author: c.commit.author?.name ?? "Không rõ",
        date: c.commit.author?.date ?? "",
      })),
    };
  }

  const refData = await fetchJson<{ object: { sha: string } }>(
    `${api}/repos/${owner}/${repo}/git/ref/heads/${branchEnc}`,
    { headers },
  );
  const headSha = refData.object.sha;

  const commitData = await fetchJson<{ tree: { sha: string } }>(
    `${api}/repos/${owner}/${repo}/git/commits/${headSha}`,
    { headers },
  );

  if (payload.action === "list" || payload.action === "pull") {
    const tree = await fetchJson<{
      tree: Array<{ path: string; type: string; size?: number; sha: string }>;
      truncated?: boolean;
    }>(`${api}/repos/${owner}/${repo}/git/trees/${commitData.tree.sha}?recursive=1`, { headers });

    const blobs = tree.tree.filter((item) => item.type === "blob" && (!prefix || item.path.startsWith(prefix)));

    const fileEntries = blobs.map((item) => ({
      path: prefix ? item.path.slice(prefix.length) : item.path,
      size: item.size ?? 0,
      sha: item.sha,
    }));

    if (payload.action === "list") {
      return { headSha, files: fileEntries, truncated: Boolean(tree.truncated) };
    }

    const pulled = await collectContents(fileEntries, (entry) =>
      fetchJson(`${api}/repos/${owner}/${repo}/git/blobs/${entry.sha}`, { headers }),
    );
    return { headSha, ...pulled, truncated: Boolean(tree.truncated) };
  }

  // push
  if (!config.token) throw new Error("Cần mã truy cập (token) để đẩy thay đổi lên GitHub.");
  assertSameHead(payload.expectedHeadSha, headSha);
  const treeItems: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
  // The new tree entry replaces the old one, so an executable script must keep its mode.
  const executables = new Set<string>();
  if (payload.updates.length > 0) {
    const current = await fetchJson<{ tree?: Array<{ path: string; mode?: string }> }>(
      `${api}/repos/${owner}/${repo}/git/trees/${commitData.tree.sha}?recursive=1`,
      { headers },
    );
    for (const item of current.tree ?? []) if (item.mode === "100755") executables.add(item.path);
  }
  for (const item of payload.updates) {
    if (Buffer.byteLength(item.content, "utf8") > MAX_FILE_BYTES) {
      throw new Error(`Tệp vượt giới hạn 128 KB: ${item.path}`);
    }
    const createdBlob = await fetchJson<{ sha: string }>(`${api}/repos/${owner}/${repo}/git/blobs`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ content: encodeBase64Utf8(item.content), encoding: "base64" }),
    });
    treeItems.push({
      path: `${prefix}${item.path}`,
      mode: executables.has(`${prefix}${item.path}`) ? "100755" : "100644",
      type: "blob",
      sha: createdBlob.sha,
    });
  }
  for (const delPath of payload.deletes) {
    treeItems.push({
      path: `${prefix}${delPath}`,
      mode: "100644",
      type: "blob",
      sha: null,
    });
  }

  const newTree = await fetchJson<{ sha: string }>(`${api}/repos/${owner}/${repo}/git/trees`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ base_tree: commitData.tree.sha, tree: treeItems }),
  });

  const newCommit = await fetchJson<{ sha: string }>(`${api}/repos/${owner}/${repo}/git/commits`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: payload.message,
      tree: newTree.sha,
      parents: [headSha],
    }),
  });

  await fetchJson(`${api}/repos/${owner}/${repo}/git/refs/heads/${branchEnc}`, {
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });

  return { commitSha: newCommit.sha.slice(0, 7), fullSha: newCommit.sha };
}

async function handleGitlab(payload: z.infer<typeof requestSchema>) {
  const { config } = payload;
  const api = await resolveApiBase(config);
  const headers = gitlabHeaders(config.token);
  const projectEnc = encodeURIComponent(config.repo);
  const repositoryUrl = `${api}/projects/${projectEnc}/repository`;
  const branchEnc = encodeURIComponent(config.branch);
  const subPath = normalizeSubPath(config.subPath);
  const prefix = subPath ? `${subPath}/` : "";

  if (payload.action === "log") {
    const query = subPath ? `&path=${encodeURIComponent(subPath)}` : "";
    const commits = await fetchJson<
      Array<{ id: string; short_id: string; title: string; author_name?: string; committed_date?: string }>
    >(`${api}/projects/${projectEnc}/repository/commits?ref_name=${branchEnc}&per_page=20${query}`, { headers });
    return {
      commits: commits.map((c) => ({
        sha: c.short_id,
        fullSha: c.id,
        message: c.title,
        author: c.author_name ?? "Không rõ",
        date: c.committed_date ?? "",
      })),
    };
  }

  if (payload.action === "list" || payload.action === "pull") {
    const query = subPath ? `&path=${encodeURIComponent(subPath)}` : "";
    // Read before the files: a commit landing in between is then reported on push.
    const headSha = payload.action === "pull" ? await fetchBranchHead(repositoryUrl, branchEnc, headers) : "";
    const tree: Array<{ path: string; type: string; id: string }> = [];
    let truncated = true;
    for (let page = 1; page <= MAX_TREE_PAGES; page += 1) {
      const rows = await fetchJson<typeof tree>(
        `${api}/projects/${projectEnc}/repository/tree?ref=${branchEnc}&recursive=true&per_page=${TREE_PAGE_SIZE}&page=${page}${query}`,
        { headers },
      );
      tree.push(...rows);
      if (rows.length < TREE_PAGE_SIZE) {
        truncated = false;
        break;
      }
    }
    const blobs = tree.filter((item) => item.type === "blob");
    const entries = blobs.map((item) => ({
      path: prefix && item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path,
      size: 0,
      sha: item.id,
    }));
    if (payload.action === "list") {
      return { headSha: "", files: entries, truncated };
    }
    const pulled = await collectContents(entries, (entry) =>
      fetchJson(`${api}/projects/${projectEnc}/repository/files/${encodeURIComponent(prefix + entry.path)}?ref=${branchEnc}`, {
        headers,
      }),
    );
    return { headSha, ...pulled, truncated };
  }

  if (!config.token) throw new Error("Cần mã truy cập (token) để đẩy thay đổi lên GitLab.");
  if (payload.expectedHeadSha) {
    assertSameHead(payload.expectedHeadSha, await fetchBranchHead(repositoryUrl, branchEnc, headers));
  }
  const actions: Array<{ action: string; file_path: string; content?: string; encoding?: string }> = [];
  for (const item of payload.updates) {
    const remotePath = `${prefix}${item.path}`;
    const exists = await fetchJsonOrMissing(
      `${api}/projects/${projectEnc}/repository/files/${encodeURIComponent(remotePath)}?ref=${branchEnc}`,
      { headers },
    );
    actions.push({
      action: exists ? "update" : "create",
      file_path: remotePath,
      content: encodeBase64Utf8(item.content),
      encoding: "base64",
    });
  }
  for (const delPath of payload.deletes) {
    actions.push({ action: "delete", file_path: `${prefix}${delPath}` });
  }
  const commit = await fetchJson<{ id: string; short_id: string }>(
    `${api}/projects/${projectEnc}/repository/commits`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ branch: config.branch, commit_message: payload.message, actions }),
    },
  );
  return { commitSha: commit.short_id, fullSha: commit.id };
}

async function handleGitea(payload: z.infer<typeof requestSchema>) {
  const { config } = payload;
  const api = await resolveApiBase(config);
  const headers = giteaHeaders(config.token);
  const [owner, repo] = config.repo.split("/");
  const branchEnc = encodeURIComponent(config.branch);
  const subPath = normalizeSubPath(config.subPath);
  const prefix = subPath ? `${subPath}/` : "";

  if (payload.action === "log") {
    const query = subPath ? `&path=${encodeURIComponent(subPath)}` : "";
    const commits = await fetchJson<
      Array<{ sha: string; commit: { message: string; author?: { name?: string; date?: string } } }>
    >(`${api}/repos/${owner}/${repo}/commits?sha=${branchEnc}&limit=20${query}`, { headers });
    return {
      commits: commits.map((c) => ({
        sha: c.sha.slice(0, 7),
        fullSha: c.sha,
        message: c.commit.message.split("\n")[0],
        author: c.commit.author?.name ?? "Không rõ",
        date: c.commit.author?.date ?? "",
      })),
    };
  }

  if (payload.action === "list" || payload.action === "pull") {
    const headSha =
      payload.action === "pull" ? await fetchBranchHead(`${api}/repos/${owner}/${repo}`, branchEnc, headers) : "";
    const tree = await fetchJson<{
      tree: Array<{ path: string; type: string; size?: number; sha: string }>;
      truncated?: boolean;
    }>(`${api}/repos/${owner}/${repo}/git/trees/${branchEnc}?recursive=1`, { headers });
    const blobs = tree.tree.filter((item) => item.type === "blob" && (!prefix || item.path.startsWith(prefix)));
    const entries = blobs.map((item) => ({
      path: prefix ? item.path.slice(prefix.length) : item.path,
      size: item.size ?? 0,
      sha: item.sha,
    }));
    if (payload.action === "list") {
      return { headSha: "", files: entries, truncated: Boolean(tree.truncated) };
    }
    const pulled = await collectContents(entries, (entry) =>
      fetchJson(`${api}/repos/${owner}/${repo}/git/blobs/${entry.sha}`, { headers }),
    );
    return { headSha, ...pulled, truncated: Boolean(tree.truncated) };
  }

  if (!config.token) throw new Error("Cần mã truy cập (token) để đẩy thay đổi lên Gitea.");
  if (payload.expectedHeadSha) {
    assertSameHead(
      payload.expectedHeadSha,
      await fetchBranchHead(`${api}/repos/${owner}/${repo}`, branchEnc, headers),
    );
  }
  let lastSha = "";
  for (const item of payload.updates) {
    const remotePath = encodeRemotePath(`${prefix}${item.path}`);
    const existing = await fetchJsonOrMissing<{ sha: string }>(
      `${api}/repos/${owner}/${repo}/contents/${remotePath}?ref=${branchEnc}`,
      { headers },
    );
    const existingSha = existing?.sha;
    const res = await fetchJson<{ commit?: { sha?: string } }>(
      `${api}/repos/${owner}/${repo}/contents/${remotePath}`,
      {
        method: existingSha ? "PUT" : "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          branch: config.branch,
          message: payload.message,
          content: encodeBase64Utf8(item.content),
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      },
    );
    if (res.commit?.sha) lastSha = res.commit.sha;
  }
  for (const delPath of payload.deletes) {
    const remotePath = encodeRemotePath(`${prefix}${delPath}`);
    const existing = await fetchJsonOrMissing<{ sha: string }>(
      `${api}/repos/${owner}/${repo}/contents/${remotePath}?ref=${branchEnc}`,
      { headers },
    );
    if (!existing) continue;
    const res = await fetchJson<{ commit?: { sha?: string } }>(
      `${api}/repos/${owner}/${repo}/contents/${remotePath}`,
      {
        method: "DELETE",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ branch: config.branch, message: payload.message, sha: existing.sha }),
      },
    );
    if (res.commit?.sha) lastSha = res.commit.sha;
  }
  return { commitSha: lastSha ? lastSha.slice(0, 7) : "", fullSha: lastSha };
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const raw = await req.json();
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Dữ liệu yêu cầu Git không hợp lệ." },
        { status: 400 },
      );
    }

    const payload = parsed.data;
    const data =
      payload.config.provider === "github"
        ? await handleGithub(payload)
        : payload.config.provider === "gitlab"
          ? await handleGitlab(payload)
          : await handleGitea(payload);

    return NextResponse.json({ ok: true, ...data });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return NextResponse.json({ ok: false, error: message }, { status: 422 });
  }
}
