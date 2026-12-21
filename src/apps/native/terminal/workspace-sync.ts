import { osFs } from "@/lib/os-fs";
import { HOME, joinPath } from "@/lib/path";
import type { TerminalAuthResponse } from "./client";
import { isExcludedWorkspacePath, sha256Hex } from "./workspace-sync-conflicts";
import type { SyncReport, WorkspaceEntry } from "./workspace-sync-types";

export type {
  ProjectPathMapping,
  SyncConnectionState,
  SyncReport,
  SyncStatusSnapshot,
  WorkspaceConflict,
  WorkspaceEntry,
  WorkspaceFileState,
} from "./workspace-sync-types";
export {
  decideSyncAction,
  isExcludedWorkspacePath,
  mapProjectPath,
  sha256Hex,
} from "./workspace-sync-conflicts";
export { WorkspaceSyncManager } from "./workspace-sync-manager";

function toVirtualPath(relPath: string): string {
  return joinPath(HOME, relPath.replace(/^\/+/, ""));
}

/** Pull remote Linux workspace snapshot and read individual changed files into WebOS VFS. */
export async function pullWorkspaceChanges(
  auth: TerminalAuthResponse,
  lastKnownHashes: Map<string, string>,
  scopeRoot?: string,
): Promise<SyncReport> {
  const report: SyncReport = {
    pulled: [],
    pushed: [],
    deletedLocal: [],
    deletedRemote: [],
    conflicts: [],
  };
  const query = scopeRoot ? `?root=${encodeURIComponent(scopeRoot.replace(/^\/+/, ""))}` : "";
  const res = await fetch(`${auth.serviceUrl}/v1/terminal/workspace/scan${query}`, {
    headers: { Authorization: `Bearer ${auth.token}` },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Không thể quét workspace Linux (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { entries?: WorkspaceEntry[] };
  const entries = Array.isArray(data.entries) ? data.entries : [];

  for (const entry of entries) {
    if (isExcludedWorkspacePath(entry.path)) continue;
    const prevHash = lastKnownHashes.get(entry.path);
    if (prevHash === entry.hash) continue;

    const vPath = toVirtualPath(entry.path);
    const localExists = await osFs.exists(vPath);
    if (localExists && prevHash) {
      const localText = await osFs.readText(vPath);
      const localHash = await sha256Hex(localText);
      if (localHash !== prevHash && localHash !== entry.hash) {
        report.conflicts.push({
          path: entry.path,
          localHash,
          remoteHash: entry.hash,
          reason: "both-modified",
        });
        continue;
      }
    }

    const fileRes = await fetch(
      `${auth.serviceUrl}/v1/terminal/workspace/file?path=${encodeURIComponent(entry.path)}`,
      {
        headers: { Authorization: `Bearer ${auth.token}` },
        cache: "no-store",
      },
    );
    if (!fileRes.ok) continue;
    const fileData = (await fileRes.json()) as { content?: string; hash?: string };
    if (typeof fileData.content === "string") {
      await osFs.writeText(vPath, fileData.content);
      lastKnownHashes.set(entry.path, fileData.hash ?? entry.hash);
      report.pulled.push(entry.path);
    }
  }
  return report;
}

/** Push a single saved file from WebOS VFS (File Explorer / App Studio) into the Linux workspace. */
export async function pushWorkspaceFile(
  auth: TerminalAuthResponse,
  relPath: string,
  content: string,
  expectedHash?: string,
): Promise<{ ok: true; hash: string } | { ok: false; conflict: boolean; currentHash?: string; error?: string }> {
  const cleanRel = relPath.replace(/^\/+/, "");
  if (isExcludedWorkspacePath(cleanRel)) {
    return { ok: false, conflict: false, error: "Đường dẫn nằm trong danh sách loại trừ đồng bộ." };
  }
  const res = await fetch(`${auth.serviceUrl}/v1/terminal/workspace/file`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${auth.token}`,
    },
    body: JSON.stringify({
      path: cleanRel,
      content,
      ...(expectedHash ? { expectedHash } : {}),
    }),
  });
  const data = (await res.json().catch(() => null)) as { hash?: string; currentHash?: string; error?: string } | null;
  if (res.status === 409) {
    return { ok: false, conflict: true, currentHash: data?.currentHash, error: data?.error ?? "Xung đột phiên bản." };
  }
  if (!res.ok) {
    return { ok: false, conflict: false, error: data?.error ?? `HTTP ${res.status}` };
  }
  return { ok: true, hash: data?.hash ?? (await sha256Hex(content)) };
}
