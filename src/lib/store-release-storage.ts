import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { createClient } from "@supabase/supabase-js";

export type StoreBackend = "supabase" | "local";

export interface StoreIndexEntry {
  id: string;
  name: string;
  latestVersion: string;
  sha256: string;
  publishedAt: string;
  fileName: string;
  rawBytes: number;
  compactBytes: number;
  savedBytes: number;
  excludedPaths: string[];
  testsPassed: number;
  versions: string[];
  supportsMobile?: boolean;
}

export interface StoreIndex {
  apps: Record<string, StoreIndexEntry>;
}

export interface SupabaseStorageError {
  message?: string;
  statusCode?: string | number;
  status?: number;
  name?: string;
}

export interface StoreStorageBucketAdapter {
  download(path: string): Promise<{
    data: { text(): Promise<string> } | null;
    error: SupabaseStorageError | null;
  }>;
  upload(
    path: string,
    body: string | Uint8Array | Buffer,
    options?: { contentType?: string; upsert?: boolean; cacheControl?: string },
  ): Promise<{
    data: { path?: string } | null;
    error: SupabaseStorageError | null;
  }>;
  list?(
    path?: string,
    options?: { limit?: number; offset?: number; search?: string },
  ): Promise<{
    data: Array<{ name: string }> | null;
    error: SupabaseStorageError | null;
  }>;
}

export interface StoreStorageOptions {
  backend?: StoreBackend;
  storeDir?: string;
  bucketName?: string;
  supabaseBucket?: StoreStorageBucketAdapter;
}

export class StoreReleaseConflictError extends Error {
  readonly status = 409;

  constructor(
    message = "Phiên bản này đã được phát hành trên App Store và không thể sửa trực tiếp. Hãy tăng version trong manifest.json.",
  ) {
    super(message);
    this.name = "StoreReleaseConflictError";
  }
}

export class StoreReleaseInvalidPathError extends Error {
  readonly status = 400;

  constructor(message = "Đường dẫn gói phát hành không hợp lệ.") {
    super(message);
    this.name = "StoreReleaseInvalidPathError";
  }
}

export const SAFE_APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const SAFE_VERSION_RE = /^[a-zA-Z0-9._-]{1,32}$/;
export const SAFE_FILE_NAME_RE = /^[a-zA-Z0-9._-]{1,128}$/;

const INDEX_OBJECT_PATH = "index.json";
const DEFAULT_BUCKET_NAME = "webos-store-releases";
const DEFAULT_LOCAL_DIR = ".webos-data/store-releases";

function readSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
}

function readSupabaseServiceRoleKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
}

export function getStoreBucketName(override?: string): string {
  return (override || process.env.WEBOS_STORE_BUCKET || DEFAULT_BUCKET_NAME).trim() || DEFAULT_BUCKET_NAME;
}

export function getStoreBackend(): StoreBackend {
  const configured = (process.env.WEBOS_STORE_BACKEND || "").trim().toLowerCase();
  if (configured === "local") return "local";
  if (readSupabaseUrl() && readSupabaseServiceRoleKey()) {
    return "supabase";
  }
  return "local";
}

function resolveEffectiveBackend(options?: StoreStorageOptions): StoreBackend {
  if (options?.backend) return options.backend;
  if (options?.supabaseBucket) return "supabase";
  return getStoreBackend();
}

export function resolveStoreRoot(overrideDir?: string): string {
  return resolve(overrideDir || process.env.WEBOS_STORE_DIR || resolve(process.cwd(), DEFAULT_LOCAL_DIR));
}

export function isSafeAppId(appId: string): boolean {
  return SAFE_APP_ID_RE.test(appId);
}

export function isSafeVersion(version: string): boolean {
  return SAFE_VERSION_RE.test(version) && version !== "." && version !== "..";
}

export function isSafeFileName(fileName: string): boolean {
  return SAFE_FILE_NAME_RE.test(fileName) && fileName !== "." && fileName !== "..";
}

export function buildReleasePath(appId: string, version: string, fileName: string): string {
  if (!isSafeAppId(appId)) {
    throw new StoreReleaseInvalidPathError("Mã ứng dụng không hợp lệ.");
  }
  if (!isSafeVersion(version)) {
    throw new StoreReleaseInvalidPathError("Phiên bản ứng dụng không hợp lệ.");
  }
  if (!isSafeFileName(fileName)) {
    throw new StoreReleaseInvalidPathError("Tên tệp phát hành không hợp lệ.");
  }
  return `releases/${appId}/${version}/${fileName}`;
}

function parseStoreIndexJson(raw: string): StoreIndex {
  try {
    const parsed = JSON.parse(raw) as Partial<StoreIndex>;
    if (parsed && typeof parsed === "object" && parsed.apps && typeof parsed.apps === "object") {
      return { apps: parsed.apps };
    }
  } catch {
    /* ignore unreadable index */
  }
  return { apps: {} };
}

function getNumericStatus(error: SupabaseStorageError | null | undefined): number | null {
  if (!error) return null;
  if (typeof error.status === "number") return error.status;
  if (typeof error.statusCode === "number") return error.statusCode;
  if (typeof error.statusCode === "string") {
    const parsed = Number.parseInt(error.statusCode, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isSupabaseNotFoundError(error: SupabaseStorageError | null | undefined): boolean {
  if (!error) return false;
  if (getNumericStatus(error) === 404) return true;
  const msg = (error.message || "").toLowerCase();
  return msg.includes("not found") || msg.includes("no such key") || msg.includes("object not found");
}

function isSupabaseConflictError(error: SupabaseStorageError | null | undefined): boolean {
  if (!error) return false;
  if (getNumericStatus(error) === 409) return true;
  const msg = (error.message || "").toLowerCase();
  return (
    msg.includes("already exists") ||
    msg.includes("duplicate") ||
    msg.includes("conflict") ||
    msg.includes("resource already exists")
  );
}

function getSupabaseBucket(options?: StoreStorageOptions): StoreStorageBucketAdapter {
  if (options?.supabaseBucket) return options.supabaseBucket;
  const url = readSupabaseUrl();
  const serviceRoleKey = readSupabaseServiceRoleKey();
  if (!url || !serviceRoleKey) {
    throw new Error("Thiếu cấu hình SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY cho kho phát hành.");
  }
  const client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client.storage.from(getStoreBucketName(options?.bucketName));
}

function atomicWriteFile(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  writeFileSync(tempPath, content, "utf8");
  renameSync(tempPath, targetPath);
}

function resolveLocalPath(storeRoot: string, relPath: string): string {
  const targetPath = resolve(storeRoot, relPath);
  if (!targetPath.startsWith(storeRoot + sep)) {
    throw new StoreReleaseInvalidPathError("Đường dẫn gói phát hành nằm ngoài phạm vi cho phép.");
  }
  return targetPath;
}

function assertRealPathInsideRoot(storeRoot: string, targetPath: string): string {
  const realStoreRoot = realpathSync(storeRoot);
  const realTargetPath = realpathSync(targetPath);
  if (!realTargetPath.startsWith(realStoreRoot + sep)) {
    throw new StoreReleaseInvalidPathError("Đường dẫn gói phát hành nằm ngoài phạm vi cho phép.");
  }
  return realTargetPath;
}

function assertExistingAncestorInsideRoot(storeRoot: string, targetPath: string): void {
  if (!existsSync(storeRoot)) return;
  const realStoreRoot = realpathSync(storeRoot);
  let current = dirname(targetPath);
  while (current !== storeRoot && current.startsWith(storeRoot + sep)) {
    if (existsSync(current)) {
      const realCurrent = realpathSync(current);
      if (realCurrent !== realStoreRoot && !realCurrent.startsWith(realStoreRoot + sep)) {
        throw new StoreReleaseInvalidPathError("Đường dẫn gói phát hành nằm ngoài phạm vi cho phép.");
      }
      return;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

export async function readStoreIndex(options?: StoreStorageOptions): Promise<StoreIndex> {
  const backend = resolveEffectiveBackend(options);
  if (backend === "supabase") {
    const bucket = getSupabaseBucket(options);
    const { data, error } = await bucket.download(INDEX_OBJECT_PATH);
    if (error) {
      if (isSupabaseNotFoundError(error)) return { apps: {} };
      throw new Error(`Không thể đọc danh mục phát hành: ${error.message || "Lỗi không xác định"}`);
    }
    if (!data) return { apps: {} };
    return parseStoreIndexJson(await data.text());
  }

  const storeRoot = resolveStoreRoot(options?.storeDir);
  const indexPath = resolveLocalPath(storeRoot, INDEX_OBJECT_PATH);
  if (!existsSync(indexPath)) return { apps: {} };
  try {
    const realIndexPath = assertRealPathInsideRoot(storeRoot, indexPath);
    return parseStoreIndexJson(readFileSync(realIndexPath, "utf8"));
  } catch (cause) {
    if (cause instanceof StoreReleaseInvalidPathError) throw cause;
    return { apps: {} };
  }
}

export async function writeStoreIndex(index: StoreIndex, options?: StoreStorageOptions): Promise<void> {
  const payload = JSON.stringify(index, null, 2);
  const backend = resolveEffectiveBackend(options);
  if (backend === "supabase") {
    const bucket = getSupabaseBucket(options);
    const { error } = await bucket.upload(INDEX_OBJECT_PATH, Buffer.from(payload, "utf8"), {
      contentType: "application/json; charset=utf-8",
      upsert: true,
      cacheControl: "0",
    });
    if (error) {
      throw new Error(`Không thể cập nhật danh mục phát hành: ${error.message || "Lỗi không xác định"}`);
    }
    return;
  }

  const storeRoot = resolveStoreRoot(options?.storeDir);
  const indexPath = resolveLocalPath(storeRoot, INDEX_OBJECT_PATH);
  assertExistingAncestorInsideRoot(storeRoot, indexPath);
  atomicWriteFile(indexPath, payload);
}

export async function releaseExists(
  appId: string,
  version: string,
  fileName: string,
  options?: StoreStorageOptions,
): Promise<boolean> {
  const releasePath = buildReleasePath(appId, version, fileName);
  const backend = resolveEffectiveBackend(options);
  if (backend === "supabase") {
    const bucket = getSupabaseBucket(options);
    if (typeof bucket.list === "function") {
      const folder = `releases/${appId}/${version}`;
      const { data, error } = await bucket.list(folder, { limit: 100, search: fileName });
      if (error) {
        if (isSupabaseNotFoundError(error)) return false;
        throw new Error(`Không thể kiểm tra gói phát hành: ${error.message || "Lỗi không xác định"}`);
      }
      return Array.isArray(data) && data.some((item) => item.name === fileName);
    }

    const { error } = await bucket.download(releasePath);
    if (!error) return true;
    if (isSupabaseNotFoundError(error)) return false;
    throw new Error(`Không thể kiểm tra gói phát hành: ${error.message || "Lỗi không xác định"}`);
  }

  const storeRoot = resolveStoreRoot(options?.storeDir);
  const releaseFile = resolveLocalPath(storeRoot, releasePath);
  if (!existsSync(releaseFile)) return false;
  assertRealPathInsideRoot(storeRoot, releaseFile);
  return true;
}

export async function readReleaseBundle(
  appId: string,
  version: string,
  fileName: string,
  options?: StoreStorageOptions,
): Promise<string | null> {
  const releasePath = buildReleasePath(appId, version, fileName);
  const backend = resolveEffectiveBackend(options);
  if (backend === "supabase") {
    const bucket = getSupabaseBucket(options);
    const { data, error } = await bucket.download(releasePath);
    if (error) {
      if (isSupabaseNotFoundError(error)) return null;
      throw new Error(`Không thể đọc gói phát hành: ${error.message || "Lỗi không xác định"}`);
    }
    if (!data) return null;
    return await data.text();
  }

  const storeRoot = resolveStoreRoot(options?.storeDir);
  const releaseFile = resolveLocalPath(storeRoot, releasePath);
  if (!existsSync(releaseFile)) return null;

  const realReleaseFile = assertRealPathInsideRoot(storeRoot, releaseFile);
  const stat = lstatSync(realReleaseFile);
  if (!stat.isFile() && !statSync(realReleaseFile).isFile()) {
    return null;
  }
  return readFileSync(realReleaseFile, "utf8");
}

export async function writeReleaseBundle(
  appId: string,
  version: string,
  fileName: string,
  json: string,
  options?: StoreStorageOptions,
): Promise<{ backend: StoreBackend; releasePath: string }> {
  const releasePath = buildReleasePath(appId, version, fileName);
  const backend = resolveEffectiveBackend(options);
  if (backend === "supabase") {
    const bucket = getSupabaseBucket(options);
    const { error } = await bucket.upload(releasePath, Buffer.from(json, "utf8"), {
      contentType: "application/json; charset=utf-8",
      upsert: false,
      cacheControl: "31536000",
    });
    if (error) {
      if (isSupabaseConflictError(error)) {
        throw new StoreReleaseConflictError();
      }
      throw new Error(`Không thể lưu gói phát hành: ${error.message || "Lỗi không xác định"}`);
    }
    return { backend: "supabase", releasePath };
  }

  const storeRoot = resolveStoreRoot(options?.storeDir);
  const releaseFile = resolveLocalPath(storeRoot, releasePath);
  assertExistingAncestorInsideRoot(storeRoot, releaseFile);
  if (existsSync(releaseFile)) {
    throw new StoreReleaseConflictError();
  }
  try {
    if (lstatSync(releaseFile).isSymbolicLink()) {
      throw new StoreReleaseInvalidPathError("Đường dẫn gói phát hành nằm ngoài phạm vi cho phép.");
    }
  } catch (cause) {
    if (cause instanceof StoreReleaseInvalidPathError) throw cause;
    /* file does not exist yet */
  }
  atomicWriteFile(releaseFile, json);
  return { backend: "local", releasePath };
}
