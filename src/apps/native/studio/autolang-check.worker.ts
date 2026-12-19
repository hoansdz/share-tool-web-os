/// <reference lib="webworker" />

import {
  checkAutolangSyntaxAndTypesWithMetrics,
  disposeAutolangCheckCompiler,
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
    disposeAutolangCheckCompiler();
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
