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
  detectLanguageServiceCapabilities,
  disposeAutolangCheckCompiler,
  findAutolangReferences,
  getAutolangCapabilities,
  getAutolangCompletionsAt,
  getAutolangDefinitionAt,
  getAutolangRenameEdits,
  getAutolangScopeAt,
  getAutolangScriptSymbols,
  getAutolangSignatureHelpAt,
  getAutolangTypeAt,
  prepareAutolangRename,
  type AutolangCheckResult,
  type LanguageServiceCapabilities,
} from "./autolang-check";
import type {
  StudioCompilerWorkerRequest,
  StudioCompilerWorkerResponse,
} from "./autolang-check.worker";

interface PendingRequest {
  id: number;
  entryFile: string;
  files: Record<string, string>;
  droppedBeforeSend: number;
  resolve: (result: AutolangCheckResult) => void;
}

let worker: Worker | null = null;
let workerRefCount = 0;
let nextRequestId = 1;
let activeRequest: PendingRequest | null = null;
let queuedRequest: PendingRequest | null = null;
let droppedBeforeSend = 0;
const pendingMetaRequests = new Map<number, (response: StudioCompilerWorkerResponse) => void>();

function makeSupersededClientResult(droppedCount: number, inWorker: boolean): AutolangCheckResult {
  return {
    diagnostics: [],
    metrics: {
      durationMs: 0,
      setupMs: 0,
      compileMs: 0,
      moduleCount: 0,
      reusedCompiler: false,
      droppedCount,
      superseded: true,
      inWorker,
    },
  };
}

function makeWorkerErrorResult(entryFile: string, message: string): AutolangCheckResult {
  return {
    diagnostics: [
      {
        id: "atl-compiler-worker-error",
        severity: "error",
        file: entryFile,
        message,
      },
    ],
    metrics: {
      durationMs: 0,
      setupMs: 0,
      compileMs: 0,
      moduleCount: 0,
      reusedCompiler: false,
      droppedCount: 0,
      superseded: false,
      inWorker: true,
    },
  };
}

function ensureWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (worker) return worker;

  try {
    const instance = new Worker(new URL("./autolang-check.worker.ts", import.meta.url), {
      type: "module",
      name: "studio:autolang-check",
    });

    instance.onmessage = (event: MessageEvent<StudioCompilerWorkerResponse>) => {
      const response = event.data;
      if (response.type !== "result") {
        const resolver = pendingMetaRequests.get(response.id);
        if (resolver) {
          pendingMetaRequests.delete(response.id);
          resolver(response);
        }
        return;
      }
      const current = activeRequest;
      if (!current || current.id !== response.id) return;

      activeRequest = null;
      if (response.ok) {
        current.resolve({
          diagnostics: response.diagnostics,
          metrics: {
            ...response.metrics,
            droppedCount: response.metrics.droppedCount + current.droppedBeforeSend,
            inWorker: true,
          },
        });
      } else {
        current.resolve(makeWorkerErrorResult(current.entryFile, response.error));
      }
      flushNextToWorker();
    };

    instance.onerror = (event) => {
      const message = event.message || "Trình kiểm tra biên dịch gặp sự cố ngoài dự kiến.";
      const current = activeRequest;
      activeRequest = null;
      disposeAutolangCheckWorker();
      if (current) {
        current.resolve(makeWorkerErrorResult(current.entryFile, message));
      }
    };

    worker = instance;
    return worker;
  } catch {
    return null;
  }
}

function flushNextToWorker(): void {
  if (activeRequest || !queuedRequest) return;
  const instance = ensureWorker();
  if (!instance) {
    const fallbackTask = queuedRequest;
    queuedRequest = null;
    void checkAutolangSyntaxAndTypesWithMetrics({
      entryFile: fallbackTask.entryFile,
      files: fallbackTask.files,
    }).then(fallbackTask.resolve);
    return;
  }

  const next = queuedRequest;
  queuedRequest = null;
  next.droppedBeforeSend = droppedBeforeSend;
  droppedBeforeSend = 0;
  activeRequest = next;
  const payload: StudioCompilerWorkerRequest = {
    type: "check",
    id: next.id,
    entryFile: next.entryFile,
    files: next.files,
  };
  instance.postMessage(payload);
}

/**
 * Run Autolang syntax and type checking in a dedicated Web Worker (with direct
 * fallback when `Worker` is unavailable). Keeps only the latest pending request
 * on the main thread to avoid structured-cloning stale project snapshots.
 */
export function checkAutolangInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<AutolangCheckResult> {
  if (typeof Worker === "undefined") {
    return checkAutolangSyntaxAndTypesWithMetrics(options);
  }

  const id = nextRequestId++;
  return new Promise<AutolangCheckResult>((resolve) => {
    if (queuedRequest) {
      const stale = queuedRequest;
      droppedBeforeSend += 1;
      stale.resolve(makeSupersededClientResult(droppedBeforeSend, true));
    }
    queuedRequest = {
      id,
      entryFile: options.entryFile,
      files: options.files,
      droppedBeforeSend: 0,
      resolve,
    };
    flushNextToWorker();
  });
}

export function retainAutolangCheckWorker(): void {
  workerRefCount += 1;
}

export function releaseAutolangCheckWorker(): void {
  workerRefCount = Math.max(0, workerRefCount - 1);
  if (workerRefCount === 0) {
    disposeAutolangCheckWorker();
  }
}

export function disposeAutolangCheckWorker(): void {
  for (const [, resolve] of pendingMetaRequests) {
    resolve({ type: "symbols", id: -1, ok: true, symbols: null });
  }
  pendingMetaRequests.clear();
  if (queuedRequest) {
    const stale = queuedRequest;
    queuedRequest = null;
    stale.resolve(makeSupersededClientResult(droppedBeforeSend, true));
  }
  activeRequest = null;
  droppedBeforeSend = 0;

  if (worker) {
    try {
      const message: StudioCompilerWorkerRequest = { type: "dispose" };
      worker.postMessage(message);
    } catch {
      /* ignore teardown post errors */
    }
    worker.terminate();
    worker = null;
  } else {
    disposeAutolangCheckCompiler();
  }
}

export function getAutolangSymbolsInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<AScriptSymbols | null> {
  const instance = ensureWorker();
  if (!instance) return getAutolangScriptSymbols(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "symbols" ? resp.symbols : null);
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "symbols",
      id,
      entryFile: options.entryFile,
      files: options.files,
    };
    instance.postMessage(payload);
  });
}

export function getAutolangScopeInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<AVarMeta[]> {
  const instance = ensureWorker();
  if (!instance) return getAutolangScopeAt(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "scope" ? resp.scope : []);
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "scope",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
    };
    instance.postMessage(payload);
  });
}

export function getAutolangTypeInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ATypeMeta | null> {
  const instance = ensureWorker();
  if (!instance) return getAutolangTypeAt(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "type" ? resp.typeMeta : null);
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "type",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
    };
    instance.postMessage(payload);
  });
}

export function getAutolangCapabilitiesInWorker(options?: {
  entryFile?: string;
  files?: Record<string, string>;
}): Promise<LanguageServiceCapabilities> {
  const instance = ensureWorker();
  if (!instance) return getAutolangCapabilities(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "capabilities" ? resp.capabilities : detectLanguageServiceCapabilities(null));
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "capabilities",
      id,
      entryFile: options?.entryFile,
      files: options?.files,
    };
    instance.postMessage(payload);
  });
}

export function getAutolangDefinitionInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ASymbolLocation | null> {
  const instance = ensureWorker();
  if (!instance) return getAutolangDefinitionAt(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "definition" ? resp.location : null);
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "definition",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
    };
    instance.postMessage(payload);
  });
}

export function findAutolangReferencesInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
  includeDeclaration?: boolean;
}): Promise<AReference[]> {
  const instance = ensureWorker();
  if (!instance) return findAutolangReferences(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "references" ? resp.references : []);
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "references",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
      includeDeclaration: options.includeDeclaration,
    };
    instance.postMessage(payload);
  });
}

export function prepareAutolangRenameInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<APrepareRenameResult> {
  const instance = ensureWorker();
  if (!instance) return prepareAutolangRename(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(
        resp.type === "prepare-rename"
          ? resp.result
          : { canRename: false, reason: "Yêu cầu đã bị hủy." },
      );
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "prepare-rename",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
    };
    instance.postMessage(payload);
  });
}

export function getAutolangRenameEditsInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
  newName: string;
}): Promise<ARenameResult> {
  const instance = ensureWorker();
  if (!instance) return getAutolangRenameEdits(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(
        resp.type === "rename-edits"
          ? resp.result
          : { ok: false, edits: [], reason: "Yêu cầu đã bị hủy." },
      );
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "rename-edits",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
      newName: options.newName,
    };
    instance.postMessage(payload);
  });
}

export function getAutolangCompletionsInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ACompletionItem[]> {
  const instance = ensureWorker();
  if (!instance) return getAutolangCompletionsAt(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "completions" ? resp.items : []);
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "completions",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
    };
    instance.postMessage(payload);
  });
}

export function getAutolangSignatureHelpInWorker(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ASignatureHelp | null> {
  const instance = ensureWorker();
  if (!instance) return getAutolangSignatureHelpAt(options);
  const id = nextRequestId++;
  return new Promise((resolve) => {
    pendingMetaRequests.set(id, (resp) => {
      resolve(resp.type === "signature-help" ? resp.signatureHelp : null);
    });
    const payload: StudioCompilerWorkerRequest = {
      type: "signature-help",
      id,
      entryFile: options.entryFile,
      files: options.files,
      line: options.line,
      column: options.column,
    };
    instance.postMessage(payload);
  });
}
