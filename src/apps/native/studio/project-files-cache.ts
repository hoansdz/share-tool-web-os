import type { FsChangeEvent } from "@/lib/os-fs";
import { HOME } from "@/lib/path";

interface ProjectFileCacheEntry {
  appDir: string;
  files: Record<string, string>;
  hydrated: boolean;
  dirtyPaths: Set<string>;
}

export interface ProjectFilesCacheDeps {
  readAll: (appId: string) => Promise<Record<string, string>>;
  readFile: (fullPath: string) => Promise<string>;
}

export interface ProjectFilesCacheResult {
  files: Record<string, string>;
  cacheHit: boolean;
  readCount: number;
}

/**
 * In-memory cache for project source files read from disk, updated
 * incrementally from `osFs` change notifications so typing or saving a single
 * file avoids re-reading the entire project or rebuilding its directory tree.
 */
export class ProjectFilesCache {
  private readonly entries = new Map<string, ProjectFileCacheEntry>();

  constructor(private readonly deps: ProjectFilesCacheDeps) {}

  async getFiles(appId: string, appDir: string): Promise<ProjectFilesCacheResult> {
    let entry = this.entries.get(appId);
    if (!entry || entry.appDir !== appDir || !entry.hydrated) {
      const files = await this.deps.readAll(appId);
      entry = {
        appDir,
        files: { ...files },
        hydrated: true,
        dirtyPaths: new Set(),
      };
      this.entries.set(appId, entry);
      return {
        files: entry.files,
        cacheHit: false,
        readCount: Object.keys(files).length,
      };
    }

    if (entry.dirtyPaths.size === 0) {
      return {
        files: entry.files,
        cacheHit: true,
        readCount: 0,
      };
    }

    const prefix = `${appDir}/`;
    const pending = [...entry.dirtyPaths];
    entry.dirtyPaths.clear();
    let readCount = 0;

    for (const fullPath of pending) {
      if (!fullPath.startsWith(prefix)) continue;
      const rel = fullPath.slice(prefix.length);
      if (!rel) continue;
      try {
        entry.files[rel] = await this.deps.readFile(fullPath);
        readCount += 1;
      } catch {
        delete entry.files[rel];
      }
    }

    return {
      files: entry.files,
      cacheHit: true,
      readCount,
    };
  }

  handleFsChange(change: FsChangeEvent): void {
    if (change.source === "supabase" || change.source === "system") {
      if (change.path === HOME || change.kind === "dir") {
        this.clear();
        return;
      }
    }

    const target = change.path;
    for (const entry of this.entries.values()) {
      const appDir = entry.appDir;
      const prefix = `${appDir}/`;

      if (target === appDir || appDir.startsWith(`${target}/`)) {
        if (change.kind === "remove") {
          entry.files = {};
          entry.hydrated = false;
          entry.dirtyPaths.clear();
        } else {
          entry.hydrated = false;
          entry.dirtyPaths.clear();
        }
        continue;
      }

      if (!target.startsWith(prefix)) continue;

      if (change.kind === "write") {
        entry.dirtyPaths.add(target);
        continue;
      }

      const rel = target.slice(prefix.length);
      if (change.kind === "remove") {
        delete entry.files[rel];
        entry.dirtyPaths.delete(target);
        const nestedPrefix = `${rel}/`;
        for (const existingRel of Object.keys(entry.files)) {
          if (existingRel.startsWith(nestedPrefix)) {
            delete entry.files[existingRel];
          }
        }
        const nestedFullPrefix = `${target}/`;
        for (const pendingPath of [...entry.dirtyPaths]) {
          if (pendingPath.startsWith(nestedFullPrefix)) {
            entry.dirtyPaths.delete(pendingPath);
          }
        }
        continue;
      }

      if (change.kind === "dir") {
        // Directory created/changed inside the project: only mark unreadable/new files on next load if needed.
        // Keeping hydrated=true for plain mkdir avoids unnecessary full reloads.
        continue;
      }
    }
  }

  invalidate(appId?: string): void {
    if (appId === undefined) {
      this.clear();
      return;
    }
    this.entries.delete(appId);
  }

  clear(): void {
    this.entries.clear();
  }
}
