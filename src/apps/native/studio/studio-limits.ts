import { osFs } from "@/lib/os-fs";
import { HOME, isInside, normalizeFsPath } from "@/lib/path";

/** App Studio refuses to open/save/format files larger than this (E1). */
export const MAX_STUDIO_FILE_BYTES = 2 * 1024 * 1024;

const ENCODER = new TextEncoder();

export function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function byteLengthOfText(text: string): number {
  return ENCODER.encode(text).byteLength;
}

export function studioFileTooLargeMessage(bytes: number): string {
  return `Tệp quá lớn (${formatByteSize(bytes)}). App Studio chỉ hỗ trợ tệp tối đa ${formatByteSize(MAX_STUDIO_FILE_BYTES)}.`;
}

/** E3: every Studio path must stay inside the shared `/home` tree. */
export function isInsideStudioHome(path: string): boolean {
  try {
    return isInside(normalizeFsPath(path), HOME);
  } catch {
    return false;
  }
}

export function studioPathError(path: string): string {
  return `Đường dẫn nằm ngoài thư mục ~: ${path}`;
}

/** E3 guard for filesystem mutations initiated by Studio dialogs/hooks. */
export function assertInsideStudioHome(path: string): void {
  if (!isInsideStudioHome(path)) throw new Error(studioPathError(path));
}

/** E1 + E3 guard before opening a file into a Studio buffer. */
export async function assertStudioFileReadable(path: string): Promise<{ size: number }> {
  assertInsideStudioHome(path);
  const stat = await osFs.stat(path);
  if (!stat) throw new Error(`Không tìm thấy tệp: ${path}`);
  if (stat.kind !== "file") throw new Error(`Không phải tệp: ${path}`);
  if (stat.size > MAX_STUDIO_FILE_BYTES) {
    throw new Error(studioFileTooLargeMessage(stat.size));
  }
  return { size: stat.size };
}

/** E1 guard for buffers about to be written to disk. */
export function assertStudioTextSize(text: string): number {
  const bytes = byteLengthOfText(text);
  if (bytes > MAX_STUDIO_FILE_BYTES) {
    throw new Error(studioFileTooLargeMessage(bytes));
  }
  return bytes;
}
