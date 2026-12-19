import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILES = 60;
const MAX_FILE_BYTES = 128 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;

const REL_PATH_RE = /^(?!\/)(?!.*\.\.)[A-Za-z0-9._\-\/]+$/;
const REPO_RE = /^[A-Za-z0-9_.\-]+\/[A-Za-z0-9_.\-]+$/;
const BRANCH_RE = /^[A-Za-z0-9._\-\/]+$/;

const configSchema = z.object({
  provider: z.enum(["github", "gitlab", "gitea"]),
  baseUrl: z.string().url().optional(),
  repo: z.string().regex(REPO_RE, "Tên kho phải theo định dạng chu-so-huu/ten-kho"),
  branch: z.string().min(1).max(120).regex(BRANCH_RE, "Tên nhánh không hợp lệ"),
  subPath: z.string().max(180).optional().default(""),
  token: z.string().max(300).optional().default(""),
});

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
          path: z.string().regex(REL_PATH_RE, "Đường dẫn tệp không hợp lệ"),
          content: z.string(),
        }),
      )
      .max(MAX_FILES),
    deletes: z.array(z.string().regex(REL_PATH_RE, "Đường dẫn tệp không hợp lệ")).max(MAX_FILES).default([]),
  }),
]);

function normalizeSubPath(raw: string): string {
  const cleaned = raw.trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned) return "";
  if (cleaned.includes("..")) throw new Error("Thư mục con không hợp lệ.");
  return cleaned;
}

function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "0.0.0.0") return true;
  if (lower.endsWith(".local") || lower.endsWith(".internal")) return true;
  if (/^10\./.test(lower) || /^192\.168\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(lower)) return true;
  if (/^169\.254\./.test(lower)) return true;
  return false;
}

function resolveApiBase(config: z.infer<typeof configSchema>): string {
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
  if (isBlockedHost(parsed.hostname)) {
    throw new Error("Không cho phép kết nối tới địa chỉ mạng nội bộ.");
  }
  return config.provider === "gitlab" ? `${parsed.origin}/api/v4` : `${parsed.origin}/api/v1`;
}

function encodeBase64Utf8(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

function decodeBase64Utf8(b64: string): string {
  return Buffer.from(b64.replace(/\s+/g, ""), "base64").toString("utf8");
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
    throw new Error(`Yêu cầu kho Git thất bại: ${detail}`);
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

async function handleGithub(payload: z.infer<typeof requestSchema>) {
  const { config } = payload;
  const api = resolveApiBase(config);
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

    const blobs = tree.tree
      .filter((item) => item.type === "blob" && (!prefix || item.path.startsWith(prefix)))
      .slice(0, MAX_FILES);

    const fileEntries = blobs.map((item) => ({
      path: prefix ? item.path.slice(prefix.length) : item.path,
      size: item.size ?? 0,
      sha: item.sha,
    }));

    if (payload.action === "list") {
      return { headSha, files: fileEntries, truncated: Boolean(tree.truncated) };
    }

    const contents: Record<string, string> = {};
    let totalBytes = 0;
    for (const entry of fileEntries) {
      if (entry.size > MAX_FILE_BYTES) continue;
      if (totalBytes + entry.size > MAX_TOTAL_BYTES) break;
      const blob = await fetchJson<{ content: string; encoding: string }>(
        `${api}/repos/${owner}/${repo}/git/blobs/${entry.sha}`,
        { headers },
      );
      if (blob.encoding === "base64") {
        contents[entry.path] = decodeBase64Utf8(blob.content);
        totalBytes += entry.size;
      }
    }
    return { headSha, files: contents };
  }

  // push
  if (!config.token) throw new Error("Cần mã truy cập (token) để đẩy thay đổi lên GitHub.");
  const treeItems: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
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
      mode: "100644",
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
  const api = resolveApiBase(config);
  const headers = gitlabHeaders(config.token);
  const projectEnc = encodeURIComponent(config.repo);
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
    const tree = await fetchJson<Array<{ path: string; type: string; id: string }>>(
      `${api}/projects/${projectEnc}/repository/tree?ref=${branchEnc}&recursive=true&per_page=100${query}`,
      { headers },
    );
    const blobs = tree.filter((item) => item.type === "blob").slice(0, MAX_FILES);
    const entries = blobs.map((item) => ({
      path: prefix && item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path,
      size: 0,
      sha: item.id,
    }));
    if (payload.action === "list") {
      return { headSha: "", files: entries, truncated: false };
    }
    const contents: Record<string, string> = {};
    for (const item of blobs) {
      const relPath = prefix && item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path;
      const fileData = await fetchJson<{ content: string; encoding: string }>(
        `${api}/projects/${projectEnc}/repository/files/${encodeURIComponent(item.path)}?ref=${branchEnc}`,
        { headers },
      );
      if (fileData.encoding === "base64") {
        contents[relPath] = decodeBase64Utf8(fileData.content);
      }
    }
    return { headSha: "", files: contents };
  }

  if (!config.token) throw new Error("Cần mã truy cập (token) để đẩy thay đổi lên GitLab.");
  const actions: Array<{ action: string; file_path: string; content?: string; encoding?: string }> = [];
  for (const item of payload.updates) {
    const remotePath = `${prefix}${item.path}`;
    let exists = false;
    try {
      await fetchJson(
        `${api}/projects/${projectEnc}/repository/files/${encodeURIComponent(remotePath)}?ref=${branchEnc}`,
        { headers },
      );
      exists = true;
    } catch {
      exists = false;
    }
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
  const api = resolveApiBase(config);
  const headers = giteaHeaders(config.token);
  const [owner, repo] = config.repo.split("/");
  const branchEnc = encodeURIComponent(config.branch);
  const subPath = normalizeSubPath(config.subPath);
  const prefix = subPath ? `${subPath}/` : "";

  if (payload.action === "log") {
    const commits = await fetchJson<
      Array<{ sha: string; commit: { message: string; author?: { name?: string; date?: string } } }>
    >(`${api}/repos/${owner}/${repo}/commits?sha=${branchEnc}&limit=20`, { headers });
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
    const tree = await fetchJson<{
      tree: Array<{ path: string; type: string; size?: number; sha: string }>;
      truncated?: boolean;
    }>(`${api}/repos/${owner}/${repo}/git/trees/${branchEnc}?recursive=1`, { headers });
    const blobs = tree.tree
      .filter((item) => item.type === "blob" && (!prefix || item.path.startsWith(prefix)))
      .slice(0, MAX_FILES);
    const entries = blobs.map((item) => ({
      path: prefix ? item.path.slice(prefix.length) : item.path,
      size: item.size ?? 0,
      sha: item.sha,
    }));
    if (payload.action === "list") {
      return { headSha: "", files: entries, truncated: Boolean(tree.truncated) };
    }
    const contents: Record<string, string> = {};
    for (const entry of entries) {
      if (entry.size > MAX_FILE_BYTES) continue;
      const blob = await fetchJson<{ content: string; encoding: string }>(
        `${api}/repos/${owner}/${repo}/git/blobs/${entry.sha}`,
        { headers },
      );
      if (blob.encoding === "base64") {
        contents[entry.path] = decodeBase64Utf8(blob.content);
      }
    }
    return { headSha: "", files: contents };
  }

  if (!config.token) throw new Error("Cần mã truy cập (token) để đẩy thay đổi lên Gitea.");
  let lastSha = "";
  for (const item of payload.updates) {
    const remotePath = `${prefix}${item.path}`;
    let existingSha: string | undefined;
    try {
      const existing = await fetchJson<{ sha: string }>(
        `${api}/repos/${owner}/${repo}/contents/${remotePath}?ref=${branchEnc}`,
        { headers },
      );
      existingSha = existing.sha;
    } catch {
      existingSha = undefined;
    }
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
  return { commitSha: lastSha ? lastSha.slice(0, 7) : "", fullSha: lastSha };
}

export async function POST(req: Request) {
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
