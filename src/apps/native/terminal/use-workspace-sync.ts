"use client";

import { useEffect, useRef, useState } from "react";
import { requestTerminalAuth } from "./client";
import { WorkspaceSyncManager } from "./workspace-sync-manager";
import type { SyncStatusSnapshot } from "./workspace-sync-types";

interface UseWorkspaceSyncOptions {
  enabled: boolean;
  projectRoot: string | null;
  userId: string;
  isDirty?: (webosPath: string) => boolean;
  onFilesPulled?: (paths: string[]) => void;
}

/**
 * Attaches a single WorkspaceSyncManager to the active App Studio project root.
 * Cancels stale requests automatically when the user switches projects.
 */
export function useWorkspaceSync({
  enabled,
  projectRoot,
  userId,
  isDirty,
  onFilesPulled,
}: UseWorkspaceSyncOptions) {
  const managerRef = useRef<WorkspaceSyncManager | null>(null);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const onFilesPulledRef = useRef(onFilesPulled);
  onFilesPulledRef.current = onFilesPulled;

  const [status, setStatus] = useState<SyncStatusSnapshot>({
    state: "idle",
    projectRoot: projectRoot ?? "",
    pendingCount: 0,
    conflicts: [],
    lastSyncedAt: null,
  });

  useEffect(() => {
    if (!enabled || !projectRoot) {
      managerRef.current?.dispose();
      managerRef.current = null;
      setStatus({
        state: "idle",
        projectRoot: projectRoot ?? "",
        pendingCount: 0,
        conflicts: [],
        lastSyncedAt: null,
      });
      return;
    }

    let cached: Awaited<ReturnType<typeof requestTerminalAuth>> | undefined;
    const manager = new WorkspaceSyncManager({
      projectRoot,
      authProvider: async () => {
        if (!cached || cached.expiresAt <= Date.now() + 30_000) cached = await requestTerminalAuth();
        return cached;
      },
      isDirty: (path) => isDirtyRef.current?.(path) ?? false,
      onFilesPulled: (paths) => onFilesPulledRef.current?.(paths),
    });

    managerRef.current = manager;
    const unsub = manager.subscribe(setStatus);
    manager.start();

    return () => {
      unsub();
      manager.dispose();
      if (managerRef.current === manager) {
        managerRef.current = null;
      }
    };
  }, [enabled, projectRoot, userId]);

  return {
    status,
    prepareAgent: async () => {
      const manager = managerRef.current;
      if (!manager) return false;
      await manager.prepareAgent();
      return managerRef.current === manager && manager.getStatus().state === "synced";
    },
    syncNow: () => managerRef.current?.syncNow(),
    schedulePush: (path: string, content: string) => managerRef.current?.schedulePush(path, content),
    createDirectory: (path: string) => managerRef.current?.createDirectory(path),
    renamePath: (from: string, to: string) => managerRef.current?.renamePath(from, to),
    deletePath: (path: string, recursive?: boolean) => managerRef.current?.deletePath(path, recursive),
  };
}
