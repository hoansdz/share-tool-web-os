import { osFs, type FsEntry } from "@/lib/os-fs";
import { HOME } from "@/lib/path";
import { sanitizeUserScopeId } from "@/lib/permissions";
import { downloadFileFromSupabaseUsers, getCloudStorageStatus, listSupabaseUserObjects } from "@/lib/supabase-storage";
import { ZipBuilder } from "@/lib/zip";

/** Something that should be in the archive but could not be read. */
export interface ExportProblem {
  path: string;
  message: string;
}

export interface ExportResult {
  blob: Blob;
  fileName: string;
  files: number;
  problems: ExportProblem[];
}

export interface ExportSource {
  list(dir: string): Promise<FsEntry[]>;
  readText(path: string): Promise<string>;
}

export interface ExportOptions {
  userId: string;
  /** Read `OsCloud` data and files that only exist in the account's cloud copy. */
  includeCloud: boolean;
  onProgress?: (label: string) => void;
  source?: ExportSource;
  getOpfsRoot?: () => Promise<FileSystemDirectoryHandle | null>;
  fetcher?: typeof fetch;
}

interface CloudListItem {
  path: string;
  isDir: boolean;
  updatedAt: string;
}

const ENCODER = new TextEncoder();
const CLOUD_CONCURRENCY = 6;

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function defaultOpfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return null;
  return navigator.storage.getDirectory();
}

async function runLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Packs everything the account owns into one ZIP:
 *
 * - `tep/`: the shared `~/` tree, app sources included;
 * - `du-lieu-app/<appId>/`: private app data (`OsState`, `OsData`, `OsTable`) on this device;
 * - `dam-may/<appId>/`: `OsCloud` files, with key-value pairs in `kv.json`.
 *
 * It only reads. Whatever cannot be read is listed in `problems` and in
 * `THIEU-DU-LIEU.txt`, so an incomplete archive never looks complete.
 */
export async function exportAllData(options: ExportOptions): Promise<ExportResult> {
  const { userId, includeCloud, onProgress } = options;
  const source = options.source ?? osFs;
  const zip = new ZipBuilder();
  const problems: ExportProblem[] = [];
  const homeFiles = new Set<string>();

  const addHome = (path: string, text: string, modifiedAt?: number) => {
    zip.add({ path: `tep/${path.slice(HOME.length + 1)}`, data: ENCODER.encode(text), modifiedAt });
  };

  const walkHome = async (dir: string): Promise<void> => {
    let entries: FsEntry[];
    try {
      entries = await source.list(dir);
    } catch (cause) {
      problems.push({ path: dir, message: messageOf(cause) });
      return;
    }
    for (const entry of entries) {
      if (entry.kind === "dir") {
        await walkHome(entry.path);
        continue;
      }
      homeFiles.add(entry.path);
      try {
        addHome(entry.path, await source.readText(entry.path), entry.modifiedAt);
      } catch (cause) {
        problems.push({ path: entry.path, message: messageOf(cause) });
      }
    }
  };

  onProgress?.("Đang đọc tệp…");
  await walkHome(HOME);

  onProgress?.("Đang đọc dữ liệu ứng dụng…");
  await addAppData(zip, problems, sanitizeUserScopeId(userId), options.getOpfsRoot ?? defaultOpfsRoot);

  if (includeCloud) {
    onProgress?.("Đang tải tệp chỉ có trên đám mây…");
    const remote = await listSupabaseUserObjects(userId);
    const status = getCloudStorageStatus(userId);
    // The listing reports a failure through the status, not by throwing.
    if (status.state !== "synced") problems.push({ path: "tep/ (đám mây)", message: status.message });
    await runLimited(
      remote.filter((file) => !homeFiles.has(file.path)),
      CLOUD_CONCURRENCY,
      async (file) => {
        const text = await downloadFileFromSupabaseUsers(userId, file.path).catch(() => null);
        if (text === null) problems.push({ path: file.path, message: "Không tải được từ đám mây." });
        else addHome(file.path, text, file.updatedAt);
      },
    );
    await addOsCloud(zip, problems, options.fetcher ?? fetch, onProgress);
  } else {
    problems.push({ path: "dam-may/", message: "Chưa đăng nhập hoặc đang tắt đồng bộ, nên không có dữ liệu trên đám mây." });
  }

  const files = zip.count;
  if (problems.length > 0) {
    const lines = problems.map((problem) => `- ${problem.path}: ${problem.message}`);
    zip.add({
      path: "THIEU-DU-LIEU.txt",
      data: ENCODER.encode(`\uFEFFNhững mục sau không có trong tệp này:\r\n\r\n${lines.join("\r\n")}\r\n`),
    });
  }

  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  return { blob: zip.build(), fileName: `webos-${stamp}.zip`, files, problems };
}

async function addAppData(
  zip: ZipBuilder,
  problems: ExportProblem[],
  scope: string,
  getRoot: () => Promise<FileSystemDirectoryHandle | null>,
): Promise<void> {
  const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
    try {
      const entries = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
      for await (const [name, handle] of entries) {
        const path = `${prefix}/${name}`;
        if (handle.kind === "directory") {
          await walk(handle as FileSystemDirectoryHandle, path);
          continue;
        }
        try {
          const file = await (handle as FileSystemFileHandle).getFile();
          zip.add({ path, data: new Uint8Array(await file.arrayBuffer()), modifiedAt: file.lastModified });
        } catch (cause) {
          problems.push({ path, message: messageOf(cause) });
        }
      }
    } catch (cause) {
      problems.push({ path: prefix, message: messageOf(cause) });
    }
  };

  try {
    let dir = await getRoot();
    if (!dir) return;
    for (const part of ["storage", scope, "appdata"]) dir = await dir.getDirectoryHandle(part);
    await walk(dir, "du-lieu-app");
  } catch (cause) {
    // No app has saved anything on this device yet.
    if ((cause as { name?: string } | null)?.name === "NotFoundError") return;
    problems.push({ path: "du-lieu-app", message: messageOf(cause) });
  }
}

async function addOsCloud(
  zip: ZipBuilder,
  problems: ExportProblem[],
  fetcher: typeof fetch,
  onProgress?: (label: string) => void,
): Promise<void> {
  const get = async <T>(route: string, params: Record<string, string> = {}): Promise<T> => {
    const response = await fetcher(`/api/cloud/${route}?${new URLSearchParams(params)}`, { cache: "no-store" });
    const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!response.ok || body === null) throw new Error(body?.error ?? `Máy chủ trả lỗi ${response.status}`);
    return body;
  };

  let appIds: string[];
  try {
    appIds = (await get<{ appIds: string[] }>("apps")).appIds;
  } catch (cause) {
    problems.push({ path: "dam-may/", message: messageOf(cause) });
    return;
  }

  for (const appId of appIds) {
    onProgress?.(`Đang tải dữ liệu đám mây của ${appId}…`);
    const root = `dam-may/${appId}`;
    try {
      const rows = await get<unknown[]>("kv/keys", { appId });
      if (rows.length > 0) {
        zip.add({ path: `${root}/kv.json`, data: ENCODER.encode(JSON.stringify(rows, null, 2)) });
      }
    } catch (cause) {
      problems.push({ path: `${root}/kv.json`, message: messageOf(cause) });
    }

    const files: CloudListItem[] = [];
    const walk = async (dir: string): Promise<void> => {
      try {
        for (const item of await get<CloudListItem[]>("files/list", { appId, path: dir })) {
          if (item.isDir) await walk(item.path);
          else files.push(item);
        }
      } catch (cause) {
        problems.push({ path: `${root}/tep/${dir}`, message: messageOf(cause) });
      }
    };
    await walk("");

    await runLimited(files, CLOUD_CONCURRENCY, async (file) => {
      const path = `${root}/tep/${file.path}`;
      try {
        const { content } = await get<{ content: string }>("files", { appId, path: file.path, encoding: "base64" });
        zip.add({ path, data: fromBase64(content), modifiedAt: Date.parse(file.updatedAt) || undefined });
      } catch (cause) {
        problems.push({ path, message: messageOf(cause) });
      }
    });
  }
}

/** Browser-only: hands the archive to the browser's downloads. */
export function downloadExport(result: ExportResult): void {
  const url = URL.createObjectURL(result.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = result.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
