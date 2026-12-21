import { HOME, joinPath } from "@/lib/path";
import type { ProjectPathMapping } from "./workspace-sync-types";

export const EXCLUDED_DIR_SEGMENTS = new Set([
  ".cache",
  ".config",
  ".local",
  "node_modules",
  ".venv",
  ".git",
  ".next",
  "__pycache__",
  ".ssh",
  ".agy",
]);

const EXCLUDED_FILE_NAMES = new Set([".env", ".env.local", "id_rsa", "id_ed25519"]);

/** Checks whether a relative POSIX workspace path should be skipped during sync. */
export function isExcludedWorkspacePath(relPath: string, extraExcludes?: readonly string[]): boolean {
  const clean = relPath.replace(/^\/+/, "");
  const segments = clean.split("/").filter(Boolean);
  if (segments.some((seg) => EXCLUDED_DIR_SEGMENTS.has(seg))) return true;
  if (extraExcludes?.some((pattern) => clean === pattern || clean.startsWith(`${pattern.replace(/\/+$/, "")}/`))) {
    return true;
  }
  const fileName = (segments[segments.length - 1] ?? "").toLowerCase();
  if (fileName === ".env.example") return false;
  if (EXCLUDED_FILE_NAMES.has(fileName)) return true;
  if (fileName.startsWith(".env.") && !fileName.endsWith(".example")) return true;
  if (fileName.endsWith(".pem") || fileName.endsWith(".key")) return true;
  return false;
}

/** Maps a WebOS virtual path under ~ into its corresponding Linux container path under /home/webos. */
export function mapProjectPath(inputPath: string): ProjectPathMapping {
  let relativePath = "";
  if (inputPath === HOME || inputPath === "~" || inputPath === "/home/webos") {
    relativePath = "";
  } else if (inputPath.startsWith("/home/webos/")) {
    relativePath = inputPath.slice("/home/webos/".length);
  } else if (inputPath.startsWith(`${HOME}/`)) {
    relativePath = inputPath.slice(HOME.length + 1);
  } else if (inputPath.startsWith("~/")) {
    relativePath = inputPath.slice(2);
  } else {
    relativePath = inputPath.replace(/^\/+/, "");
  }
  const cleanRel = relativePath.replace(/\/+$/, "");
  return {
    relativePath: cleanRel,
    webosPath: cleanRel ? joinPath(HOME, cleanRel) : HOME,
    linuxPath: cleanRel ? `/home/webos/${cleanRel}` : "/home/webos",
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export type SyncDecision =
  | { action: "skip" }
  | { action: "pull" }
  | { action: "push" }
  | { action: "delete-remote" }
  | { action: "delete-local" }
  | { action: "conflict"; reason: "both-modified" | "deleted-modified" | "untracked-mismatch" };

/**
 * Pure 3-way conflict resolution rule between last synced baseHash,
 * current local WebOS hash, and current remote Linux hash.
 */
export function decideSyncAction(
  baseHash: string | null,
  localHash: string | null,
  remoteHash: string | null,
): SyncDecision {
  // Identical state (both missing or identical content)
  if (localHash === remoteHash) return { action: "skip" };

  // No common base yet
  if (baseHash === null) {
    if (localHash !== null && remoteHash === null) return { action: "push" };
    if (localHash === null && remoteHash !== null) return { action: "pull" };
    return { action: "conflict", reason: "untracked-mismatch" };
  }

  const localChanged = localHash !== baseHash;
  const remoteChanged = remoteHash !== baseHash;

  if (!localChanged && remoteChanged) {
    return remoteHash === null ? { action: "delete-local" } : { action: "pull" };
  }
  if (localChanged && !remoteChanged) {
    return localHash === null ? { action: "delete-remote" } : { action: "push" };
  }
  if (localChanged && remoteChanged) {
    if (localHash === null || remoteHash === null) {
      return { action: "conflict", reason: "deleted-modified" };
    }
    return { action: "conflict", reason: "both-modified" };
  }
  return { action: "skip" };
}
