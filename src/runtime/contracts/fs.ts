/** Virtual FS surface shared by the shell, the worker and the OS SDK. */

export type FileMode = "r" | "w" | "rw";

export interface FileHandle {
  readonly fd: number;
  readonly path: string;
  readonly mode: FileMode;
  readonly isDirty: boolean;
  readonly size: number;
}

export interface VirtualDirEntry {
  path: string;
  kind: "file" | "dir";
  size: number;
  updatedAt: number;
}

/** ABI-level FS used by native host functions (sync, string based). */
export interface HostFileSystem {
  open(path: string, mode: string): number;
  read(fd: number): string;
  write(fd: number, data: string): void;
  flush(fd: number): void;
  close(fd: number): void;
  exists(path: string): number;
  list(dir: string): string;
  remove(path: string): number;
  /** Convenience: open("r") + read + close. */
  readText(path: string): string;
  /** Convenience: open("w") + write + flush + close. */
  writeText(path: string, data: string): void;
  /** Create a directory; 1 when it was created, 0 when it already existed. */
  mkdir(path: string): number;
  /** Entry metadata as JSON, or "" when the path does not exist. */
  stat(path: string): string;
  /** Optional binary-safe copy preserving bytes without UTF-8 round-trip. */
  copy?(src: string, dest: string): void;
  /** Optional binary-safe move rejecting self-overwrite. */
  move?(src: string, dest: string): void;
  /** Optional binary-safe read returning a copied byte array. */
  readBytes?(path: string): Uint8Array;
  /** Optional binary-safe write storing raw bytes. */
  writeBytes?(path: string, bytes: Uint8Array): void;
  /** Optional append text helper. */
  appendText?(path: string, data: string): void;
  /** Optional rename within the same directory or normalized target. */
  rename?(src: string, dest: string): void;
  /** Optional atomic-style write returning persistence metadata. */
  writeAtomic?(path: string, data: string): { ok: boolean; path: string; bytes: number; error?: string };
}

export interface FsChange {
  path: string;
  size: number;
  updatedAt: number;
  kind?: "write" | "remove";
}
