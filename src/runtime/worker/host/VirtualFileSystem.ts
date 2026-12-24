import type { FileMode, FsChange, VirtualDirEntry } from "../../contracts/fs";
import { normalizeScopeSegment, normalizeVirtualPath } from "./PathSandbox";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Same as the write limit, so an app can always read back what it saved.
const MAX_PRELOAD_BYTES = MAX_FILE_BYTES;
const MAX_TOTAL_PRELOAD_BYTES = 40 * 1024 * 1024;
const AUTO_FLUSH_MS = 2_000;
const RETRY_FLUSH_MS = 15_000;
const AUTO_FLUSH_BYTES = 2 * 1024 * 1024;

interface Entry {
  path: string;
  buffer: Uint8Array;
  decodedText?: string;
  updatedAt: number;
  dirty: boolean;
  /** Writes to disk that are queued or running. */
  pending?: number;
  oversize: boolean;
  /** Exists on disk but could not be read. Never overwrite it with guesses. */
  unreadable?: boolean;
}

/** RAM holds content the disk does not have yet: never replace it with a disk copy. */
function isUnsaved(entry: Entry | undefined): boolean {
  return Boolean(entry && (entry.dirty || entry.pending));
}

function assertLoaded(entry: Entry): void {
  if (entry.unreadable) throw new Error(`file could not be read: ${entry.path}`);
  if (entry.oversize) throw new Error(`file too large for buffered read: ${entry.path}`);
}

interface OpenFd {
  path: string;
  mode: FileMode;
}

export interface FsPolicy {
  canRead(path: string): boolean;
  canWrite(path: string): boolean;
}

export interface VirtualFileSystemOptions {
  userId: string;
  appId: string;
  policy: FsPolicy;
  onSync?: (changes: FsChange[]) => void;
  onLog?: (line: string) => void;
  /** A write reached the disk and failed. Called once per path until it succeeds. */
  onWriteError?: (path: string, error: unknown) => void;
}

async function resolveFileHandle(
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean,
): Promise<FileSystemFileHandle> {
  const parts = path.split("/");
  const name = parts.pop();
  if (!name) throw new Error("empty file name");
  let dir = root;
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return dir.getFileHandle(name, { create });
}

async function removeFileHandle(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  const parts = path.split("/");
  const name = parts.pop();
  if (!name) return;
  let dir = root;
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create: false });
  }
  await dir.removeEntry(name);
}

async function resolveDirHandle(
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean,
): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  for (const part of path.split("/")) {
    if (!part) continue;
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return dir;
}

/**
 * Buffered virtual FS.
 *
 * - Metadata + small file contents live in RAM: list/exists/read are ~0ms.
 * - write() only touches the RAM buffer and marks the entry dirty.
 * - flush() persists to OPFS asynchronously (fire-and-forget queue) and emits
 *   fs.sync metadata so the shell can queue Supabase sync in phase 2.
 * - Auto flush: 2s after the first unsaved write per path, 2MB buffer, or explicit flushAll() on close.
 */
export class VirtualFileSystem {
  private readonly userId: string;
  private readonly appId: string;
  private readonly policy: FsPolicy;
  private readonly onSync?: (changes: FsChange[]) => void;
  private readonly onLog?: (line: string) => void;
  private readonly onWriteError?: VirtualFileSystemOptions["onWriteError"];
  private readonly failing = new Set<string>();

  private root: FileSystemDirectoryHandle | null = null;
  private readonly files = new Map<string, Entry>();
  private readonly dirs = new Set<string>();
  private readonly fds = new Map<number, OpenFd>();
  private readonly pathToFd = new Map<string, number>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private nextFd = 3;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: VirtualFileSystemOptions) {
    this.userId = normalizeScopeSegment(options.userId);
    this.appId = normalizeScopeSegment(options.appId);
    this.policy = options.policy;
    this.onSync = options.onSync;
    this.onLog = options.onLog;
    this.onWriteError = options.onWriteError;
  }

  async init(): Promise<void> {
    try {
      const opfsRoot = await navigator.storage.getDirectory();
      let dir = opfsRoot;
      // Sandboxed apps share the same home tree as the native Files/Editor/
      // Terminal apps: `storage/<user>/home` (their virtual root is `~`).
      // The app id still scopes permissions and logs, not the bytes on disk.
      for (const part of ["storage", this.userId, "home"]) {
        dir = await dir.getDirectoryHandle(part, { create: true });
      }
      this.root = dir;
      await this.preload(dir, "", { total: 0 });
    } catch (error) {
      this.root = null;
      this.onLog?.(`OPFS không khả dụng, chỉ dùng RAM: ${String(error)}`);
    }
  }

  private async preload(
    dir: FileSystemDirectoryHandle,
    prefix: string,
    counter: { total: number },
  ): Promise<void> {
    // FileSystemDirectoryHandle.async iteration is missing from lib.dom typings.
    const iterator = dir as unknown as AsyncIterableIterator<[string, FileSystemHandle]>;
    for await (const [name, handle] of iterator) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "directory") {
        this.dirs.add(path);
        try {
          await this.preload(handle as FileSystemDirectoryHandle, path, counter);
        } catch (error) {
          this.onLog?.(`Không đọc được thư mục ${path}: ${String(error)}`);
        }
        continue;
      }
      // One bad file must not switch the whole home folder to temporary memory.
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        if (file.size > MAX_PRELOAD_BYTES || counter.total + file.size > MAX_TOTAL_PRELOAD_BYTES) {
          this.setLoaded({ path, buffer: new Uint8Array(0), updatedAt: file.lastModified, dirty: false, oversize: true });
          continue;
        }
        const buffer = new Uint8Array(await file.arrayBuffer());
        counter.total += buffer.byteLength;
        this.setLoaded({ path, buffer, updatedAt: file.lastModified, dirty: false, oversize: false });
      } catch (error) {
        this.markUnreadable(path, error);
      }
    }
  }

  /** The app may have written this file while it was being read from disk. */
  private setLoaded(entry: Entry): void {
    if (!isUnsaved(this.files.get(entry.path))) this.files.set(entry.path, entry);
  }

  private markUnreadable(path: string, error: unknown): void {
    this.setLoaded({ path, buffer: new Uint8Array(0), updatedAt: 0, dirty: false, oversize: false, unreadable: true });
    this.onLog?.(`Không đọc được tệp ${path}: ${String(error)}`);
  }

  /**
   * Synchronize either specific changed relative paths or the entire `/home` tree.
   * Passing explicit paths updates only touched entries from OPFS instead of
   * wiping and reloading the whole RAM cache.
   */
  async syncPaths(rawPaths?: string[]): Promise<void> {
    if (!rawPaths) {
      await this.reload();
      return;
    }
    if (rawPaths.length === 0 || !this.root) return;

    for (const rawPath of rawPaths) {
      let path = "";
      try {
        path = normalizeVirtualPath(rawPath, { allowEmpty: true });
      } catch {
        continue;
      }
      if (!path) {
        await this.reload();
        return;
      }

      if (isUnsaved(this.files.get(path))) continue;

      try {
        const handle = await resolveFileHandle(this.root, path, false);
        const file = await handle.getFile();
        if (file.size > MAX_PRELOAD_BYTES) {
          this.setLoaded({
            path,
            buffer: new Uint8Array(0),
            updatedAt: file.lastModified,
            dirty: false,
            oversize: true,
          });
        } else {
          const buffer = new Uint8Array(await file.arrayBuffer());
          this.setLoaded({
            path,
            buffer,
            updatedAt: file.lastModified,
            dirty: false,
            oversize: false,
          });
        }
      } catch (error) {
        if ((error as Error)?.name === "NotReadableError") {
          this.markUnreadable(path, error);
          continue;
        }
        // Missing as a file: check if it exists as a directory or was deleted.
        try {
          const dirHandle = await resolveDirHandle(this.root, path, false);
          this.dirs.add(path);
          await this.preload(dirHandle, path, { total: 0 });
        } catch {
          if (!isUnsaved(this.files.get(path))) this.files.delete(path);
          this.dirs.delete(path);
          const prefix = `${path}/`;
          for (const key of [...this.files.keys()]) {
            if (key.startsWith(prefix) && !isUnsaved(this.files.get(key))) this.files.delete(key);
          }
          for (const key of [...this.dirs]) {
            if (key.startsWith(prefix)) this.dirs.delete(key);
          }
        }
      }
    }
  }

  /**
   * Re-read the shared home (cloud pull, native writes, clear). Content the app
   * has not saved yet stays, and so do the fds of files that still exist.
   */
  async reload(): Promise<void> {
    if (!this.root) return;
    await this.writeQueue;
    for (const [path, entry] of this.files) {
      if (!isUnsaved(entry)) this.files.delete(path);
    }
    this.dirs.clear();
    try {
      await this.preload(this.root, "", { total: 0 });
    } catch (error) {
      this.onLog?.(`fs reload failed: ${String(error)}`);
    }
    for (const [fd, open] of this.fds) {
      if (this.files.has(open.path)) continue;
      this.fds.delete(fd);
      this.pathToFd.delete(open.path);
    }
  }

  open(rawPath: string, rawMode: string): number {
    const path = normalizeVirtualPath(rawPath);
    const mode: FileMode = rawMode === "r" || rawMode === "w" ? rawMode : "rw";
    const requiresRead = mode !== "w";
    const requiresWrite = mode !== "r";
    if (requiresRead && !this.policy.canRead(path)) throw new Error(`read denied: ${path}`);
    if (requiresWrite && !this.policy.canWrite(path)) throw new Error(`write denied: ${path}`);

    const existingFd = this.pathToFd.get(path);
    if (existingFd !== undefined) {
      const open = this.fds.get(existingFd);
      if (open) {
        const hasRead = open.mode !== "w";
        const hasWrite = open.mode !== "r";
        if ((!requiresRead || hasRead) && (!requiresWrite || hasWrite)) return existingFd;
        // Widen only after the permission checks above already passed.
        open.mode = "rw";
        return existingFd;
      }
    }

    let entry = this.files.get(path);
    if (!entry) {
      if (!requiresWrite) throw new Error(`no such file: ${path}`);
      entry = { path, buffer: new Uint8Array(0), updatedAt: Date.now(), dirty: false, oversize: false };
      this.files.set(path, entry);
    }
    if (requiresRead || entry.unreadable) assertLoaded(entry);

    const fd = this.nextFd++;
    this.fds.set(fd, { path, mode });
    this.pathToFd.set(path, fd);
    return fd;
  }

  read(fd: number): string {
    const open = this.fds.get(fd);
    if (!open) throw new Error(`invalid fd: ${fd}`);
    if (open.mode === "w") throw new Error("file opened write-only");
    if (!this.policy.canRead(open.path)) throw new Error(`read denied: ${open.path}`);
    const entry = this.entryForFd(fd);
    assertLoaded(entry);
    if (entry.decodedText === undefined) {
      entry.decodedText = TEXT_DECODER.decode(entry.buffer);
    }
    return entry.decodedText;
  }

  write(fd: number, data: string): void {
    const open = this.fds.get(fd);
    if (!open) throw new Error(`invalid fd: ${fd}`);
    if (open.mode === "r") throw new Error("file opened read-only");
    if (!this.policy.canWrite(open.path)) throw new Error(`write denied: ${open.path}`);
    const entry = this.entryForFd(fd);
    if (typeof data !== "string") throw new Error("data must be a string");

    const encoded = TEXT_ENCODER.encode(data);
    if (encoded.byteLength > MAX_FILE_BYTES) throw new Error("file exceeds 10MB limit");

    entry.buffer = encoded;
    entry.decodedText = data;
    entry.dirty = true;
    entry.oversize = false;
    entry.updatedAt = Date.now();

    if (encoded.byteLength >= AUTO_FLUSH_BYTES) {
      this.flush(fd);
      return;
    }
    // Keep a running timer, so a file written all the time still reaches the disk. After a failed
    // write the running timer is the long retry one, so start again.
    if (!this.timers.has(entry.path) || this.failing.has(entry.path)) this.scheduleAutoFlush(entry.path);
  }

  flush(fd: number): void {
    const entry = this.entryForFd(fd);
    this.flushEntry(entry);
  }

  close(fd: number): void {
    const open = this.fds.get(fd);
    if (!open) return;
    const entry = this.files.get(open.path);
    if (entry) this.flushEntry(entry);
    this.fds.delete(fd);
    this.pathToFd.delete(open.path);
  }

  exists(rawPath: string): boolean {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canRead(path)) return false;
    return this.files.has(path) || this.dirs.has(path);
  }

  readText(rawPath: string): string {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canRead(path)) throw new Error(`read denied: ${path}`);
    const entry = this.files.get(path);
    if (!entry) throw new Error(`no such file: ${path}`);
    assertLoaded(entry);
    if (entry.decodedText === undefined) {
      entry.decodedText = TEXT_DECODER.decode(entry.buffer);
    }
    return entry.decodedText;
  }

  writeText(rawPath: string, data: string): void {
    const fd = this.open(rawPath, "w");
    try {
      this.write(fd, data);
      this.flush(fd);
    } finally {
      this.close(fd);
    }
  }

  readBytes(rawPath: string): Uint8Array {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canRead(path)) throw new Error(`read denied: ${path}`);
    const entry = this.files.get(path);
    if (!entry) throw new Error(`no such file: ${path}`);
    assertLoaded(entry);
    return entry.buffer.slice();
  }

  writeBytes(rawPath: string, bytes: Uint8Array): void {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canWrite(path)) throw new Error(`write denied: ${path}`);
    if (!(bytes instanceof Uint8Array)) throw new Error("bytes must be a Uint8Array");
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error("file exceeds 10MB limit");
    const copy = bytes.slice();
    const existing = this.files.get(path);
    if (existing?.unreadable) assertLoaded(existing);
    const entry: Entry = existing ?? {
      path,
      buffer: copy,
      decodedText: undefined,
      updatedAt: Date.now(),
      dirty: true,
      oversize: false,
    };
    entry.buffer = copy;
    entry.decodedText = undefined;
    entry.dirty = true;
    entry.oversize = false;
    entry.updatedAt = Date.now();
    this.files.set(path, entry);
    this.flushEntry(entry);
  }

  appendText(rawPath: string, data: string): void {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canWrite(path)) throw new Error(`write denied: ${path}`);
    const existing = this.files.get(path);
    if (existing && !this.policy.canRead(path)) throw new Error(`read denied: ${path}`);
    // Without the current content, appending would replace the whole file.
    if (existing) assertLoaded(existing);
    const current = existing ? (existing.decodedText ?? TEXT_DECODER.decode(existing.buffer)) : "";
    this.writeText(path, current + data);
  }

  copy(rawSrc: string, rawDest: string): void {
    const src = normalizeVirtualPath(rawSrc);
    const dest = normalizeVirtualPath(rawDest);
    if (!this.policy.canRead(src)) throw new Error(`read denied: ${src}`);
    if (!this.policy.canWrite(dest)) throw new Error(`write denied: ${dest}`);
    if (src === dest) {
      if (!this.files.has(src)) throw new Error(`no such file: ${src}`);
      return;
    }
    const bytes = this.readBytes(src);
    this.writeBytes(dest, bytes);
  }

  move(rawSrc: string, rawDest: string): void {
    const src = normalizeVirtualPath(rawSrc);
    const dest = normalizeVirtualPath(rawDest);
    if (!this.policy.canRead(src)) throw new Error(`read denied: ${src}`);
    if (!this.policy.canWrite(src)) throw new Error(`write denied: ${src}`);
    if (!this.policy.canWrite(dest)) throw new Error(`write denied: ${dest}`);
    if (!this.files.has(src)) throw new Error(`no such file: ${src}`);
    if (src === dest) return;
    const bytes = this.readBytes(src);
    this.writeBytes(dest, bytes);
    this.remove(src);
  }

  rename(rawSrc: string, rawDest: string): void {
    this.move(rawSrc, rawDest);
  }

  writeAtomic(rawPath: string, data: string): { ok: boolean; path: string; bytes: number; error?: string } {
    try {
      const path = normalizeVirtualPath(rawPath);
      const encoded = TEXT_ENCODER.encode(data);
      if (encoded.byteLength > MAX_FILE_BYTES) {
        return { ok: false, path, bytes: 0, error: "file exceeds 10MB limit" };
      }
      this.writeText(path, data);
      return { ok: true, path, bytes: encoded.byteLength };
    } catch (error) {
      return { ok: false, path: String(rawPath ?? ""), bytes: 0, error: String(error) };
    }
  }

  mkdir(rawPath: string): number {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canWrite(path)) throw new Error(`mkdir denied: ${path}`);
    const created = !this.dirs.has(path);
    this.dirs.add(path);
    this.enqueue(async () => {
      if (this.root) await resolveDirHandle(this.root, path, true);
    });
    return created ? 1 : 0;
  }

  stat(rawPath: string): string {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canRead(path)) return "";
    const entry = this.files.get(path);
    if (entry) {
      return JSON.stringify({
        path,
        kind: "file",
        size: entry.buffer.byteLength,
        updatedAt: entry.updatedAt,
      });
    }
    if (this.dirs.has(path) || this.isImplicitDir(path)) {
      return JSON.stringify({ path, kind: "dir", size: 0, updatedAt: 0 });
    }
    return "";
  }

  private isImplicitDir(path: string): boolean {
    const prefix = `${path}/`;
    return [...this.files.keys()].some((key) => key.startsWith(prefix));
  }

  list(rawDir: string): VirtualDirEntry[] {
    const dir = normalizeVirtualPath(rawDir, { allowEmpty: true });
    if (!this.policy.canRead(dir || "/")) return [];

    const prefix = dir ? `${dir}/` : "";
    const out: VirtualDirEntry[] = [];
    const seenDirs = new Set<string>();

    const addDir = (name: string) => {
      if (!name || seenDirs.has(name)) return;
      const fullPath = `${prefix}${name}`;
      if (!this.policy.canRead(fullPath)) return;
      seenDirs.add(name);
      out.push({ path: fullPath, kind: "dir", size: 0, updatedAt: 0 });
    };

    for (const entry of this.files.values()) {
      if (!entry.path.startsWith(prefix)) continue;
      if (!this.policy.canRead(entry.path)) continue;
      const rest = entry.path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) {
        out.push({
          path: entry.path,
          kind: "file",
          size: entry.buffer.byteLength,
          updatedAt: entry.updatedAt,
        });
      } else {
        addDir(rest.slice(0, slash));
      }
    }

    for (const path of this.dirs) {
      if (!path.startsWith(prefix) || path === dir) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf("/");
      addDir(slash === -1 ? rest : rest.slice(0, slash));
    }

    // Directories first, then files; stable for the shell and tests.
    return out.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.path.localeCompare(b.path);
    });
  }

  remove(rawPath: string): boolean {
    const path = normalizeVirtualPath(rawPath);
    if (!this.policy.canWrite(path)) throw new Error(`delete denied: ${path}`);

    const dirPrefix = `${path}/`;
    const nestedFiles = [...this.files.keys()].filter((key) => key.startsWith(dirPrefix));
    const nestedDirs = [...this.dirs].filter((key) => key === path || key.startsWith(dirPrefix));
    const existed = this.files.delete(path) || this.dirs.delete(path) || nestedFiles.length > 0 || nestedDirs.length > 0;

    for (const key of [...nestedFiles, ...nestedDirs]) {
      this.files.delete(key);
      this.dirs.delete(key);
      const fd = this.pathToFd.get(key);
      if (fd !== undefined) {
        this.fds.delete(fd);
        this.pathToFd.delete(key);
      }
      const timer = this.timers.get(key);
      if (timer !== undefined) {
        clearTimeout(timer);
        this.timers.delete(key);
      }
    }

    const fd = this.pathToFd.get(path);
    if (fd !== undefined) {
      this.fds.delete(fd);
      this.pathToFd.delete(path);
    }
    const timer = this.timers.get(path);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(path);
    }

    if (existed) {
      const removedAt = Date.now();
      this.enqueue(async () => {
        if (this.root) {
          const parts = path.split("/");
          const name = parts.pop();
          if (name) {
            const parent = await resolveDirHandle(this.root, parts.join("/"), false);
            await parent.removeEntry(name, { recursive: nestedFiles.length > 0 || nestedDirs.length > 0 });
          }
        }
        this.onSync?.([{ path, size: 0, updatedAt: removedAt, kind: "remove" }]);
      });
    }
    return existed;
  }

  flushAll(): void {
    for (const entry of this.files.values()) {
      if (entry.dirty) this.flushEntry(entry);
    }
  }

  async drain(): Promise<void> {
    await this.writeQueue;
  }

  private entryForFd(fd: number): Entry {
    const open = this.fds.get(fd);
    if (!open) throw new Error(`invalid fd: ${fd}`);
    const entry = this.files.get(open.path);
    if (!entry) throw new Error(`unmapped fd: ${fd}`);
    return entry;
  }

  private scheduleAutoFlush(path: string, delayMs = AUTO_FLUSH_MS): void {
    const existing = this.timers.get(path);
    if (existing !== undefined) clearTimeout(existing);
    this.timers.set(
      path,
      setTimeout(() => {
        this.timers.delete(path);
        const entry = this.files.get(path);
        if (entry) this.flushEntry(entry);
      }, delayMs),
    );
  }

  private flushEntry(entry: Entry): void {
    const timer = this.timers.get(entry.path);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(entry.path);
    }
    if (!entry.dirty) return;
    entry.dirty = false;
    const updatedAt = Date.now();
    entry.updatedAt = updatedAt;
    const snapshot = entry.buffer.slice();
    const path = entry.path;
    const size = snapshot.byteLength;

    entry.pending = (entry.pending ?? 0) + 1;
    this.enqueue(async () => {
      try {
        if (this.root) {
          const handle = await resolveFileHandle(this.root, path, true);
          const writable = await handle.createWritable();
          await writable.write(snapshot);
          await writable.close();
        }
      } catch (error) {
        entry.pending! -= 1;
        this.handleWriteFailure(entry, error);
        throw error;
      }
      entry.pending! -= 1;
      this.failing.delete(path);
      this.onSync?.([{ path, size, updatedAt }]);
    });
  }

  /** Disk full or file locked: keep the content and try again later or on close. */
  private handleWriteFailure(entry: Entry, error: unknown): void {
    if (this.files.get(entry.path) !== entry) return;
    if (!isUnsaved(entry)) {
      entry.dirty = true;
      this.scheduleAutoFlush(entry.path, RETRY_FLUSH_MS);
    }
    if (this.failing.has(entry.path)) return;
    this.failing.add(entry.path);
    this.onWriteError?.(entry.path, error);
  }

  private enqueue(task: () => Promise<void>): void {
    this.writeQueue = this.writeQueue
      .then(task)
      .catch((error) => this.onLog?.(`fs persist failed: ${String(error)}`));
  }
}
