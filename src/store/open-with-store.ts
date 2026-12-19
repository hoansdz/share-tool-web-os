import { create } from "zustand";

export interface OpenFileRequest {
  seq: number;
  appId: string;
  targetInstanceId: string | null;
  path: string;
}

interface OpenWithState {
  /** Legacy helper preserved for single-editor shortcuts; prefer `lastRequest`. */
  editorPath: string | null;
  requestSeq: number;
  lastRequest: OpenFileRequest | null;
  requestEditor(path: string, targetInstanceId?: string | null): void;
  requestOpenFile(appId: string, path: string, targetInstanceId?: string | null): void;
}

export const useOpenWithStore = create<OpenWithState>()((set) => ({
  editorPath: null,
  requestSeq: 0,
  lastRequest: null,
  requestEditor: (path, targetInstanceId = null) =>
    set((state) => {
      const seq = state.requestSeq + 1;
      return {
        editorPath: path,
        requestSeq: seq,
        lastRequest: { seq, appId: "editor", targetInstanceId, path },
      };
    }),
  requestOpenFile: (appId, path, targetInstanceId = null) =>
    set((state) => {
      const seq = state.requestSeq + 1;
      return {
        ...(appId === "editor" ? { editorPath: path } : {}),
        requestSeq: seq,
        lastRequest: { seq, appId, targetInstanceId, path },
      };
    }),
}));
