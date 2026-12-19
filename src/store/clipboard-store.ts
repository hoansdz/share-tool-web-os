import { create } from "zustand";

export type FileClipboardMode = "copy" | "cut";

export interface FileClipboardEntry {
  paths: string[];
  mode: FileClipboardMode;
  copiedAt: number;
}

interface ClipboardState {
  files: FileClipboardEntry | null;
  text: string | null;
  setFiles(paths: string[], mode: FileClipboardMode): void;
  clearFiles(): void;
  setText(value: string): void;
}

export const useClipboardStore = create<ClipboardState>()((set) => ({
  files: null,
  text: null,

  setFiles(paths, mode) {
    if (paths.length === 0) return;
    set({ files: { paths: [...paths], mode, copiedAt: Date.now() } });
  },

  clearFiles() {
    set({ files: null });
  },

  setText(value) {
    set({ text: value });
  },
}));
