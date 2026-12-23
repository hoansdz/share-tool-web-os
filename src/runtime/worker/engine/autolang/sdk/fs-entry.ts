import type { VirtualDirEntry } from "../../../../contracts/fs";

/** Host directory entry -> Autolang `FsEntry` fields (whole numbers only). */
export function toFsEntryDto(entry: VirtualDirEntry) {
  return {
    path: String(entry.path ?? ""),
    kind: String(entry.kind ?? "file"),
    size: Number.isFinite(entry.size) ? Math.trunc(entry.size) : 0,
    updatedAt: Number.isFinite(entry.updatedAt) ? Math.trunc(entry.updatedAt) : 0,
  };
}
