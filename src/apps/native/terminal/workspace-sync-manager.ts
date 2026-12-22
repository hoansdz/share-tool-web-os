import { osFs } from "@/lib/os-fs";
import { HOME, joinPath } from "@/lib/path";
import type { TerminalAuthResponse } from "./client";
import {
  decideSyncAction,
  isExcludedWorkspacePath,
  mapProjectPath,
  sha256Hex,
} from "./workspace-sync-conflicts";
import type {
  SyncReport,
  SyncStatusSnapshot,
  WorkspaceConflict,
  WorkspaceEntry,
  WorkspaceFileState,
} from "./workspace-sync-types";

type StatusListener = (snapshot: SyncStatusSnapshot) => void;

const DEFAULT_POLL_MS = 1500;
const PUSH_DEBOUNCE_MS = 250;
const MAX_POLL_BACKOFF_MS = 60_000;

/** Delay before the next background poll after consecutive failures. */
export function pollBackoffMs(failures: number, pollIntervalMs = DEFAULT_POLL_MS): number {
  return failures <= 0 ? 0 : Math.min(MAX_POLL_BACKOFF_MS, pollIntervalMs * 2 ** Math.min(failures, 10));
}

/**
 * Coordinates bidirectional synchronization between WebOS VFS and the user's Linux container
 * scoped to a single project root. Prevents sync loops, debounces per-path writes, and detects
 * 3-way conflicts using SHA-256 hashes.
 */
export class WorkspaceSyncManager {
  readonly projectRoot: string;
  readonly relativeRoot: string;

  private authProvider: () => Promise<TerminalAuthResponse>;
  private isDirtyCheck?: (webosPath: string) => boolean;
  private onFilesPulled?: (paths: string[]) => void;

  private fileStates = new Map<string, WorkspaceFileState>();
  private listeners = new Set<StatusListener>();
  private pendingPushTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private activeAbort: AbortController | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private selfWriting = new Set<string>();
  private syncInFlight = false;
  private pollFailures = 0;
  private nextPollAt = 0;
  private disposed = false;

  private status: SyncStatusSnapshot;

  constructor(options: {
    projectRoot: string;
    authProvider: () => Promise<TerminalAuthResponse>;
    isDirty?: (webosPath: string) => boolean;
    onFilesPulled?: (paths: string[]) => void;
  }) {
    const mapped = mapProjectPath(options.projectRoot);
    this.projectRoot = mapped.webosPath;
    this.relativeRoot = mapped.relativePath;
    this.authProvider = options.authProvider;
    this.isDirtyCheck = options.isDirty;
    this.onFilesPulled = options.onFilesPulled;
    this.status = {
      state: "idle",
      projectRoot: this.projectRoot,
      pendingCount: 0,
      conflicts: [],
      lastSyncedAt: null,
    };
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(): SyncStatusSnapshot {
    return this.status;
  }

  private emit(patch: Partial<SyncStatusSnapshot>) {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) {
      listener(this.status);
    }
  }

  start(pollIntervalMs = DEFAULT_POLL_MS) {
    if (this.disposed) return;
    void this.syncNow();
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        if (!this.disposed && !this.syncInFlight && Date.now() >= this.nextPollAt) {
          void this.syncNow();
        }
      }, pollIntervalMs);
    }
  }

  dispose() {
    this.disposed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const timer of this.pendingPushTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingPushTimers.clear();
    this.activeAbort?.abort();
    this.activeAbort = null;
  }

  private toRelative(webosPath: string): string {
    return mapProjectPath(webosPath).relativePath;
  }

  private toWebos(relPath: string): string {
    return joinPath(HOME, relPath.replace(/^\/+/, ""));
  }

  /** Schedule a debounced push for a saved WebOS file inside this project. */
  schedulePush(webosPath: string, content: string) {
    if (this.disposed) return;
    const rel = this.toRelative(webosPath);
    if (this.selfWriting.has(rel) || isExcludedWorkspacePath(rel)) return;
    if (this.relativeRoot && rel !== this.relativeRoot && !rel.startsWith(`${this.relativeRoot}/`)) return;

    const existing = this.pendingPushTimers.get(rel);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.pendingPushTimers.delete(rel);
      // Without a known base the server cannot detect a conflict, so let the full
      // comparison decide instead of overwriting the container's copy.
      if (this.fileStates.get(rel)?.baseHash) void this.pushSingleFile(rel, content);
      else void this.prepareAgent();
      this.emit({ pendingCount: this.pendingPushTimers.size });
    }, PUSH_DEBOUNCE_MS);

    this.pendingPushTimers.set(rel, timer);
    this.emit({ pendingCount: this.pendingPushTimers.size, state: "syncing" });
  }

  async pushSingleFile(relPath: string, content: string): Promise<boolean> {
    if (this.disposed || isExcludedWorkspacePath(relPath)) return false;
    try {
      const auth = await this.authProvider();
      const prev = this.fileStates.get(relPath);
      const res = await fetch(`${auth.serviceUrl}/v1/terminal/workspace/file`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          path: relPath,
          content,
          encoding: "utf8",
          ...(prev?.baseHash ? { expectedHash: prev.baseHash } : {}),
        }),
      });
      if (res.status === 409) {
        const data = (await res.json().catch(() => null)) as { currentHash?: string } | null;
        const localHash = await sha256Hex(content);
        const conflict: WorkspaceConflict = {
          path: relPath,
          localHash,
          remoteHash: data?.currentHash ?? null,
          reason: "both-modified",
        };
        const nextConflicts = [...this.status.conflicts.filter((c) => c.path !== relPath), conflict];
        this.emit({ state: "conflict", conflicts: nextConflicts });
        return false;
      }
      if (!res.ok) {
        this.emit({ state: "offline", error: `HTTP ${res.status}` });
        return false;
      }
      const data = (await res.json().catch(() => null)) as { hash?: string } | null;
      const hash = data?.hash ?? (await sha256Hex(content));
      this.fileStates.set(relPath, {
        path: relPath,
        baseHash: hash,
        localHash: hash,
        remoteHash: hash,
        lastSyncedAt: Date.now(),
      });
      const nextConflicts = this.status.conflicts.filter((c) => c.path !== relPath);
      this.emit({
        state: nextConflicts.length > 0 ? "conflict" : "synced",
        conflicts: nextConflicts,
        lastSyncedAt: Date.now(),
        error: undefined,
      });
      return true;
    } catch (cause) {
      this.emit({ state: "offline", error: cause instanceof Error ? cause.message : String(cause) });
      return false;
    }
  }

  async createDirectory(webosPath: string): Promise<void> {
    if (this.disposed) return;
    const rel = this.toRelative(webosPath);
    if (!rel || isExcludedWorkspacePath(rel)) return;
    const auth = await this.authProvider();
    await fetch(`${auth.serviceUrl}/v1/terminal/workspace/mkdir`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ path: rel }),
    });
  }

  async renamePath(oldWebosPath: string, newWebosPath: string): Promise<void> {
    if (this.disposed) return;
    const from = this.toRelative(oldWebosPath);
    const to = this.toRelative(newWebosPath);
    if (!from || !to || isExcludedWorkspacePath(from) || isExcludedWorkspacePath(to)) return;
    const auth = await this.authProvider();
    const res = await fetch(`${auth.serviceUrl}/v1/terminal/workspace/rename`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ from, to }),
    });
    if (res.ok) {
      const prev = this.fileStates.get(from);
      if (prev) {
        this.fileStates.delete(from);
        this.fileStates.set(to, { ...prev, path: to, lastSyncedAt: Date.now() });
      }
    }
  }

  async deletePath(webosPath: string, recursive = false): Promise<void> {
    if (this.disposed) return;
    const rel = this.toRelative(webosPath);
    if (!rel || isExcludedWorkspacePath(rel)) return;
    const auth = await this.authProvider();
    const params = new URLSearchParams({ path: rel });
    if (recursive) params.set("recursive", "true");
    const res = await fetch(`${auth.serviceUrl}/v1/terminal/workspace/file?${params.toString()}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (res.ok) {
      this.fileStates.delete(rel);
    }
  }

  /**
   * Reads the project. A folder that cannot be listed rejects and an unreadable file
   * lands in `unreadable`: treating either as missing would delete the Linux copy.
   */
  private async listLocalFiles(dirWebos: string): Promise<{ files: Map<string, string>; unreadable: Set<string> }> {
    const files = new Map<string, string>();
    const unreadable = new Set<string>();
    const walk = async (dir: string) => {
      const entries = await osFs.list(dir);
      for (const entry of entries) {
        const rel = this.toRelative(entry.path);
        if (isExcludedWorkspacePath(rel)) continue;
        if (entry.kind === "dir") {
          await walk(entry.path);
        } else {
          try {
            const text = await osFs.readText(entry.path);
            files.set(rel, text);
          } catch {
            unreadable.add(rel);
          }
        }
      }
    };
    if (await osFs.exists(dirWebos)) await walk(dirWebos);
    return { files, unreadable };
  }

  /** True when the file was saved or removed after this scan read it. */
  private async changedSinceScan(webosPath: string, scannedHash: string | null): Promise<boolean> {
    if (!(await osFs.exists(webosPath))) return scannedHash !== null;
    return (await sha256Hex(await osFs.readText(webosPath))) !== scannedHash;
  }

  /** Run a full 3-way reconciliation scoped to this project root. */
  private currentSync?: Promise<SyncReport>;

  syncNow(): Promise<SyncReport> {
    if (!this.currentSync) {
      this.currentSync = this.reconcile().finally(() => { this.currentSync = undefined; });
    }
    return this.currentSync;
  }

  async prepareAgent() {
    // An older scan may have started before Studio saved the latest edits.
    await this.currentSync;
    if (!this.disposed) await this.syncNow();
  }

  private async reconcile(): Promise<SyncReport> {
    const report: SyncReport = {
      pulled: [],
      pushed: [],
      deletedLocal: [],
      deletedRemote: [],
      conflicts: [],
    };
    if (this.disposed || this.syncInFlight) return report;

    this.syncInFlight = true;
    const controller = new AbortController();
    this.activeAbort = controller;
    // Background retries while offline keep the offline label instead of flickering.
    if (this.status.state !== "conflict" && this.status.state !== "offline") {
      this.emit({ state: "syncing" });
    }

    try {
      const auth = await this.authProvider();
      if (this.disposed || controller.signal.aborted) return report;

      const scanQuery = this.relativeRoot ? `?root=${encodeURIComponent(this.relativeRoot)}` : "";
      const scanRes = await fetch(`${auth.serviceUrl}/v1/terminal/workspace/scan${scanQuery}`, {
        headers: { Authorization: `Bearer ${auth.token}` },
        cache: "no-store",
        signal: controller.signal,
      });
      if (!scanRes.ok) {
        this.emit({ state: "offline", error: `HTTP ${scanRes.status}` });
        return report;
      }
      const scanData = (await scanRes.json()) as { entries?: WorkspaceEntry[]; ephemeral?: boolean };
      if (!Array.isArray(scanData.entries)) throw new Error("Invalid workspace response");
      const remoteEntries = new Map<string, WorkspaceEntry>();
      for (const entry of scanData.entries ?? []) {
        if (!isExcludedWorkspacePath(entry.path)) {
          remoteEntries.set(entry.path, entry);
        }
      }

      const { files: localContents, unreadable } = await this.listLocalFiles(this.projectRoot);
      if (this.disposed || controller.signal.aborted) return report;

      const allPaths = new Set<string>([
        ...this.fileStates.keys(),
        ...remoteEntries.keys(),
        ...localContents.keys(),
      ]);

      const pulledWebosPaths: string[] = [];

      for (const rel of allPaths) {
        if (this.disposed || controller.signal.aborted) break;
        if (isExcludedWorkspacePath(rel) || unreadable.has(rel)) continue;
        if (this.relativeRoot && rel !== this.relativeRoot && !rel.startsWith(`${this.relativeRoot}/`)) continue;

        const state = this.fileStates.get(rel);
        // Render Free can lose the entire filesystem between scans. Re-seed
        // missing files from Studio instead of interpreting absence as deletion.
        const baseHash = scanData.ephemeral && !remoteEntries.has(rel) ? null : state?.baseHash ?? null;
        const localText = localContents.get(rel);
        const localHash = localText !== undefined ? await sha256Hex(localText) : null;
        const remoteEntry = remoteEntries.get(rel);
        const remoteHash = remoteEntry?.hash ?? null;

        const webosPath = this.toWebos(rel);
        const decision = decideSyncAction(baseHash, localHash, remoteHash);

        if (decision.action === "skip") {
          if (localHash !== null && remoteHash === localHash) {
            this.fileStates.set(rel, {
              path: rel,
              baseHash: localHash,
              localHash,
              remoteHash,
              lastSyncedAt: Date.now(),
            });
          } else if (localHash === null && remoteHash === null) {
            this.fileStates.delete(rel);
          }
          continue;
        }

        if (decision.action === "conflict") {
          report.conflicts.push({
            path: rel,
            localHash,
            remoteHash,
            reason: decision.reason,
          });
          continue;
        }

        if (decision.action === "pull") {
          if (this.isDirtyCheck?.(webosPath)) {
            report.conflicts.push({
              path: rel,
              localHash,
              remoteHash,
              reason: "both-modified",
            });
            continue;
          }
          const fileRes = await fetch(
            `${auth.serviceUrl}/v1/terminal/workspace/file?path=${encodeURIComponent(rel)}`,
            {
              headers: { Authorization: `Bearer ${auth.token}` },
              cache: "no-store",
              signal: controller.signal,
            },
          );
          if (!fileRes.ok) throw new Error("Workspace read HTTP " + fileRes.status);
          const fileData = (await fileRes.json()) as { content?: string; hash?: string; encoding?: string };
          if (typeof fileData.content === "string" && fileData.encoding !== "base64") {
            // Saved while downloading: the next poll reports it as a conflict.
            if (this.isDirtyCheck?.(webosPath) || (await this.changedSinceScan(webosPath, localHash))) continue;
            this.selfWriting.add(rel);
            try {
              await osFs.writeText(webosPath, fileData.content);
            } finally {
              this.selfWriting.delete(rel);
            }
            const nextHash = fileData.hash ?? remoteHash;
            this.fileStates.set(rel, {
              path: rel,
              baseHash: nextHash,
              localHash: nextHash,
              remoteHash: nextHash,
              lastSyncedAt: Date.now(),
            });
            report.pulled.push(rel);
            pulledWebosPaths.push(webosPath);
          }
          continue;
        }

        if (decision.action === "push" && localText !== undefined) {
          const ok = await this.pushSingleFile(rel, localText);
          if (!ok) return report;
          if (ok) report.pushed.push(rel);
          continue;
        }

        if (decision.action === "delete-remote") {
          await this.deletePath(webosPath, false);
          report.deletedRemote.push(rel);
          continue;
        }

        if (decision.action === "delete-local") {
          if (this.isDirtyCheck?.(webosPath)) {
            report.conflicts.push({
              path: rel,
              localHash,
              remoteHash: null,
              reason: "deleted-modified",
            });
            continue;
          }
          if (await this.changedSinceScan(webosPath, localHash)) continue;
          this.selfWriting.add(rel);
          try {
            await osFs.remove(webosPath);
          } catch {
            // Already removed
          } finally {
            this.selfWriting.delete(rel);
          }
          this.fileStates.delete(rel);
          report.deletedLocal.push(rel);
          pulledWebosPaths.push(webosPath);
        }
      }

      if (pulledWebosPaths.length > 0) {
        this.onFilesPulled?.(pulledWebosPaths);
      }

      this.emit({
        state: report.conflicts.length > 0 ? "conflict" : "synced",
        conflicts: report.conflicts,
        lastSyncedAt: Date.now(),
        pendingCount: this.pendingPushTimers.size,
        error: undefined,
      });
    } catch (cause) {
      if (!controller.signal.aborted && !this.disposed) {
        this.emit({
          state: "offline",
          error: cause instanceof Error ? cause.message : String(cause),
        });
      }
    } finally {
      this.syncInFlight = false;
      this.pollFailures = this.status.state === "offline" ? this.pollFailures + 1 : 0;
      this.nextPollAt = Date.now() + pollBackoffMs(this.pollFailures);
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }

    return report;
  }
}
