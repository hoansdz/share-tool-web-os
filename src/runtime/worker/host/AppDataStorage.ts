import type { VirtualDirEntry } from "../../contracts/fs";
import { normalizeScopeSegment, normalizeVirtualPath } from "./PathSandbox";

const STATE_KEY = /^[A-Za-z0-9_.:-]{1,64}$/;
const MAX_STATE_KEYS = 256;
const MAX_STATE_VALUE = 64_000;
const MAX_DATA_FILE_BYTES = 10 * 1024 * 1024;
const MAX_APP_DATA_BYTES = 200 * 1024 * 1024;
const STATE_FLUSH_MS = 150;
/** An app that changes state all the time is still saved this often. */
const STATE_MAX_WAIT_MS = 2_000;
const RETRY_WRITE_MS = 15_000;
const STATE_FILENAME = "state.json";
const DATA_DIRNAME = "files";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

interface DataEntry {
  path: string;
  buffer: Uint8Array;
  decodedText?: string;
  updatedAt: number;
}

export interface AppDataStorageOptions {
  userId: string;
  appId: string;
  /** Optional custom OPFS storage directory provider (used in tests). */
  getRootDir?: () => Promise<FileSystemDirectoryHandle | null>;
  onLog?: (line: string) => void;
  /** A write failed. Called once per path until it succeeds. */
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

async function removeEntryByPath(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  const parts = path.split("/");
  const name = parts.pop();
  if (!name) return;
  let dir = root;
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create: false });
  }
  await dir.removeEntry(name, { recursive: true });
}

/** Best effort: keep the bytes on disk as `<path>.bak` before they are replaced. */
async function backupFile(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  try {
    const source = await (await resolveFileHandle(root, path, false)).getFile();
    const bytes = await source.arrayBuffer();
    const writable = await (await resolveFileHandle(root, `${path}.bak`, true)).createWritable();
    await writable.write(bytes);
    await writable.close();
  } catch {
    /* missing or still unreadable */
  }
}

/**
 * Isolated per-app persistent storage under `storage/<userId>/appdata/<appId>/`.
 *
 * - `state.json` persists `os.state` across app restarts and reloads.
 * - `files/` holds private app files (`os.data.*`) and tables (`os.table.*`),
 *   completely separate from shared `/home` so user folders remain clean.
 */
export class AppDataStorage {
  private readonly userId: string;
  private readonly appId: string;
  private readonly customGetRootDir?: AppDataStorageOptions["getRootDir"];
  private readonly onLog?: (line: string) => void;
  private readonly onWriteError?: AppDataStorageOptions["onWriteError"];

  private appRoot: FileSystemDirectoryHandle | null = null;
  private filesRoot: FileSystemDirectoryHandle | null = null;

  private readonly stateMap = new Map<string, string>();
  private readonly files = new Map<string, DataEntry>();
  private readonly dirs = new Set<string>();
  /** Files that exist on disk but could not be read when the app started. */
  private readonly unreadable = new Set<string>();
  private stateNeedsBackup = false;

  private stateDirtySince = 0;
  private stateTimer: ReturnType<typeof setTimeout> | null = null;
  private stateDirty = false;
  private stateFailing = false;
  /** Files whose latest content is only in RAM because the disk refused it. */
  private readonly failedFiles = new Set<string>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: AppDataStorageOptions) {
    this.userId = normalizeScopeSegment(options.userId);
    this.appId = normalizeScopeSegment(options.appId);
    this.customGetRootDir = options.getRootDir;
    this.onLog = options.onLog;
    this.onWriteError = options.onWriteError;
  }

  async init(): Promise<void> {
    try {
      let base: FileSystemDirectoryHandle | null = null;
      if (this.customGetRootDir) {
        base = await this.customGetRootDir();
      } else if (typeof navigator !== "undefined" && navigator.storage?.getDirectory) {
        base = await navigator.storage.getDirectory();
      }
      if (!base) return;

      let dir = base;
      for (const part of ["storage", this.userId, "appdata", this.appId]) {
        dir = await dir.getDirectoryHandle(part, { create: true });
      }
      this.appRoot = dir;
      this.filesRoot = await dir.getDirectoryHandle(DATA_DIRNAME, { create: true });

      await this.loadPersistedState();
      await this.preloadFiles(this.filesRoot, "");
    } catch (error) {
      this.appRoot = null;
      this.filesRoot = null;
      this.onLog?.(`AppData OPFS không khả dụng, dùng bộ nhớ tạm: ${String(error)}`);
    }
  }

  /* ------------------------------ state ------------------------------ */

  getState(key: string): string {
    return this.stateMap.get(assertStateKey(key)) ?? "";
  }

  hasState(key: string): boolean {
    return this.stateMap.has(assertStateKey(key));
  }

  listStateKeys(): string[] {
    return [...this.stateMap.keys()].sort((a, b) => a.localeCompare(b));
  }

  setState(key: string, value: string): void {
    const validKey = assertStateKey(key);
    if (typeof value !== "string" || value.length > MAX_STATE_VALUE) {
      throw new Error("state value too large");
    }
    if (!this.stateMap.has(validKey) && this.stateMap.size >= MAX_STATE_KEYS) {
      throw new Error("state is full");
    }
    if (this.stateMap.get(validKey) === value) return;
    this.stateMap.set(validKey, value);
    this.scheduleStateFlush();
  }

  removeState(key: string): void {
    const validKey = assertStateKey(key);
    if (!this.stateMap.delete(validKey)) return;
    this.scheduleStateFlush();
  }

  clearState(): void {
    if (this.stateMap.size === 0) return;
    this.stateMap.clear();
    this.scheduleStateFlush();
  }

  /* ------------------------------ files ------------------------------ */

  exists(rawPath: string): boolean {
    const path = normalizeVirtualPath(rawPath);
    return this.files.has(path) || this.dirs.has(path) || this.unreadable.has(path);
  }

  readText(rawPath: string): string {
    const path = normalizeVirtualPath(rawPath);
    const entry = this.files.get(path);
    if (!entry) throw this.missingFileError(path);
    if (entry.decodedText === undefined) {
      entry.decodedText = TEXT_DECODER.decode(entry.buffer);
    }
    return entry.decodedText;
  }

  writeText(rawPath: string, data: string): void {
    if (typeof data !== "string") throw new Error("data must be a string");
    const path = normalizeVirtualPath(rawPath);
    const bytes = TEXT_ENCODER.encode(data);
    this.assertFits(path, bytes.byteLength);
    this.ensureParentDirs(path);
    const snapshot = new Uint8Array(bytes);
    this.files.set(path, {
      path,
      buffer: snapshot,
      decodedText: data,
      updatedAt: Date.now(),
    });
    this.enqueueFileWrite(path, snapshot);
  }

  readBytes(rawPath: string): Uint8Array {
    const path = normalizeVirtualPath(rawPath);
    const entry = this.files.get(path);
    if (!entry) throw this.missingFileError(path);
    return entry.buffer.slice();
  }

  writeBytes(rawPath: string, bytes: Uint8Array): void {
    if (!(bytes instanceof Uint8Array)) throw new Error("bytes must be a Uint8Array");
    const path = normalizeVirtualPath(rawPath);
    this.assertFits(path, bytes.byteLength);
    this.ensureParentDirs(path);
    const snapshot = bytes.slice();
    this.files.set(path, {
      path,
      buffer: snapshot,
      decodedText: undefined,
      updatedAt: Date.now(),
    });
    this.enqueueFileWrite(path, snapshot);
  }

  clear(): void {
    const allPaths = [...this.files.keys(), ...this.unreadable];
    this.unreadable.clear();
    this.files.clear();
    this.dirs.clear();
    if (allPaths.length === 0) return;
    this.enqueueOp(async (root) => {
      const iterator = root as unknown as AsyncIterableIterator<[string, FileSystemHandle]>;
      const names: string[] = [];
      for await (const [name] of iterator) names.push(name);
      for (const name of names) {
        try {
          await root.removeEntry(name, { recursive: true });
        } catch {
          /* already missing */
        }
      }
    });
  }

  usage(): number {
    let total = 0;
    for (const entry of this.files.values()) {
      total += entry.buffer.byteLength;
    }
    return total;
  }

  mkdir(rawPath: string): number {
    const path = normalizeVirtualPath(rawPath);
    if (this.files.has(path) || this.unreadable.has(path)) throw new Error(`file exists at path: ${path}`);
    if (this.dirs.has(path)) return 0;
    this.ensureParentDirs(path);
    this.dirs.add(path);
    this.enqueueOp(async (root) => {
      let dir = root;
      for (const seg of path.split("/")) {
        dir = await dir.getDirectoryHandle(seg, { create: true });
      }
    });
    return 1;
  }

  remove(rawPath: string): boolean {
    const path = normalizeVirtualPath(rawPath);
    let removed = false;
    if (this.files.delete(path)) removed = true;
    const prefix = `${path}/`;
    for (const filePath of [...this.unreadable]) {
      if (filePath !== path && !filePath.startsWith(prefix)) continue;
      this.unreadable.delete(filePath);
      removed = true;
    }
    for (const filePath of [...this.files.keys()]) {
      if (filePath.startsWith(prefix)) {
        this.files.delete(filePath);
        removed = true;
      }
    }
    if (this.dirs.delete(path)) removed = true;
    for (const dirPath of [...this.dirs]) {
      if (dirPath.startsWith(prefix)) {
        this.dirs.delete(dirPath);
        removed = true;
      }
    }
    if (removed) {
      this.enqueueOp(async (root) => {
        try {
          await removeEntryByPath(root, path);
        } catch {
          /* already missing */
        }
      });
    }
    return removed;
  }

  list(rawDir: string): VirtualDirEntry[] {
    const dir = normalizeVirtualPath(rawDir, { allowEmpty: true });
    const prefix = dir ? `${dir}/` : "";
    const out = new Map<string, VirtualDirEntry>();

    for (const d of this.dirs) {
      if (!d.startsWith(prefix)) continue;
      const rest = d.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      out.set(d, { path: d, kind: "dir", size: 0, updatedAt: 0 });
    }

    for (const path of this.unreadable) {
      const rest = path.slice(prefix.length);
      if (path.startsWith(prefix) && !rest.includes("/")) out.set(path, { path, kind: "file", size: 0, updatedAt: 0 });
    }

    for (const entry of this.files.values()) {
      if (!entry.path.startsWith(prefix)) continue;
      const rest = entry.path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash !== -1) {
        const childDir = `${prefix}${rest.slice(0, slash)}`;
        if (!out.has(childDir)) out.set(childDir, { path: childDir, kind: "dir", size: 0, updatedAt: 0 });
        continue;
      }
      out.set(entry.path, {
        path: entry.path,
        kind: "file",
        size: entry.buffer.byteLength,
        updatedAt: entry.updatedAt,
      });
    }

    return [...out.values()].sort((a, b) =>
      a.kind !== b.kind ? (a.kind === "dir" ? -1 : 1) : a.path.localeCompare(b.path),
    );
  }

  stat(rawPath: string): string {
    const path = normalizeVirtualPath(rawPath, { allowEmpty: true });
    if (!path) return JSON.stringify({ path: "", kind: "dir", size: 0, updatedAt: 0 });
    const file = this.files.get(path);
    if (file) {
      return JSON.stringify({
        path: file.path,
        kind: "file",
        size: file.buffer.byteLength,
        updatedAt: file.updatedAt,
      });
    }
    if (this.unreadable.has(path)) {
      return JSON.stringify({ path, kind: "file", size: 0, updatedAt: 0 });
    }
    if (this.dirs.has(path)) {
      return JSON.stringify({ path, kind: "dir", size: 0, updatedAt: 0 });
    }
    return "";
  }

  async drain(): Promise<void> {
    if (this.stateTimer !== null) {
      clearTimeout(this.stateTimer);
      this.stateTimer = null;
    }
    this.retryFailedWrites();
    await this.writeQueue;
  }

  /* ----------------------------- internals ----------------------------- */

  private retryFailedWrites(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.stateDirty) this.flushStateNow();
    for (const path of this.failedFiles) {
      const entry = this.files.get(path);
      if (entry) this.enqueueFileWrite(path, entry.buffer);
      else this.failedFiles.delete(path);
    }
  }

  private scheduleRetry(): void {
    this.retryTimer ??= setTimeout(() => this.retryFailedWrites(), RETRY_WRITE_MS);
  }

  private missingFileError(path: string): Error {
    return new Error(this.unreadable.has(path)
      ? `app data file could not be read: ${path}`
      : `no such app data file: ${path}`);
  }

  private async loadPersistedState(): Promise<void> {
    if (!this.appRoot) return;
    try {
      const handle = await this.appRoot.getFileHandle(STATE_FILENAME, { create: false });
      const file = await handle.getFile();
      const raw = await file.text();
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid state.json");
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (STATE_KEY.test(k) && typeof v === "string" && v.length <= MAX_STATE_VALUE) {
          this.stateMap.set(k, v);
        }
      }
    } catch (error) {
      // state.json does not exist yet on first launch.
      if ((error as Error)?.name === "NotFoundError") return;
      this.stateNeedsBackup = true;
      this.onLog?.(`Không đọc được state.json, sẽ giữ bản cũ ở state.json.bak: ${String(error)}`);
    }
  }

  private async preloadFiles(dir: FileSystemDirectoryHandle, prefix: string): Promise<void> {
    const iterator = dir as unknown as AsyncIterableIterator<[string, FileSystemHandle]>;
    for await (const [name, handle] of iterator) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "directory") {
        this.dirs.add(path);
        try {
          await this.preloadFiles(handle as FileSystemDirectoryHandle, path);
        } catch (error) {
          this.onLog?.(`Không đọc được thư mục dữ liệu ${path}: ${String(error)}`);
        }
        continue;
      }
      // One bad file must not switch the whole app to temporary memory.
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        if (file.size > MAX_DATA_FILE_BYTES) {
          this.unreadable.add(path);
          this.onLog?.(`Tệp dữ liệu ${path} lớn hơn ${MAX_DATA_FILE_BYTES / 1024 / 1024} MB nên không được nạp`);
          continue;
        }
        const buffer = new Uint8Array(await file.arrayBuffer());
        this.files.set(path, {
          path,
          buffer,
          updatedAt: file.lastModified,
        });
      } catch (error) {
        this.unreadable.add(path);
        this.onLog?.(`Không đọc được tệp dữ liệu ${path}: ${String(error)}`);
      }
    }
  }

  private scheduleStateFlush(): void {
    const now = Date.now();
    if (this.stateTimer === null) this.stateDirtySince = now;
    else clearTimeout(this.stateTimer);
    this.stateDirty = true;
    const delay = Math.max(0, Math.min(STATE_FLUSH_MS, this.stateDirtySince + STATE_MAX_WAIT_MS - now));
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.flushStateNow();
    }, delay);
  }

  private flushStateNow(): void {
    this.stateDirty = false;
    const obj: Record<string, string> = {};
    for (const [k, v] of this.stateMap.entries()) {
      obj[k] = v;
    }
    const serialized = JSON.stringify(obj, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      if (!this.appRoot) return;
      if (this.stateNeedsBackup) {
        this.stateNeedsBackup = false;
        await backupFile(this.appRoot, STATE_FILENAME);
      }
      try {
        const handle = await this.appRoot.getFileHandle(STATE_FILENAME, { create: true });
        const writable = await handle.createWritable();
        await writable.write(serialized);
        await writable.close();
        this.stateFailing = false;
      } catch (error) {
        this.onLog?.(`Không ghi được state.json của ứng dụng: ${String(error)}`);
        this.stateDirty = true;
        this.scheduleRetry();
        if (!this.stateFailing) this.onWriteError?.(STATE_FILENAME, error);
        this.stateFailing = true;
      }
    });
  }

  private assertFits(path: string, size: number): void {
    if (size > MAX_DATA_FILE_BYTES) {
      throw new Error(`QUOTA_EXCEEDED: tệp dữ liệu vượt quá ${MAX_DATA_FILE_BYTES / 1024 / 1024} MB`);
    }
    // Shrinking a file is always allowed, or a full app could never free space.
    const replaced = this.files.get(path)?.buffer.byteLength ?? 0;
    if (size > replaced && this.usage() - replaced + size > MAX_APP_DATA_BYTES) {
      throw new Error(`QUOTA_EXCEEDED: ứng dụng đã dùng hết ${MAX_APP_DATA_BYTES / 1024 / 1024} MB dữ liệu`);
    }
  }

  private ensureParentDirs(path: string): void {
    const parts = path.split("/");
    parts.pop();
    let curr = "";
    for (const seg of parts) {
      curr = curr ? `${curr}/${seg}` : seg;
      this.dirs.add(curr);
    }
  }

  private enqueueFileWrite(path: string, bytes: Uint8Array): void {
    const needsBackup = this.unreadable.delete(path);
    this.enqueueOp(async (root) => {
      if (needsBackup) await backupFile(root, path);
      try {
        const handle = await resolveFileHandle(root, path, true);
        const writable = await handle.createWritable();
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        await writable.write(copy);
        await writable.close();
        this.failedFiles.delete(path);
      } catch (error) {
        // Removed or replaced since: only the latest content is worth keeping.
        if (this.files.get(path)?.buffer === bytes) {
          const reported = this.failedFiles.has(path);
          this.failedFiles.add(path);
          this.scheduleRetry();
          if (!reported) this.onWriteError?.(path, error);
        }
        throw error;
      }
    });
  }

  private enqueueOp(op: (filesRoot: FileSystemDirectoryHandle) => Promise<void>): void {
    this.writeQueue = this.writeQueue.then(async () => {
      if (!this.filesRoot) return;
      try {
        await op(this.filesRoot);
      } catch (error) {
        this.onLog?.(`Lỗi ghi AppData: ${String(error)}`);
      }
    });
  }
}

function assertStateKey(key: string): string {
  if (typeof key !== "string" || !STATE_KEY.test(key)) {
    throw new Error(`invalid state key: ${key}`);
  }
  return key;
}
