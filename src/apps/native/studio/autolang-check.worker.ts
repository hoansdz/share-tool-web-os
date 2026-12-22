/// <reference lib="webworker" />

import type { AScriptSymbols, ATypeMeta, AVarMeta } from "autolang-compiler";
import {
  checkAutolangSyntaxAndTypesWithMetrics,
  clearAutolangSymbolCache,
  disposeAutolangCheckCompiler,
  getAutolangScopeAt,
  getAutolangScriptSymbols,
  getAutolangTypeAt,
  type AutolangCompileMetrics,
} from "./autolang-check";
import type { ProjectDiagnostic } from "./templates";

export type StudioCompilerWorkerRequest =
  | {
      type: "check";
      id: number;
      entryFile: string;
      files: Record<string, string>;
    }
  | {
      type: "symbols";
      id: number;
      entryFile: string;
      files: Record<string, string>;
    }
  | {
      type: "scope";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
    }
  | {
      type: "type";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
    }
  | {
      type: "dispose";
    };

export type StudioCompilerWorkerResponse =
  | {
      type: "result";
      id: number;
      ok: true;
      diagnostics: ProjectDiagnostic[];
      metrics: AutolangCompileMetrics;
    }
  | {
      type: "symbols";
      id: number;
      ok: true;
      symbols: AScriptSymbols | null;
    }
  | {
      type: "scope";
      id: number;
      ok: true;
      scope: AVarMeta[];
    }
  | {
      type: "type";
      id: number;
      ok: true;
      typeMeta: ATypeMeta | null;
    }
  | {
      type: "result";
      id: number;
      ok: false;
      error: string;
    };

const scope = self as unknown as DedicatedWorkerGlobalScope;

function post(message: StudioCompilerWorkerResponse): void {
  scope.postMessage(message);
}

scope.onmessage = (event: MessageEvent<StudioCompilerWorkerRequest>) => {
  const message = event.data;
  if (message.type === "dispose") {
    clearAutolangSymbolCache();
    disposeAutolangCheckCompiler();
    return;
  }

  if (message.type === "symbols") {
    void getAutolangScriptSymbols({
      entryFile: message.entryFile,
      files: message.files,
    })
      .then((symbols) => post({ type: "symbols", id: message.id, ok: true, symbols }))
      .catch(() => post({ type: "symbols", id: message.id, ok: true, symbols: null }));
    return;
  }

  if (message.type === "scope") {
    void getAutolangScopeAt({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
    })
      .then((items) => post({ type: "scope", id: message.id, ok: true, scope: items }))
      .catch(() => post({ type: "scope", id: message.id, ok: true, scope: [] }));
    return;
  }

  if (message.type === "type") {
    void getAutolangTypeAt({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
    })
      .then((typeMeta) => post({ type: "type", id: message.id, ok: true, typeMeta }))
      .catch(() => post({ type: "type", id: message.id, ok: true, typeMeta: null }));
    return;
  }

  void checkAutolangSyntaxAndTypesWithMetrics({
    entryFile: message.entryFile,
    files: message.files,
  })
    .then((result) => {
      post({
        type: "result",
        id: message.id,
        ok: true,
        diagnostics: result.diagnostics,
        metrics: { ...result.metrics, inWorker: true },
      });
    })
    .catch((cause) => {
      post({
        type: "result",
        id: message.id,
        ok: false,
        error: cause instanceof Error ? cause.message : String(cause),
      });
    });
};
