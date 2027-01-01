/// <reference lib="webworker" />

import type {
  ACompletionItem,
  APrepareRenameResult,
  AReference,
  ARenameResult,
  AScriptSymbols,
  ASignatureHelp,
  ASymbolLocation,
  ATypeMeta,
  AVarMeta,
} from "autolang-compiler";
import {
  checkAutolangSyntaxAndTypesWithMetrics,
  clearAutolangSymbolCache,
  detectLanguageServiceCapabilities,
  disposeAutolangCheckCompiler,
  findAutolangReferences,
  formatAutolangSource,
  getAutolangCapabilities,
  getAutolangCodeActions,
  getAutolangCompletionsAt,
  getAutolangDefinitionAt,
  getAutolangRenameEdits,
  getAutolangScopeAt,
  getAutolangScriptSymbols,
  getAutolangSignatureHelpAt,
  getAutolangTypeAt,
  lintAutolangSource,
  prepareAutolangRename,
  type AutolangCompileMetrics,
  type LanguageServiceCapabilities,
} from "./autolang-check";
import type {
  CompatCodeAction,
  CompatFormatOptions,
  CompatLintDiagnostic,
} from "@/runtime/worker/engine/autolang/compiler-compat";
import type { ProjectDiagnostic } from "./templates";

export type StudioCompilerWorkerRequest =
  | {
      type: "check";
      id: number;
      entryFile: string;
      files: Record<string, string>;
    }
  | {
      type: "capabilities";
      id: number;
      entryFile?: string;
      files?: Record<string, string>;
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
      type: "definition";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
    }
  | {
      type: "references";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
      includeDeclaration?: boolean;
    }
  | {
      type: "prepare-rename";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
    }
  | {
      type: "rename-edits";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
      newName: string;
    }
  | {
      type: "completions";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
    }
  | {
      type: "signature-help";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      line: number;
      column: number;
    }
  | {
      type: "format";
      id: number;
      source: string;
      options?: CompatFormatOptions;
    }
  | {
      type: "lint";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      includeShadowing?: boolean;
    }
  | {
      type: "code-actions";
      id: number;
      entryFile: string;
      files: Record<string, string>;
      startLine?: number;
      endLine?: number;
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
      type: "capabilities";
      id: number;
      ok: true;
      capabilities: LanguageServiceCapabilities;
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
      type: "definition";
      id: number;
      ok: true;
      location: ASymbolLocation | null;
    }
  | {
      type: "references";
      id: number;
      ok: true;
      references: AReference[];
    }
  | {
      type: "prepare-rename";
      id: number;
      ok: true;
      result: APrepareRenameResult;
    }
  | {
      type: "rename-edits";
      id: number;
      ok: true;
      result: ARenameResult;
    }
  | {
      type: "completions";
      id: number;
      ok: true;
      items: ACompletionItem[];
    }
  | {
      type: "signature-help";
      id: number;
      ok: true;
      signatureHelp: ASignatureHelp | null;
    }
  | {
      type: "format";
      id: number;
      ok: true;
      formatted: string | null;
    }
  | {
      type: "lint";
      id: number;
      ok: true;
      diagnostics: CompatLintDiagnostic[];
    }
  | {
      type: "code-actions";
      id: number;
      ok: true;
      actions: CompatCodeAction[];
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

  if (message.type === "capabilities") {
    void getAutolangCapabilities({
      entryFile: message.entryFile,
      files: message.files,
    })
      .then((capabilities) => post({ type: "capabilities", id: message.id, ok: true, capabilities }))
      .catch(() =>
        post({
          type: "capabilities",
          id: message.id,
          ok: true,
          capabilities: detectLanguageServiceCapabilities(null),
        }),
      );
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

  if (message.type === "definition") {
    void getAutolangDefinitionAt({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
    })
      .then((location) => post({ type: "definition", id: message.id, ok: true, location }))
      .catch(() => post({ type: "definition", id: message.id, ok: true, location: null }));
    return;
  }

  if (message.type === "references") {
    void findAutolangReferences({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
      includeDeclaration: message.includeDeclaration,
    })
      .then((references) => post({ type: "references", id: message.id, ok: true, references }))
      .catch(() => post({ type: "references", id: message.id, ok: true, references: [] }));
    return;
  }

  if (message.type === "prepare-rename") {
    void prepareAutolangRename({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
    })
      .then((result) => post({ type: "prepare-rename", id: message.id, ok: true, result }))
      .catch(() =>
        post({
          type: "prepare-rename",
          id: message.id,
          ok: true,
          result: { canRename: false, reason: "Không thể kiểm tra đổi tên." },
        }),
      );
    return;
  }

  if (message.type === "rename-edits") {
    void getAutolangRenameEdits({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
      newName: message.newName,
    })
      .then((result) => post({ type: "rename-edits", id: message.id, ok: true, result }))
      .catch(() =>
        post({
          type: "rename-edits",
          id: message.id,
          ok: true,
          result: { ok: false, edits: [], reason: "Không thể tạo chỉnh sửa đổi tên." },
        }),
      );
    return;
  }

  if (message.type === "completions") {
    void getAutolangCompletionsAt({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
    })
      .then((items) => post({ type: "completions", id: message.id, ok: true, items }))
      .catch(() => post({ type: "completions", id: message.id, ok: true, items: [] }));
    return;
  }

  if (message.type === "signature-help") {
    void getAutolangSignatureHelpAt({
      entryFile: message.entryFile,
      files: message.files,
      line: message.line,
      column: message.column,
    })
      .then((signatureHelp) => post({ type: "signature-help", id: message.id, ok: true, signatureHelp }))
      .catch(() => post({ type: "signature-help", id: message.id, ok: true, signatureHelp: null }));
    return;
  }

  if (message.type === "format") {
    void formatAutolangSource(message.source, message.options)
      .then((formatted) => post({ type: "format", id: message.id, ok: true, formatted }))
      .catch(() => post({ type: "format", id: message.id, ok: true, formatted: null }));
    return;
  }

  if (message.type === "lint") {
    void lintAutolangSource({
      entryFile: message.entryFile,
      files: message.files,
      includeShadowing: message.includeShadowing,
    })
      .then((diagnostics) => post({ type: "lint", id: message.id, ok: true, diagnostics }))
      .catch(() => post({ type: "lint", id: message.id, ok: true, diagnostics: [] }));
    return;
  }

  if (message.type === "code-actions") {
    void getAutolangCodeActions({
      entryFile: message.entryFile,
      files: message.files,
      startLine: message.startLine,
      endLine: message.endLine,
    })
      .then((actions) => post({ type: "code-actions", id: message.id, ok: true, actions }))
      .catch(() => post({ type: "code-actions", id: message.id, ok: true, actions: [] }));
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
