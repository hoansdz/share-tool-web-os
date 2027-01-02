import { HOME, dirname, isInside, joinPath, normalizeFsPath } from "@/lib/path";
import { LOCAL_SCOPE, sanitizeUserScopeId, type PermissionKey } from "@/lib/permissions";
import {
  downloadFileFromSupabaseUsers,
  flushUserSyncQueue,
  listSupabaseUserObjects,
  queueUserFileUpload,
  queueUserFileDelete,
  queueUserFileMove,
  type RemoteUserObject,
} from "@/lib/supabase-storage";
import { computeContentHash, getKnownRemoteHash, hydrateSyncQueue, listSyncOperations, setKnownRemoteHash } from "@/lib/sync-queue";
import { useAuthStore } from "@/store/auth-store";

export interface FsEntry {
  name: string;
  path: string;
  kind: "file" | "dir";
  size: number;
  modifiedAt: number;
}

export interface FsStats {
  files: number;
  dirs: number;
  bytes: number;
}

export type FsChangeKind = "write" | "remove" | "dir";

export interface FsChangeEvent {
  path: string;
  kind: FsChangeKind;
  /** `sandbox:<instanceId>` for sandbox writes, `system` for global changes. */
  source?: string;
  /** Set on `remove` when the file or folder was moved or renamed, not deleted. */
  movedTo?: string;
}

export type FsListener = (change: FsChangeEvent) => void;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Shown as the total for personal storage; writes are not blocked at this size. */
export const PERSONAL_STORAGE_BYTES = 200 * 1024 * 1024;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

const SEED_MARKER = "/home/README.md";

export const HELLO_SAMPLE_ATL = `// Ứng dụng Autolang chuẩn — gắn trực tiếp onChange / onClick lên từng widget
@import("os/fs")

class HelloApp extends Application {
    var path: String = "Documents/hello.txt"
    var text: String = ""

    constructor() {
        super()
        this.text = OsState.get("hello.text")
    }

    @override
    fun onCreate() {
        if (this.text == "" && OsFs.exists(this.path)) {
            this.text = OsFs.readText(this.path)
            OsState.set("hello.text", this.text)
        }
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("Xin chào từ Autolang"),
            Muted("Tệp: " + this.path),
            TextArea(label = "Nội dung", value = this.text, rows = 10, onChange = { next ->
                this.text = next
                OsState.set("hello.text", next)
                OsWindow.setDirty(true)
            }),
            Row([
                Button(label = "Lưu", modifier = Modifier(fill = 1), onClick = {
                    OsFs.writeText(this.path, this.text)
                    OsWindow.setDirty(false)
                    Os.notify("Đã lưu ~/" + this.path)
                })
            ])
        ])
    }
}
`;

export const SEED_README_DEFAULT = `# WebOS`;

const SEED_FILES: Record<string, string> = {
  "/home/README.md": `# WebOS

Chào mừng tới không gian làm việc WebOS.

- **Tệp tin** duyệt và quản lý toàn bộ cây thư mục.
- **Editor** mở, chỉnh sửa và định dạng mọi tệp văn bản/mã nguồn.
- **Terminal** chạy lệnh trực tiếp trên cùng cây thư mục.
- **App Studio** soạn thảo mã nguồn, chạy lệnh và tạo ứng dụng mới.
`,
  "/home/Documents/chao-mung.md": `# Sổ tay nhanh

## Phím tắt
- Ctrl+S lưu tệp đang mở
- Ctrl+F tìm, Ctrl+H thay thế
- Ctrl+N tệp mới, Ctrl+O mở tệp
- Ctrl+W đóng tab

## Gợi ý
Mở Terminal và thử \`ls\`, \`tree\`, \`cat README.md\`.
`,
  "/home/Documents/ke-hoach.txt": `Kế hoạch tuần này
1. Sắp xếp tài liệu trong Tệp tin và Soạn thảo.
2. Thử lệnh quản lý thư mục trong Terminal.
3. Mở Kho ứng dụng để cài thêm tiện ích.
4. Viết một ứng dụng mới dùng chuẩn Application + onBuild(): Widget trong App Studio.
`,
  "/home/Projects/hello.atl": HELLO_SAMPLE_ATL,
  "/home/Projects/notes.md": `# Ghi chú dự án

- Engine Autolang chạy WASM trong Worker.
- UI là JSON khai báo, không có DOM trong sandbox.
- Modifier lo phần layout: padding, fill, width, rounded, align.
`,
};

interface BackendEntry {
  kind: "file" | "dir";
  text: string;
  size?: number;
  modifiedAt: number;
}

interface Backend {
  setScope?(userId: string): void;
  init(): Promise<void>;
  list(dir: string): Promise<FsEntry[]>;
  stat(path: string): Promise<BackendEntry | null>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string, recursive: boolean): Promise<void>;
  snapshot?(): Record<string, BackendEntry>;
  readScopeFiles?(scope: string): Promise<Array<{ path: string; text: string }>>;
}

/* ------------------------------ memory ------------------------------ */

class MemoryBackend implements Backend {
  private readonly scopedNodes = new Map<string, Map<string, BackendEntry>>();
  private nodes = new Map<string, BackendEntry>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private userId: string = LOCAL_SCOPE;

  constructor() {
    this.scopedNodes.set(this.userId, this.nodes);
  }

  setScope(userId: string): void {
    this.userId = sanitizeUserScopeId(userId);
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    let bucket = this.scopedNodes.get(this.userId);
    if (!bucket) {
      bucket = new Map<string, BackendEntry>();
      this.scopedNodes.set(this.userId, bucket);
    }
    this.nodes = bucket;
  }

  async init(): Promise<void> {
    if (this.nodes.size === 0) {
      await this.restore();
    }
    if (!this.nodes.has(HOME)) {
      this.nodes.set(HOME, { kind: "dir", text: "", modifiedAt: Date.now() });
    }
  }

  async list(dir: string): Promise<FsEntry[]> {
    const normalized = normalizeFsPath(dir);
    const prefix = `${normalized}/`;
    const entries: FsEntry[] = [];
    for (const [path, node] of this.nodes) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      entries.push({
        name: rest,
        path,
        kind: node.kind,
        size: node.kind === "file" ? ENCODER.encode(node.text).byteLength : 0,
        modifiedAt: node.modifiedAt,
      });
    }
    return entries.sort(compareEntries);
  }

  async stat(path: string): Promise<BackendEntry | null> {
    return this.nodes.get(normalizeFsPath(path)) ?? null;
  }

  async read(path: string): Promise<string> {
    const node = this.nodes.get(normalizeFsPath(path));
    if (!node || node.kind !== "file") throw new Error(`Không tìm thấy tệp: ${path}`);
    return node.text;
  }

  async write(path: string, text: string): Promise<void> {
    const normalized = normalizeFsPath(path);
    await this.ensureDir(dirname(normalized));
    this.nodes.set(normalized, { kind: "file", text, modifiedAt: Date.now() });
    this.persist();
  }

  async mkdir(path: string): Promise<void> {
    await this.ensureDir(normalizeFsPath(path));
  }

  async remove(path: string, recursive: boolean): Promise<void> {
    const normalized = normalizeFsPath(path);
    if (normalized === HOME) throw new Error("Không thể xoá thư mục gốc");
    const node = this.nodes.get(normalized);
    if (!node) return;
    if (node.kind === "dir" && !recursive) {
      const children = await this.list(normalized);
      if (children.length > 0) throw new Error("Thư mục không rỗng");
    }
    for (const key of [...this.nodes.keys()]) {
      if (key === normalized || key.startsWith(`${normalized}/`)) this.nodes.delete(key);
    }
    this.persist();
  }

  snapshot(): Record<string, BackendEntry> {
    const out: Record<string, BackendEntry> = {};
    for (const [path, node] of this.nodes) {
      if (path === HOME) continue;
      out[path] = node;
    }
    return out;
  }

  async readScopeFiles(scope: string): Promise<Array<{ path: string; text: string }>> {
    const bucket = this.scopedNodes.get(sanitizeUserScopeId(scope));
    if (!bucket) return [];
    const files: Array<{ path: string; text: string }> = [];
    for (const [path, node] of bucket) {
      if (node.kind === "file") {
        files.push({ path, text: node.text });
      }
    }
    return files;
  }

  private async ensureDir(path: string): Promise<void> {
    const normalized = normalizeFsPath(path);
    if (this.nodes.get(normalized)?.kind === "dir") return;
    if (normalized !== HOME) await this.ensureDir(dirname(normalized));
    const existing = this.nodes.get(normalized);
    if (existing?.kind === "file") throw new Error(`Đã có tệp trùng tên: ${normalized}`);
    this.nodes.set(normalized, { kind: "dir", text: "", modifiedAt: Date.now() });
  }

  private persist(): void {
    if (typeof indexedDB === "undefined") return;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      const snapshot = this.snapshot();
      const scope = this.userId;
      try {
        const request = indexedDB.open("webos-fs", 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains("tree")) request.result.createObjectStore("tree");
        };
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("tree", "readwrite");
          tx.objectStore("tree").put(snapshot, `root:${scope}`);
          tx.oncomplete = () => db.close();
        };
      } catch {
        /* persistence is best effort */
      }
    }, 250);
  }

  private async restore(): Promise<void> {
    if (typeof indexedDB === "undefined") return;
    const scope = this.userId;
    const snapshot = await new Promise<Record<string, BackendEntry> | undefined>((resolve) => {
      try {
        const request = indexedDB.open("webos-fs", 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains("tree")) request.result.createObjectStore("tree");
        };
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("tree")) {
            db.close();
            resolve(undefined);
            return;
          }
          const tx = db.transaction("tree", "readonly");
          const get = tx.objectStore("tree").get(`root:${scope}`);
          get.onsuccess = () => {
            db.close();
            resolve(get.result as Record<string, BackendEntry> | undefined);
          };
          get.onerror = () => {
            db.close();
            resolve(undefined);
          };
        };
        request.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
    if (!snapshot) return;
    for (const [path, node] of Object.entries(snapshot)) {
      try {
        this.nodes.set(normalizeFsPath(path), node);
      } catch {
        /* skip malformed keys */
      }
    }
  }
}

/* ------------------------------- OPFS ------------------------------- */

function opfsSegment(name: string): string {
  // FileSystem handles accept any name, but a leading dot keeps a hidden tree
  // tidy and avoids clashing with an app called e.g. "storage".
  return name;
}

/** Browsers report OPFS failures in English and without the path. */
export function describeOpfsError(cause: unknown, path: string): Error {
  const name = cause instanceof Error || cause instanceof DOMException ? cause.name : "";
  if (name === "NotFoundError") return new Error(`Không tìm thấy: ${path}`, { cause });
  if (name === "InvalidModificationError") return new Error("Thư mục không rỗng", { cause });
  if (name === "NoModificationAllowedError") return new Error(`Tệp đang được dùng ở nơi khác: ${path}`, { cause });
  if (name === "QuotaExceededError") return new Error("Thiết bị đã hết dung lượng lưu trữ", { cause });
  return cause instanceof Error ? cause : new Error(String(cause));
}

/** The path holds no such file or folder. Any other failure says nothing about what is there. */
function isMissingEntry(cause: unknown): boolean {
  const name = (cause as { name?: unknown } | null)?.name;
  // TypeError: the browser refuses the name, so nothing can be stored under it.
  return name === "NotFoundError" || name === "TypeMismatchError" || name === "TypeError";
}

function missingAsNull(path: string): (cause: unknown) => null {
  return (cause) => {
    if (isMissingEntry(cause)) return null;
    throw describeOpfsError(cause, path);
  };
}

async function resolveDir(
  root: FileSystemDirectoryHandle,
  path: string,
  create: boolean,
): Promise<FileSystemDirectoryHandle> {
  let dir = root;
  for (const part of path.split("/").filter(Boolean)) {
    dir = await dir.getDirectoryHandle(opfsSegment(part), { create });
  }
  return dir;
}

class OpfsBackend implements Backend {
  private root: FileSystemDirectoryHandle | null = null;
  private userId: string = LOCAL_SCOPE;

  setScope(userId: string): void {
    this.userId = sanitizeUserScopeId(userId);
    this.root = null;
  }

  async init(): Promise<void> {
    const storage = await navigator.storage.getDirectory();
    const user = await storage.getDirectoryHandle("storage", { create: true });
    const scoped = await user.getDirectoryHandle(this.userId, { create: true });
    const home = await scoped.getDirectoryHandle("home", { create: true });
    this.root = home;
  }

  private handle(): FileSystemDirectoryHandle {
    if (!this.root) throw new Error("OPFS chưa sẵn sàng");
    return this.root;
  }

  async list(path: string): Promise<FsEntry[]> {
    return this.listRaw(path).catch((cause) => {
      throw describeOpfsError(cause, path);
    });
  }

  async read(path: string): Promise<string> {
    return this.readRaw(path).catch((cause) => {
      throw describeOpfsError(cause, path);
    });
  }

  async write(path: string, text: string): Promise<void> {
    return this.writeRaw(path, text).catch((cause) => {
      throw describeOpfsError(cause, path);
    });
  }

  async remove(path: string, recursive: boolean): Promise<void> {
    return this.removeRaw(path, recursive).catch((cause) => {
      throw describeOpfsError(cause, path);
    });
  }

  private async listRaw(dir: string): Promise<FsEntry[]> {
    const normalized = normalizeFsPath(dir);
    const relative = normalized === HOME ? "" : normalized.slice(HOME.length + 1);
    const handle = await resolveDir(this.handle(), relative, false);
    const dirs: FsEntry[] = [];
    const fileHandles: Array<{ name: string; handle: FileSystemFileHandle }> = [];
    const iterator = handle as unknown as AsyncIterableIterator<[string, FileSystemHandle]>;
    for await (const [name, child] of iterator) {
      if (child.kind === "directory") {
        dirs.push({ name, path: joinPath(normalized, name), kind: "dir", size: 0, modifiedAt: 0 });
      } else {
        fileHandles.push({ name, handle: child as FileSystemFileHandle });
      }
    }
    const files = await Promise.all(
      fileHandles.map(async ({ name, handle: fileHandle }) => {
        const file = await fileHandle.getFile();
        return {
          name,
          path: joinPath(normalized, name),
          kind: "file" as const,
          size: file.size,
          modifiedAt: file.lastModified,
        };
      }),
    );
    return [...dirs, ...files].sort(compareEntries);
  }

  async stat(path: string): Promise<BackendEntry | null> {
    const normalized = normalizeFsPath(path);
    if (normalized === HOME) return { kind: "dir", text: "", modifiedAt: 0 };
    const parent = await resolveDir(this.handle(), dirname(normalized).slice(HOME.length + 1), false).catch(
      missingAsNull(path),
    );
    if (!parent) return null;
    const name = normalized.slice(normalized.lastIndexOf("/") + 1);
    // Reporting an unreadable file as missing would let a sync or a save replace it.
    const file = await parent.getFileHandle(name).then((handle) => handle.getFile()).catch(missingAsNull(path));
    if (file) return { kind: "file", text: "", size: file.size, modifiedAt: file.lastModified };
    const dir = await parent.getDirectoryHandle(name).catch(missingAsNull(path));
    return dir ? { kind: "dir", text: "", modifiedAt: 0 } : null;
  }

  private async readRaw(path: string): Promise<string> {
    const normalized = normalizeFsPath(path);
    const handle = await resolveDir(this.handle(), dirname(normalized).slice(HOME.length + 1), false);
    const name = normalized.slice(normalized.lastIndexOf("/") + 1);
    const file = await (await handle.getFileHandle(name)).getFile();
    if (file.size > MAX_FILE_BYTES) throw new Error("Tệp lớn hơn 10 MB");
    return file.text();
  }

  private async writeRaw(path: string, text: string): Promise<void> {
    const normalized = normalizeFsPath(path);
    const parent = await resolveDir(this.handle(), dirname(normalized).slice(HOME.length + 1), true);
    const name = normalized.slice(normalized.lastIndexOf("/") + 1);
    const handle = await parent.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
  }

  async mkdir(path: string): Promise<void> {
    const normalized = normalizeFsPath(path);
    await resolveDir(this.handle(), normalized.slice(HOME.length + 1), true);
  }

  private async removeRaw(path: string, recursive: boolean): Promise<void> {
    const normalized = normalizeFsPath(path);
    if (normalized === HOME) throw new Error("Không thể xoá thư mục gốc");
    const parent = await resolveDir(this.handle(), dirname(normalized).slice(HOME.length + 1), false);
    const name = normalized.slice(normalized.lastIndexOf("/") + 1);
    await parent.removeEntry(name, { recursive });
  }

  async readScopeFiles(scope: string): Promise<Array<{ path: string; text: string }>> {
    const targetScope = sanitizeUserScopeId(scope);
    const storage = await navigator.storage.getDirectory();
    const userRoot = await storage.getDirectoryHandle("storage", { create: false }).catch(() => null);
    if (!userRoot) return [];
    const scoped = await userRoot.getDirectoryHandle(targetScope, { create: false }).catch(() => null);
    if (!scoped) return [];
    const home = await scoped.getDirectoryHandle("home", { create: false }).catch(() => null);
    if (!home) return [];

    const files: Array<{ path: string; text: string }> = [];
    const walk = async (dir: FileSystemDirectoryHandle, virtualDir: string): Promise<void> => {
      const iterator = dir as unknown as AsyncIterableIterator<[string, FileSystemHandle]>;
      for await (const [name, child] of iterator) {
        const childPath = joinPath(virtualDir, name);
        if (child.kind === "directory") {
          await walk(child as FileSystemDirectoryHandle, childPath);
        } else {
          const file = await (child as FileSystemFileHandle).getFile();
          if (file.size <= MAX_FILE_BYTES) {
            files.push({ path: childPath, text: await file.text() });
          }
        }
      }
    };
    await walk(home, HOME);
    return files;
  }
}

/* ---------------------------- service ---------------------------- */

function compareEntries(a: FsEntry, b: FsEntry): number {
  if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
  return a.name.localeCompare(b.name, "vi");
}

const MERGED_LOCAL_KEY_PREFIX = "webos:merged-local:";

function loadMergedLocalHashes(userId: string): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(`${MERGED_LOCAL_KEY_PREFIX}${sanitizeUserScopeId(userId)}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveMergedLocalHashes(userId: string, map: Record<string, string>): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(`${MERGED_LOCAL_KEY_PREFIX}${sanitizeUserScopeId(userId)}`, JSON.stringify(map));
  } catch {
    /* private browsing */
  }
}

/** Files downloaded at the same time when pulling from the cloud. */
const PULL_CONCURRENCY = 8;

interface UnsyncedMatcher {
  has(path: string): boolean;
  isDeleted(path: string): boolean;
}

function isCoveredByPathSet(pathSet: Set<string>, path: string): boolean {
  if (pathSet.size === 0) return false;
  let current = path;
  for (;;) {
    if (pathSet.has(current)) return true;
    if (current === HOME) return false;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function buildUnsyncedMatcher(userId: string): UnsyncedMatcher {
  const all = new Set<string>();
  const deleted = new Set<string>();
  for (const op of listSyncOperations(userId)) {
    if (op.path) {
      const normalized = normalizeFsPath(op.path);
      all.add(normalized);
      if (op.operation === "delete" || op.operation === "move") {
        deleted.add(normalized);
      }
    }
    if (op.targetPath) {
      all.add(normalizeFsPath(op.targetPath));
    }
  }
  return {
    has: (path) => isCoveredByPathSet(all, path),
    isDeleted: (path) => isCoveredByPathSet(deleted, path),
  };
}

export class OsFileSystem {
  private readonly backend: Backend;
  private readonly listeners = new Set<FsListener>();
  private readonly enforcePermissions: boolean;
  private ready: Promise<void> | null = null;
  private cachedStats: FsStats | null = null;
  private statsVersion = 0;
  private runningCount: { version: number; result: Promise<FsStats> } | null = null;
  private userId: string = LOCAL_SCOPE;
  private syncPromise: Promise<{ pulled: number; merged: number }> | null = null;
  private remoteIndex = new Map<string, RemoteUserObject>();
  private inFlightDownloads = new Map<string, Promise<string | null>>();

  constructor(options: { backend?: "auto" | "memory"; enforcePermissions?: boolean } = {}) {
    this.backend = options.backend === "memory" ? new MemoryBackend() : createAutoBackend();
    this.enforcePermissions = Boolean(options.enforcePermissions);
    if (this.enforcePermissions) {
      this.userId = sanitizeUserScopeId(useAuthStore.getState().user.id);
      this.backend.setScope?.(this.userId);
    }
  }

  getUserScope(): string {
    return this.userId;
  }

  async setUserScope(userId: string): Promise<void> {
    const next = sanitizeUserScopeId(userId);
    if (next === this.userId && this.ready) return;
    this.userId = next;
    this.ready = null;
    this.remoteIndex.clear();
    this.inFlightDownloads.clear();
    this.invalidateStats();
    this.backend.setScope?.(next);
    await this.init();
    this.emit({ path: HOME, kind: "dir", source: "system" });
  }

  private assertPermission(key: PermissionKey): void {
    if (this.enforcePermissions) {
      useAuthStore.getState().assertPermission(key);
    }
  }

  private shouldSyncCloud(): boolean {
    if (!this.enforcePermissions) return false;
    const auth = useAuthStore.getState();
    return auth.hydratedFromSupabase && auth.user.id === this.userId && auth.cloudSyncEnabled && auth.can("storage.sync");
  }

  init(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        await this.backend.init();
        await this.seed();
      })().catch((error) => {
        this.ready = null;
        throw error;
      });
    }
    return this.ready;
  }

  subscribe(listener: FsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Re-read external changes (for example a write from a sandboxed app). */
  notifyExternal(path: string = HOME, source?: string): void {
    this.invalidateStats();
    this.emit({ path, kind: "dir", source });
  }

  /** Normalize and reject anything outside `/home`. */
  private resolve(path: string): string {
    const normalized = normalizeFsPath(path);
    if (!isInside(normalized, HOME)) throw new Error(`Ngoài phạm vi ~: ${path}`);
    return normalized;
  }

  private findRemoteStat(normalized: string): { kind: "file" | "dir"; size: number; modifiedAt: number } | null {
    if (this.remoteIndex.size === 0) return null;
    const matcher = this.enforcePermissions ? buildUnsyncedMatcher(this.userId) : null;
    if (matcher?.isDeleted(normalized)) return null;
    const exact = this.remoteIndex.get(normalized);
    if (exact) {
      return { kind: "file", size: exact.size, modifiedAt: exact.updatedAt };
    }
    const dirPrefix = `${normalized}/`;
    for (const [remotePath, remote] of this.remoteIndex) {
      if (remotePath.startsWith(dirPrefix) && !matcher?.isDeleted(remotePath)) {
        return { kind: "dir", size: 0, modifiedAt: remote.updatedAt };
      }
    }
    return null;
  }

  private removeRemoteIndexUnder(path: string): void {
    this.remoteIndex.delete(path);
    const prefix = `${path}/`;
    for (const key of [...this.remoteIndex.keys()]) {
      if (key.startsWith(prefix)) this.remoteIndex.delete(key);
    }
  }

  private async downloadRemoteFileOnDemand(
    userId: string,
    normalized: string,
    localTextIfAny: string | null,
  ): Promise<string | null> {
    const downloadKey = `${userId}:${normalized}`;
    let promise = this.inFlightDownloads.get(downloadKey);
    if (!promise) {
      promise = (async () => {
        const content = await downloadFileFromSupabaseUsers(userId, normalized);
        if (content === null) return null;
        // Double-check account scope and unsynced local changes after awaiting network.
        if (this.userId !== userId) return null;
        if (this.enforcePermissions && buildUnsyncedMatcher(userId).has(normalized)) {
          return null;
        }
        const baseline = getKnownRemoteHash(userId, normalized);
        if (
          localTextIfAny !== null &&
          baseline &&
          computeContentHash(localTextIfAny) !== baseline &&
          content !== localTextIfAny
        ) {
          return null;
        }
        const parent = await this.backend.stat(dirname(normalized));
        if (!parent) await this.backend.mkdir(dirname(normalized));
        await this.backend.write(normalized, content);
        setKnownRemoteHash(userId, normalized, computeContentHash(content));
        this.remoteIndex.delete(normalized);
        this.invalidateStats();
        return content;
      })().finally(() => {
        this.inFlightDownloads.delete(downloadKey);
      });
      this.inFlightDownloads.set(downloadKey, promise);
    }
    return promise;
  }

  async list(dir: string = HOME): Promise<FsEntry[]> {
    this.assertPermission("fs.read");
    await this.init();
    const normalized = this.resolve(dir);
    // A folder whose files are still only in the cloud does not exist locally yet.
    const cloudOnly =
      this.findRemoteStat(normalized)?.kind === "dir" && (await this.backend.stat(normalized)) === null;
    const localEntries = cloudOnly ? [] : await this.backend.list(normalized);
    if (this.remoteIndex.size === 0) return localEntries;

    const byName = new Map<string, FsEntry>();
    for (const entry of localEntries) byName.set(entry.name, entry);

    const prefix = `${normalized}/`;
    const matcher = this.enforcePermissions ? buildUnsyncedMatcher(this.userId) : null;
    for (const [remotePath, remote] of this.remoteIndex) {
      if (!remotePath.startsWith(prefix)) continue;
      if (matcher?.isDeleted(remotePath)) continue;
      const rest = remotePath.slice(prefix.length);
      if (!rest) continue;
      const slashIdx = rest.indexOf("/");
      if (slashIdx === -1) {
        if (!byName.has(rest)) {
          byName.set(rest, {
            name: rest,
            path: remotePath,
            kind: "file",
            size: remote.size,
            modifiedAt: remote.updatedAt,
          });
        }
      } else {
        const dirName = rest.slice(0, slashIdx);
        const dirPath = joinPath(normalized, dirName);
        if (matcher?.isDeleted(dirPath)) continue;
        if (!byName.has(dirName)) {
          byName.set(dirName, {
            name: dirName,
            path: dirPath,
            kind: "dir",
            size: 0,
            modifiedAt: remote.updatedAt,
          });
        }
      }
    }
    return [...byName.values()].sort(compareEntries);
  }

  async exists(path: string): Promise<boolean> {
    this.assertPermission("fs.read");
    await this.init();
    const normalized = this.resolve(path);
    if ((await this.backend.stat(normalized)) !== null) return true;
    return this.findRemoteStat(normalized) !== null;
  }

  async stat(path: string): Promise<{ kind: "file" | "dir"; size: number; modifiedAt: number } | null> {
    this.assertPermission("fs.read");
    await this.init();
    const normalized = this.resolve(path);
    const entry = await this.backend.stat(normalized);
    if (entry) {
      return {
        kind: entry.kind,
        size: entry.kind === "dir" ? 0 : (entry.size ?? ENCODER.encode(entry.text).byteLength),
        modifiedAt: entry.modifiedAt,
      };
    }
    return this.findRemoteStat(normalized);
  }

  async readText(path: string): Promise<string> {
    this.assertPermission("fs.read");
    await this.init();
    const normalized = this.resolve(path);
    const remote = this.remoteIndex.get(normalized);
    if (!remote) return this.backend.read(normalized);

    const userId = this.userId;
    const matcher = this.enforcePermissions ? buildUnsyncedMatcher(userId) : null;
    if (matcher?.isDeleted(normalized)) {
      return this.backend.read(normalized);
    }

    const local = await this.backend.stat(normalized);
    if (!local) {
      if (matcher?.has(normalized)) return this.backend.read(normalized);
      const downloaded = await this.downloadRemoteFileOnDemand(userId, normalized, null);
      if (downloaded !== null) return downloaded;
      return this.backend.read(normalized);
    }

    if (
      local.kind === "file" &&
      this.shouldSyncCloud() &&
      local.modifiedAt < remote.updatedAt &&
      !matcher?.has(normalized)
    ) {
      const localText = await this.backend.read(normalized);
      const baseline = getKnownRemoteHash(userId, normalized);
      if (baseline && computeContentHash(localText) !== baseline) {
        return localText;
      }
      const downloaded = await this.downloadRemoteFileOnDemand(userId, normalized, localText);
      return downloaded ?? localText;
    }

    return this.backend.read(normalized);
  }

  async writeText(path: string, text: string): Promise<void> {
    this.assertPermission("fs.write");
    await this.init();
    const normalized = this.resolve(path);
    if (normalized === HOME) throw new Error("Không thể ghi đè thư mục gốc");
    if (ENCODER.encode(text).byteLength > MAX_FILE_BYTES) throw new Error("Tệp lớn hơn 10 MB");
    const parent = await this.backend.stat(dirname(normalized));
    if (parent && parent.kind === "file") throw new Error("Thư mục cha là một tệp");
    if (!parent) await this.backend.mkdir(dirname(normalized));
    await this.backend.write(normalized, text);
    this.remoteIndex.delete(normalized);
    this.invalidateStats();
    this.emit({ path: normalized, kind: "write" });
    if (this.shouldSyncCloud()) {
      queueUserFileUpload(this.userId, normalized, text);
    }
  }

  async mkdir(path: string): Promise<void> {
    this.assertPermission("fs.write");
    await this.init();
    const normalized = this.resolve(path);
    const existing = await this.backend.stat(normalized);
    if (existing) throw new Error("Đã tồn tại");
    await this.backend.mkdir(normalized);
    this.invalidateStats();
    this.emit({ path: normalized, kind: "dir" });
  }

  private async collectFilePaths(dir: string, out: string[] = []): Promise<string[]> {
    const entries = await this.backend.list(dir).catch(() => []);
    for (const entry of entries) {
      if (entry.kind === "dir") {
        await this.collectFilePaths(entry.path, out);
      } else {
        out.push(entry.path);
      }
    }
    return out;
  }

  async remove(path: string, options: { recursive?: boolean } = {}): Promise<void> {
    this.assertPermission("fs.delete");
    await this.init();
    const normalized = this.resolve(path);
    if (normalized === HOME) throw new Error("Không thể xoá thư mục gốc");
    const shouldSync = this.shouldSyncCloud();
    let cloudDeletePaths: string[] = [normalized];
    if (shouldSync) {
      const target = await this.backend.stat(normalized);
      if (target?.kind === "dir") {
        const nestedFiles = await this.collectFilePaths(normalized);
        cloudDeletePaths = [...nestedFiles, normalized];
      }
    }
    await this.backend.remove(normalized, Boolean(options.recursive));
    this.removeRemoteIndexUnder(normalized);
    this.invalidateStats();
    this.emit({ path: normalized, kind: "remove" });
    if (shouldSync) {
      for (const filePath of cloudDeletePaths) {
        queueUserFileDelete(this.userId, filePath);
      }
    }
  }

  async move(from: string, to: string): Promise<void> {
    this.assertPermission("fs.write");
    this.assertPermission("fs.delete");
    await this.init();
    const source = this.resolve(from);
    const target = this.resolve(to);
    if (source === target) return;
    if (target.startsWith(`${source}/`)) throw new Error("Không thể chuyển thư mục vào chính nó");
    const entry = await this.backend.stat(source);
    if (!entry) throw new Error(`Không tìm thấy: ${from}`);
    if (await this.backend.stat(target)) throw new Error(`Đích đã tồn tại: ${to}`);
    if (entry.kind === "file") {
      await this.writeText(target, await this.backend.read(source));
      await this.backend.remove(source, false);
      this.remoteIndex.delete(source);
      if (this.shouldSyncCloud()) {
        queueUserFileMove(this.userId, source, target);
      }
    } else {
      const movedFiles = this.shouldSyncCloud() ? await this.collectFilePaths(source) : [];
      await this.copyWholeDirectory(source, target);
      await this.backend.remove(source, true);
      this.removeRemoteIndexUnder(source);
      this.removeRemoteIndexUnder(target);
      // The copies were queued as uploads. Without these deletes the old folder
      // would stay in the cloud and come back on the next sync.
      for (const filePath of movedFiles) queueUserFileDelete(this.userId, filePath);
    }
    this.invalidateStats();
    this.emit({ path: target, kind: "write" });
    this.emit({ path: source, kind: "remove", movedTo: target });
  }

  async copy(from: string, to: string): Promise<void> {
    this.assertPermission("fs.read");
    this.assertPermission("fs.write");
    await this.init();
    const source = this.resolve(from);
    const target = this.resolve(to);
    if (source === target) return;
    if (target.startsWith(`${source}/`)) throw new Error("Không thể sao chép thư mục vào chính nó");
    const entry = await this.backend.stat(source);
    if (!entry) throw new Error(`Không tìm thấy: ${from}`);
    if (await this.backend.stat(target)) throw new Error(`Đích đã tồn tại: ${to}`);
    if (entry.kind === "file") {
      await this.writeText(target, await this.backend.read(source));
    } else {
      await this.copyWholeDirectory(source, target);
    }
    this.invalidateStats();
    this.emit({ path: target, kind: "write" });
  }

  async stats(): Promise<FsStats> {
    await this.init();
    const asked = this.statsVersion;
    // Counting opens every file, so callers share one walk instead of each starting their own.
    for (;;) {
      if (this.cachedStats) return this.cachedStats;
      const count = (this.runningCount ??= this.startCount());
      // A walk that began before the latest change may have missed it: wait, then count again.
      if (count.version >= asked) return count.result;
      await count.result.catch(() => undefined);
      await this.init();
    }
  }

  private startCount(): { version: number; result: Promise<FsStats> } {
    const version = this.statsVersion;
    const result = this.countTree()
      .then((stats) => {
        if (version === this.statsVersion) this.cachedStats = stats;
        return stats;
      })
      .finally(() => {
        this.runningCount = null;
      });
    return { version, result };
  }

  /** Counts what `list` shows: files on this device plus cloud files not downloaded yet. */
  private async countTree(): Promise<FsStats> {
    const files = new Map<string, number>();
    const dirs = new Set<string>();
    const walk = async (dir: string): Promise<void> => {
      const entries = await this.backend.list(dir);
      const subdirs: string[] = [];
      for (const entry of entries) {
        if (entry.kind === "dir") {
          dirs.add(entry.path);
          subdirs.push(entry.path);
        } else {
          files.set(entry.path, entry.size);
        }
      }
      if (subdirs.length > 0) {
        await Promise.all(subdirs.map((sub) => walk(sub)));
      }
    };
    await walk(HOME);

    const matcher = this.enforcePermissions ? buildUnsyncedMatcher(this.userId) : null;
    for (const [path, remote] of this.remoteIndex) {
      // The copy on this device wins: it may hold an edit the cloud does not have yet.
      if (files.has(path) || dirs.has(path) || matcher?.isDeleted(path)) continue;
      files.set(path, remote.size);
      let end = path.lastIndexOf("/");
      while (end > HOME.length) {
        dirs.add(path.slice(0, end));
        end = path.lastIndexOf("/", end - 1);
      }
    }

    let bytes = 0;
    for (const size of files.values()) bytes += size;
    return { files: files.size, dirs: dirs.size, bytes };
  }

  async clear(): Promise<void> {
    this.assertPermission("storage.clear");
    await this.init();
    for (const entry of await this.backend.list(HOME)) {
      await this.backend.remove(entry.path, true);
    }
    this.remoteIndex.clear();
    this.inFlightDownloads.clear();
    this.invalidateStats();
    await this.seed(true);
    this.emit({ path: HOME, kind: "dir", source: "system" });
  }

  async syncIndexWithSupabaseUsers(options?: { force?: boolean }): Promise<{ indexed: number }> {
    const auth = useAuthStore.getState();
    if (!auth.hydratedFromSupabase || auth.user.id !== this.userId) return { indexed: 0 };
    this.assertPermission("storage.sync");
    await this.init();
    const userId = this.userId;
    const remoteFiles = await listSupabaseUserObjects(userId, options);
    await hydrateSyncQueue(userId);
    if (this.userId !== userId) return { indexed: 0 };

    const matcher = buildUnsyncedMatcher(userId);
    const nextIndex = new Map<string, RemoteUserObject>();
    for (const remote of remoteFiles) {
      const normalized = normalizeFsPath(remote.path);
      if (!isInside(normalized, HOME) || normalized === HOME) continue;
      if (matcher.isDeleted(normalized)) continue;
      nextIndex.set(normalized, { ...remote, path: normalized });
    }

    let changed = nextIndex.size !== this.remoteIndex.size;
    if (!changed) {
      for (const [path, entry] of nextIndex) {
        const prev = this.remoteIndex.get(path);
        if (!prev || prev.updatedAt !== entry.updatedAt || prev.size !== entry.size) {
          changed = true;
          break;
        }
      }
    }

    this.remoteIndex = nextIndex;
    if (changed) {
      this.invalidateStats();
      this.emit({ path: HOME, kind: "dir", source: "supabase" });
    }
    if (this.shouldSyncCloud() && listSyncOperations(this.userId).length > 0) {
      void flushUserSyncQueue(this.userId);
    }
    return { indexed: nextIndex.size };
  }

  async syncWithSupabaseUsers(options?: { lazy?: boolean; force?: boolean }): Promise<{ pulled: number }> {
    if (options?.lazy) {
      await this.syncIndexWithSupabaseUsers(options);
      return { pulled: 0 };
    }
    const auth = useAuthStore.getState();
    if (!auth.hydratedFromSupabase || auth.user.id !== this.userId) return { pulled: 0 };
    this.assertPermission("storage.sync");
    await this.init();
    const userId = this.userId;
    const remoteFiles = await listSupabaseUserObjects(userId, options);
    // Edits, deletes and conflicts left from an earlier visit are newer than the
    // cloud copy as far as the user is concerned: never pull over them.
    await hydrateSyncQueue(userId);
    const matcher = buildUnsyncedMatcher(userId);
    let pulled = 0;
    const pullOne = async (remote: (typeof remoteFiles)[number]): Promise<void> => {
      if (matcher.has(remote.path)) return;
      const local = await this.backend.stat(remote.path);
      // Edits made while sync was off are in no queue. They show up as text that
      // differs from the version this device last synced.
      const baseline = getKnownRemoteHash(userId, remote.path);
      let localText: string | null = null;
      if (local?.kind === "file" && baseline) {
        try {
          localText = await this.backend.read(remote.path);
        } catch (cause) {
          // It may hold an edit that cannot be seen now: leave it for the next sync.
          console.warn(`Bỏ qua đồng bộ ${remote.path}: không đọc được bản trên máy`, cause);
          return;
        }
      }
      const editedOffQueue = localText !== null && computeContentHash(localText) !== baseline;
      if (local && local.modifiedAt >= remote.updatedAt) {
        if (localText !== null && editedOffQueue && this.userId === userId && !buildUnsyncedMatcher(userId).has(remote.path)) {
          queueUserFileUpload(userId, remote.path, localText);
        }
        return;
      }
      const content = await downloadFileFromSupabaseUsers(userId, remote.path);
      // While it was downloading the user may have saved this file, or switched
      // account: another account's files must not land in the new home folder.
      if (content === null || this.userId !== userId || buildUnsyncedMatcher(userId).has(remote.path)) return;
      if (localText !== null && editedOffQueue && content !== localText) {
        // Both sides may have changed: the upload compares with the cloud and
        // raises a conflict for the user instead of losing either version.
        queueUserFileUpload(userId, remote.path, localText);
        return;
      }
      const parent = await this.backend.stat(dirname(remote.path));
      if (!parent) await this.backend.mkdir(dirname(remote.path));
      await this.backend.write(remote.path, content);
      this.remoteIndex.delete(remote.path);
      setKnownRemoteHash(userId, remote.path, computeContentHash(content));
      pulled += 1;
    };
    const pending = [...remoteFiles];
    const failures: unknown[] = [];
    const pullWorker = async (): Promise<void> => {
      while (failures.length === 0 && this.userId === userId) {
        const remote = pending.shift();
        if (!remote) return;
        await pullOne(remote).catch((cause: unknown) => failures.push(cause));
      }
    };
    await Promise.all(Array.from({ length: PULL_CONCURRENCY }, pullWorker));
    if (pulled > 0) {
      this.invalidateStats();
      this.emit({ path: HOME, kind: "dir", source: "supabase" });
    }
    if (failures.length > 0) throw failures[0];
    if (this.userId !== userId) return { pulled };
    // Resume interrupted uploads and show conflicts that are still open.
    if (listSyncOperations(this.userId).length > 0) void flushUserSyncQueue(this.userId);
    return { pulled };
  }

  /**
   * Automatically pulls older remote files from the account cloud storage and
   * merges local-only files created before sign-in (without overwriting existing account files).
   */
  async syncAndMergeLocalWithSupabase(options?: { lazy?: boolean; force?: boolean }): Promise<{ pulled: number; merged: number }> {
    const auth = useAuthStore.getState();
    if (
      !auth.hydratedFromSupabase ||
      auth.user.id !== this.userId ||
      this.userId === LOCAL_SCOPE ||
      !auth.cloudSyncEnabled ||
      !auth.can("storage.sync")
    ) {
      return { pulled: 0, merged: 0 };
    }
    if (this.syncPromise) return this.syncPromise;

    this.syncPromise = (async () => {
      await this.init();
      const { pulled } = await this.syncWithSupabaseUsers(options);
      const merged = await this.mergeLocalScopeFiles();
      if (merged > 0) {
        void flushUserSyncQueue(this.userId);
      }
      return { pulled, merged };
    })().finally(() => {
      this.syncPromise = null;
    });

    return this.syncPromise;
  }

  private async mergeLocalScopeFiles(): Promise<number> {
    if (!this.backend.readScopeFiles || this.userId === LOCAL_SCOPE) return 0;
    const localFiles = await this.backend.readScopeFiles(LOCAL_SCOPE).catch((cause: unknown) => {
      console.warn("Chưa gộp được tệp tạo trước khi đăng nhập, sẽ thử lại lần sau", cause);
      return [];
    });
    if (localFiles.length === 0) return 0;

    const mergedHashes = loadMergedLocalHashes(this.userId);
    let dirtyHashes = false;
    let merged = 0;

    for (const file of localFiles) {
      if (SEED_FILES[file.path] === file.text) continue;
      const hash = computeContentHash(file.text);
      if (mergedHashes[file.path] === hash) continue;

      const existing = (await this.backend.stat(file.path)) ?? this.findRemoteStat(file.path);
      if (!existing) {
        const parent = await this.backend.stat(dirname(file.path));
        if (parent && parent.kind === "file") continue;
        if (!parent) await this.backend.mkdir(dirname(file.path));
        await this.backend.write(file.path, file.text);
        queueUserFileUpload(this.userId, file.path, file.text);
        merged += 1;
      }
      mergedHashes[file.path] = hash;
      dirtyHashes = true;
    }

    if (dirtyHashes) {
      saveMergedLocalHashes(this.userId, mergedHashes);
    }
    if (merged > 0) {
      this.invalidateStats();
      this.emit({ path: HOME, kind: "dir", source: "supabase" });
    }
    return merged;
  }

  /** A copy that fails midway is removed; otherwise trying again reports that the target exists. */
  private async copyWholeDirectory(source: string, target: string): Promise<void> {
    try {
      await this.copyDirectory(source, target);
    } catch (cause) {
      const copied = this.shouldSyncCloud() ? await this.collectFilePaths(target) : [];
      await this.backend.remove(target, true).catch(() => undefined);
      for (const filePath of copied) queueUserFileDelete(this.userId, filePath);
      this.invalidateStats();
      this.emit({ path: target, kind: "remove" });
      throw cause;
    }
  }

  private async copyDirectory(source: string, target: string): Promise<void> {
    await this.backend.mkdir(target);
    for (const entry of await this.backend.list(source)) {
      if (entry.kind === "dir") await this.copyDirectory(entry.path, joinPath(target, entry.name));
      else await this.writeText(joinPath(target, entry.name), await this.backend.read(entry.path));
    }
  }

  private async seed(force = false): Promise<void> {
    if (this.enforcePermissions) {
      for (const dir of ["Documents", "Projects", "Downloads", "Desktop", "Apps"]) {
        const path = HOME + "/" + dir;
        if (!(await this.backend.stat(path))) await this.backend.mkdir(path);
      }
      return;
    }
    if (!force) {
      const marker = await this.backend.stat(SEED_MARKER).catch(() => null);
      if (marker) {
        const helloStat = await this.backend.stat("/home/Projects/hello.atl").catch(() => null);
        if (helloStat) {
          const helloText = await this.backend.read("/home/Projects/hello.atl").catch(() => "");
          if (helloText.includes("os_state_get(") || helloText.includes("os_fs_write_text(")) {
            await this.backend.write("/home/Projects/hello.atl", HELLO_SAMPLE_ATL);
            this.invalidateStats();
          }
        }
        return;
      }
    }
    const dirs = ["/home/Documents", "/home/Projects", "/home/Downloads", "/home/Desktop"];
    for (const dir of dirs) {
      if (!(await this.backend.stat(dir))) await this.backend.mkdir(dir);
    }
    for (const [path, text] of Object.entries(SEED_FILES)) {
      if (force || !(await this.backend.stat(path))) await this.backend.write(path, text);
    }
    this.invalidateStats();
  }

  private invalidateStats(): void {
    this.cachedStats = null;
    this.statsVersion += 1;
  }

  private emit(change: FsChangeEvent): void {
    for (const listener of this.listeners) listener(change);
  }
}

function createAutoBackend(): Backend {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return new MemoryBackend();
  return new OpfsBackend();
}

/** The single shared tree every system app reads and writes. */
export const osFs = new OsFileSystem({ enforcePermissions: true });

/** Test seam: a backend that never touches OPFS or IndexedDB. */
export function createMemoryFs(): OsFileSystem {
  return new OsFileSystem({ backend: "memory", enforcePermissions: false });
}
