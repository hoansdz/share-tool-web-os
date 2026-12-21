export interface WorkspaceEntry {
  path: string;
  hash: string;
  size: number;
  modTime: number;
  deleted?: boolean;
}

export interface WorkspaceFileState {
  path: string;
  baseHash: string | null;
  localHash: string | null;
  remoteHash: string | null;
  lastSyncedAt: number;
}

export interface WorkspaceConflict {
  path: string;
  localHash: string | null;
  remoteHash: string | null;
  reason: "both-modified" | "deleted-modified" | "untracked-mismatch";
}

export interface SyncReport {
  pulled: string[];
  pushed: string[];
  deletedLocal: string[];
  deletedRemote: string[];
  conflicts: WorkspaceConflict[];
}

export type SyncConnectionState = "idle" | "syncing" | "synced" | "conflict" | "offline" | "error";

export interface SyncStatusSnapshot {
  state: SyncConnectionState;
  projectRoot: string;
  pendingCount: number;
  conflicts: WorkspaceConflict[];
  lastSyncedAt: number | null;
  error?: string;
}

export interface ProjectPathMapping {
  webosPath: string;
  linuxPath: string;
  relativePath: string;
}
