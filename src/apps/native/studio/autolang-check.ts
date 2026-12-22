import type {
  AAnalysisResult,
  ACompiler,
  ACompletionItem,
  ADiagnostic,
  APrepareRenameResult,
  AReference,
  ARenameResult,
  AScriptSymbols,
  ASignatureHelp,
  ASymbolLocation,
  ATypeMeta,
  AVarMeta,
  AutolangNativeFunc,
} from "autolang-compiler";
import { AUTOLANG_OS_NATIVE_NAMES } from "@/runtime/api/autolang-os-api";
import { OS_SDK_SPECS } from "@/runtime/api/os-sdk";
import {
  prepareAutolangEntrySource,
  sortAutolangModules,
} from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { ALL_AUTOLANG_MODULES } from "@/runtime/worker/engine/autolang/framework/registry";
import { registerAutolangModules, validateModuleImports } from "@/runtime/worker/engine/autolang/framework/resolver";
import {
  buildProjectSchedules,
  createClientSchedulerStubs,
  OS_SCHEDULER_CLIENT_SDK_SOURCE,
} from "@/runtime/autolang/scheduler";
import { autolangRangeToUtf16Range } from "./source-range";
import type { ProjectDiagnostic } from "./templates";

const DIAG_LOC_RE = /^([^\n:]+?):(\d+)(?::(\d+))?:\s*([\s\S]+)$/;

function createCompileTimeSdkStubs(): Record<string, AutolangNativeFunc> {
  const stubs: Record<string, AutolangNativeFunc> = {};
  for (const spec of OS_SDK_SPECS) {
    stubs[spec.name] = () => {
      switch (spec.returns) {
        case "Void":
          return undefined;
        case "Int":
        case "Double":
          return 0;
        case "Boolean":
          return false;
        case "String[]":
          return [];
        default:
          return "";
      }
    };
  }
  for (const nativeName of AUTOLANG_OS_NATIVE_NAMES) {
    stubs[nativeName] = () => undefined;
  }
  for (const spec of OS_SDK_SPECS) {
    if (spec.name.startsWith("ui_") && !(`__${spec.name}` in stubs)) {
      stubs[`__${spec.name}`] = stubs[spec.name];
    }
  }
  for (const mod of ALL_AUTOLANG_MODULES) {
    for (const nativeName of mod.nativeNames ?? []) {
      if (!(nativeName in stubs)) {
        stubs[nativeName] = () => undefined;
      }
    }
  }
  return stubs;
}

const SDK_STUBS = createCompileTimeSdkStubs();

export interface AutolangCompileMetrics {
  durationMs: number;
  setupMs: number;
  compileMs: number;
  moduleCount: number;
  reusedCompiler: boolean;
  droppedCount: number;
  superseded: boolean;
  memoryBytes?: number;
  jsHeapUsedBytes?: number;
  inWorker: boolean;
  cacheHit?: boolean;
  diskReads?: number;
}

export interface AutolangCheckResult {
  diagnostics: ProjectDiagnostic[];
  metrics: AutolangCompileMetrics;
}

interface PendingCheckTask {
  entryFile: string;
  files: Record<string, string>;
  resolve: (result: AutolangCheckResult) => void;
}

let cachedCompiler: ACompiler | null = null;
let cachedModules: Array<{ name: string; source: string }> = [];
let cachedClientSchedulerSource = "";
let collectedMessages: Array<{ severity: "error" | "warn"; text: string }> = [];
let isCompiling = false;
let pendingTask: PendingCheckTask | null = null;
let queuedDroppedCount = 0;

function readJsHeapUsedBytes(): number | undefined {
  const perf = globalThis.performance as (Performance & { memory?: { usedJSHeapSize?: number } }) | undefined;
  const used = perf?.memory?.usedJSHeapSize;
  return typeof used === "number" && Number.isFinite(used) ? used : undefined;
}

function modulesEqual(
  prev: Array<{ name: string; source: string }>,
  next: Array<{ name: string; source: string }>,
): boolean {
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i].name !== next[i].name || prev[i].source !== next[i].source) return false;
  }
  return true;
}

function isRunningInWorker(): boolean {
  return (
    typeof globalThis.self !== "undefined" &&
    typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== "undefined" &&
    globalThis.self instanceof ((globalThis as unknown as { WorkerGlobalScope: new () => unknown }).WorkerGlobalScope)
  );
}

function makeSupersededResult(droppedCount: number): AutolangCheckResult {
  return {
    diagnostics: [],
    metrics: {
      durationMs: 0,
      setupMs: 0,
      compileMs: 0,
      moduleCount: 0,
      reusedCompiler: Boolean(cachedCompiler),
      droppedCount,
      superseded: true,
      jsHeapUsedBytes: readJsHeapUsedBytes(),
      inWorker: isRunningInWorker(),
    },
  };
}

export interface LanguageServiceCapabilities {
  diagnostics: boolean;
  symbols: boolean;
  symbolRanges: boolean;
  typeResolution: boolean;
  scopeCompletion: boolean;
  definitions: boolean;
  references: boolean;
  rename: boolean;
  signatureHelp: boolean;
  analysisSession: boolean;
}

export function detectLanguageServiceCapabilities(compiler: ACompiler | null): LanguageServiceCapabilities {
  if (!compiler) {
    return {
      diagnostics: false,
      symbols: false,
      symbolRanges: false,
      typeResolution: false,
      scopeCompletion: false,
      definitions: false,
      references: false,
      rename: false,
      signatureHelp: false,
      analysisSession: false,
    };
  }
  const hasAnalysisSession =
    typeof compiler.analyzeProject === "function" && typeof compiler.disposeAnalysis === "function";
  return {
    diagnostics: typeof compiler.getDiagnostics === "function",
    symbols: typeof compiler.getScriptSymbols === "function",
    symbolRanges: hasAnalysisSession,
    typeResolution:
      typeof compiler.getTypeAtPosition === "function" || typeof compiler.typeOf === "function",
    scopeCompletion:
      typeof compiler.getCompletions === "function" || typeof compiler.scopeAt === "function",
    definitions: typeof compiler.getDefinitionAtPosition === "function",
    references: typeof compiler.findReferences === "function",
    rename:
      typeof compiler.prepareRename === "function" && typeof compiler.getRenameEdits === "function",
    signatureHelp: typeof compiler.getSignatureHelp === "function",
    analysisSession: hasAnalysisSession,
  };
}

let cachedAnalysisKey = "";
let cachedAnalysisResult: AAnalysisResult | null = null;

function disposeCachedAnalysis(): void {
  if (cachedCompiler && typeof cachedCompiler.disposeAnalysis === "function") {
    try {
      cachedCompiler.disposeAnalysis();
    } catch {
      /* ignore teardown errors */
    }
  }
  cachedAnalysisKey = "";
  cachedAnalysisResult = null;
}

export function disposeAutolangCheckCompiler(): void {
  disposeCachedAnalysis();
  cachedCompiler?.dispose();
  cachedCompiler = null;
  cachedModules = [];
  cachedClientSchedulerSource = "";
  symbolCache.clear();
}

async function ensureCompiler(
  modules: Array<{ name: string; source: string }>,
  clientSchedulerSource = "",
): Promise<{ compiler: ACompiler; reused: boolean }> {
  if (
    cachedCompiler &&
    modulesEqual(cachedModules, modules) &&
    cachedClientSchedulerSource === clientSchedulerSource
  ) {
    return { compiler: cachedCompiler, reused: true };
  }

  disposeAutolangCheckCompiler();

  const { ACompiler: ACompilerClass } = await import("autolang-compiler");
  const compiler = await ACompilerClass.create({
    limits: {
      maxOpcodeCount: 1_000_000,
      maxMemoryBytes: 16_777_216,
    },
    libraries: {
      file: { enabled: false },
      http: { enabled: false },
    },
  });

  compiler.setOnError((msg: string) => collectedMessages.push({ severity: "error", text: msg }));
  compiler.setOnWarning((msg: string) => collectedMessages.push({ severity: "warn", text: msg }));
  registerAutolangModules(compiler, SDK_STUBS);

  if (clientSchedulerSource) {
    compiler.registerBuiltInLibrary(
      "os_scheduler_sdk",
      OS_SCHEDULER_CLIENT_SDK_SOURCE,
      { autoImport: true },
      createClientSchedulerStubs(),
    );
    compiler.registerBuiltInLibrary(
      "__scheduler_client_generated",
      clientSchedulerSource,
      { autoImport: true },
    );
  }

  for (const { name, source } of modules) {
    compiler.registerBuiltInLibrary(name, source, { autoImport: false });
  }

  cachedCompiler = compiler;
  cachedModules = modules;
  cachedClientSchedulerSource = clientSchedulerSource;
  return { compiler, reused: false };
}

function resolveDiagnosticFile(
  rawFile: string,
  entryFile: string,
  relFiles: Record<string, string>,
): string {
  const cleaned = rawFile.trim().replace(/\\/g, "/");
  if (!cleaned || cleaned === "input.al" || cleaned === "os_sdk" || cleaned === "app_framework") {
    return entryFile;
  }
  if (relFiles[cleaned] !== undefined) return cleaned;
  if (!cleaned.toLowerCase().endsWith(".atl") && relFiles[`${cleaned}.atl`] !== undefined) {
    return `${cleaned}.atl`;
  }
  return cleaned;
}

export function adaptStructuredDiagnostic(
  diag: ADiagnostic,
  entryFile: string,
  relFiles: Record<string, string>,
  index: number,
): ProjectDiagnostic {
  const severity: ProjectDiagnostic["severity"] =
    diag.severity === "warning"
      ? "warn"
      : diag.severity === "info" || diag.severity === "hint"
        ? "info"
        : "error";
  const resolvedFile = resolveDiagnosticFile(diag.file ?? "", entryFile, relFiles);
  const targetSource = relFiles[resolvedFile];

  const startLine = Number.isFinite(diag.line) && diag.line > 0 ? diag.line : 1;
  const startCol = Number.isFinite(diag.col) && diag.col > 0 ? diag.col : 1;
  const hasEnd =
    Number.isFinite(diag.endLine) &&
    diag.endLine > 0 &&
    Number.isFinite(diag.endCol) &&
    diag.endCol > 0;

  let line: number | undefined = diag.line > 0 ? diag.line : undefined;
  let column: number | undefined = diag.col > 0 ? diag.col : undefined;
  let endLine: number | undefined = hasEnd ? diag.endLine : undefined;
  let endColumn: number | undefined = hasEnd ? diag.endCol : undefined;

  if (targetSource !== undefined && diag.line > 0) {
    const converted = autolangRangeToUtf16Range(targetSource, {
      startLine,
      startColumn: startCol,
      ...(hasEnd ? { endLine: diag.endLine, endColumn: diag.endCol } : {}),
    });
    line = converted.line;
    column = converted.column;
    if (hasEnd) {
      endLine = converted.endLine;
      endColumn = converted.endColumn;
    }
  }

  return {
    id: `atl-${severity}-${diag.code || "diag"}-${resolvedFile}-${line ?? 0}-${column ?? 0}-${index}`,
    source: "autolang-compiler",
    ...(diag.code ? { code: diag.code } : {}),
    severity,
    file: resolvedFile,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(endColumn !== undefined ? { endColumn } : {}),
    message: (diag.message || "").trim(),
  };
}

/**
 * Parse a raw `autolang-compiler` diagnostic string such as
 * `"main.atl:12: Type mismatch...\nHint: ..."` or `"lib/helper:4: ..."`
 * into a structured `{ file, line, column, message }`.
 */
export function parseAutolangCompilerMessage(
  raw: string,
  entryFile: string,
  relFiles: Record<string, string>,
  severity: "error" | "warn",
  index: number,
): ProjectDiagnostic {
  const trimmed = raw.trim();
  const match = DIAG_LOC_RE.exec(trimmed);
  if (!match) {
    return {
      id: `atl-${severity}-${index}`,
      severity,
      file: entryFile,
      message: trimmed,
    };
  }

  const rawFile = match[1].trim();
  const rawLine = Number.parseInt(match[2], 10);
  const column = match[3] ? Number.parseInt(match[3], 10) : undefined;
  const message = match[4].trim();

  let resolvedFile = entryFile;
  if (rawFile === "os_sdk" || rawFile === "app_framework") {
    resolvedFile = entryFile;
  } else if (relFiles[rawFile] !== undefined) {
    resolvedFile = rawFile;
  } else if (!rawFile.toLowerCase().endsWith(".atl") && relFiles[`${rawFile}.atl`] !== undefined) {
    resolvedFile = `${rawFile}.atl`;
  } else if (rawFile) {
    resolvedFile = rawFile;
  }

  const targetSource = relFiles[resolvedFile];
  const maxLines = targetSource ? targetSource.split("\n").length : rawLine;
  const line = Number.isFinite(rawLine) ? Math.max(1, Math.min(rawLine, maxLines)) : undefined;

  return {
    id: `atl-${severity}-${resolvedFile}-${line ?? 0}-${index}`,
    severity,
    file: resolvedFile,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
    message,
  };
}

async function executeCheck(
  entryFile: string,
  files: Record<string, string>,
  droppedCount: number,
): Promise<AutolangCheckResult> {
  const startedAll = performance.now();
  const entrySource = files[entryFile];
  if (entrySource === undefined) {
    return {
      diagnostics: [{ id: "missing-entry", file: entryFile, severity: "error", message: "Missing " + entryFile }],
      metrics: {
        durationMs: 0,
        setupMs: 0,
        compileMs: 0,
        moduleCount: 0,
        reusedCompiler: Boolean(cachedCompiler),
        droppedCount,
        superseded: false,
        jsHeapUsedBytes: readJsHeapUsedBytes(),
        inWorker: isRunningInWorker(),
      },
    };
  }

  const hasScheduleDir = Object.keys(files).some((k) => k.replace(/\\/g, "/").startsWith("schedule/"));
  const hasSharedDir = Object.keys(files).some((k) => k.replace(/\\/g, "/").startsWith("shared/"));
  let clientSchedulerSource = "";
  const extraDiagnostics: ProjectDiagnostic[] = [];

  if (hasScheduleDir || hasSharedDir) {
    const scheduleBuild = await buildProjectSchedules(files);
    for (const d of scheduleBuild.diagnostics) {
      extraDiagnostics.push({
        id: d.id,
        severity: d.severity,
        file: d.file,
        ...(d.line !== undefined ? { line: d.line } : {}),
        ...(d.column !== undefined ? { column: d.column } : {}),
        message: d.message,
      });
    }
    if (scheduleBuild.discovery.schedules.length > 0 && scheduleBuild.discovery.errors.length === 0) {
      clientSchedulerSource = scheduleBuild.clientSdk.source;
    }
  }

  const clientOnlyFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    const norm = k.replace(/\\/g, "/");
    if (!norm.startsWith("schedule/")) {
      clientOnlyFiles[k] = v;
    }
  }

  const modules = sortAutolangModules(clientOnlyFiles, entryFile);
  let setupMs = 0;
  let compileMs = 0;
  let reusedCompiler = false;
  let memoryBytes: number | undefined;

  const importErr = validateModuleImports([entrySource, ...modules.map((m) => m.source)]);
  if (importErr) {
    return {
      diagnostics: [
        ...extraDiagnostics,
        {
          id: "import-0",
          severity: "error",
          file: entryFile,
          line: 1,
          column: 1,
          message: importErr,
        },
      ],
      metrics: {
        durationMs: Math.round((performance.now() - startedAll) * 100) / 100,
        setupMs,
        compileMs: 0,
        moduleCount: modules.length,
        reusedCompiler: false,
        droppedCount: 0,
        superseded: false,
        inWorker: typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope,
      },
    };
  }

  try {
    const setupStarted = performance.now();
    const ensured = await ensureCompiler(modules, clientSchedulerSource);
    setupMs = Math.round((performance.now() - setupStarted) * 100) / 100;
    reusedCompiler = ensured.reused;

    collectedMessages = [];
    if (typeof ensured.compiler.clearDiagnostics === "function") {
      ensured.compiler.clearDiagnostics();
    }
    const prepared = prepareAutolangEntrySource(entrySource);
    const compileStarted = performance.now();
    const compiled = await ensured.compiler.compile(entryFile, prepared);
    const structuredDiags =
      typeof ensured.compiler.getDiagnostics === "function"
        ? ensured.compiler.getDiagnostics()
        : [];
    const hasStructuredError = structuredDiags.some(
      (d) => d.severity !== "warning" && d.severity !== "info" && d.severity !== "hint",
    );
    if (
      (!compiled || ensured.compiler.hasCompilerError()) &&
      !hasStructuredError &&
      !collectedMessages.some((item) => item.severity === "error")
    ) {
      collectedMessages.push({ severity: "error", text: "Compilation failed" });
    }
    compileMs = Math.round((performance.now() - compileStarted) * 100) / 100;
    memoryBytes = ensured.compiler.getCurrentManagedMemory();

    const compilerDiagnostics: ProjectDiagnostic[] =
      structuredDiags.length > 0
        ? structuredDiags.map((diag, idx) => adaptStructuredDiagnostic(diag, entryFile, files, idx))
        : collectedMessages.map((item, idx) =>
            parseAutolangCompilerMessage(item.text, entryFile, files, item.severity, idx),
          );

    const diagnostics = [...extraDiagnostics, ...compilerDiagnostics];

    return {
      diagnostics,
      metrics: {
        durationMs: Math.round((performance.now() - startedAll) * 100) / 100,
        setupMs,
        compileMs,
        moduleCount: modules.length,
        reusedCompiler,
        droppedCount,
        superseded: false,
        memoryBytes,
        jsHeapUsedBytes: readJsHeapUsedBytes(),
        inWorker: isRunningInWorker(),
      },
    };
  } catch (cause) {
    disposeAutolangCheckCompiler();
    return {
      diagnostics: [
        {
          id: "atl-compiler-crash",
          severity: "error",
          file: entryFile,
          message: cause instanceof Error ? cause.message : String(cause),
        },
      ],
      metrics: {
        durationMs: Math.round((performance.now() - startedAll) * 100) / 100,
        setupMs,
        compileMs,
        moduleCount: modules.length,
        reusedCompiler: false,
        droppedCount,
        superseded: false,
        jsHeapUsedBytes: readJsHeapUsedBytes(),
        inWorker: isRunningInWorker(),
      },
    };
  }
}

async function drainCheckQueue(): Promise<void> {
  if (isCompiling) return;
  isCompiling = true;
  try {
    while (pendingTask) {
      const task = pendingTask;
      pendingTask = null;
      const dropped = queuedDroppedCount;
      queuedDroppedCount = 0;
      const result = await executeCheck(task.entryFile, task.files, dropped);
      task.resolve(result);
    }
  } finally {
    isCompiling = false;
    if (pendingTask) {
      void drainCheckQueue();
    }
  }
}

/**
 * Compile an Autolang entry file (plus any `.atl` modules in the project) via a
 * cached `ACompiler` instance and return both diagnostics and compile timings.
 * While a check is running, only the latest queued request is retained; older
 * queued requests resolve immediately with `metrics.superseded = true`.
 */
export function checkAutolangSyntaxAndTypesWithMetrics(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<AutolangCheckResult> {
  return new Promise<AutolangCheckResult>((resolve) => {
    if (pendingTask) {
      const stale = pendingTask;
      queuedDroppedCount += 1;
      stale.resolve(makeSupersededResult(queuedDroppedCount));
    }
    pendingTask = {
      entryFile: options.entryFile,
      files: options.files,
      resolve,
    };
    void drainCheckQueue();
  });
}

/**
 * Compile an Autolang entry file (plus any `.atl` modules in the project) via a
 * cached `ACompiler` instance and extract exact line/file diagnostics. Does not
 * execute user code (`compile()` only).
 */
export async function checkAutolangSyntaxAndTypes(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<ProjectDiagnostic[]> {
  const result = await checkAutolangSyntaxAndTypesWithMetrics(options);
  return result.diagnostics;
}

const symbolCache = new Map<string, { source: string; symbols: AScriptSymbols | null }>();

async function ensureCompilerForProject(
  entryFile: string,
  files: Record<string, string>,
): Promise<ACompiler> {
  const clientOnlyFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    if (!k.replace(/\\/g, "/").startsWith("schedule/")) {
      clientOnlyFiles[k] = v;
    }
  }
  const modules = sortAutolangModules(clientOnlyFiles, entryFile);
  const ensured = await ensureCompiler(modules, "");
  return ensured.compiler;
}

/**
 * Extract script symbols (`classes`, `functions`, `globals`) from the official
 * Autolang compiler API. Prefers `analyzeProject()` (0.0.37+) to preserve
 * `range`, `selectionRange`, and `symbolId`, falling back to `getScriptSymbols()`.
 */
export async function getAutolangScriptSymbols(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<AScriptSymbols | null> {
  const entrySource = options.files[options.entryFile];
  if (entrySource === undefined) return null;

  const prepared = prepareAutolangEntrySource(entrySource);
  const normEntry = options.entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
  const cached = symbolCache.get(normEntry);
  if (cached && cached.source === prepared && cachedCompiler) {
    return cached.symbols;
  }

  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    let symbols: AScriptSymbols | null = null;
    if (typeof compiler.analyzeProject === "function" || typeof compiler.analyze === "function") {
      const analyzed = await ensureAnalysisSession(compiler, normEntry, options.files);
      if (analyzed?.symbols) {
        symbols = analyzed.symbols;
      }
    }
    if (!symbols && typeof compiler.getScriptSymbols === "function") {
      symbols = await compiler.getScriptSymbols(normEntry, prepared);
    }
    symbolCache.set(normEntry, { source: prepared, symbols });
    if (symbolCache.size > 24) {
      const oldest = symbolCache.keys().next().value;
      if (oldest !== undefined) symbolCache.delete(oldest);
    }
    return symbols;
  } catch {
    return null;
  }
}

/**
 * Query visible local/global variables in scope at a 1-based `(line, column)`
 * using the official Autolang 0.0.36 `scopeAt()` API.
 */
export async function getAutolangScopeAt(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<AVarMeta[]> {
  const entrySource = options.files[options.entryFile];
  if (entrySource === undefined) return [];
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.scopeAt !== "function") return [];
    const scope = await compiler.scopeAt(entrySource, options.line, options.column);
    return Array.isArray(scope) ? scope : [];
  } catch {
    return [];
  }
}

/**
 * Query inferred type metadata at a 1-based `(line, column)` using the official
 * Autolang analysis session (`getTypeAtPosition`) when available, falling back
 * to `typeOf()`.
 */
export async function getAutolangTypeAt(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ATypeMeta | null> {
  const entrySource = options.files[options.entryFile];
  if (entrySource === undefined) return null;
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.getTypeAtPosition === "function") {
      const analyzed = await ensureAnalysisSession(compiler, options.entryFile, options.files);
      if (analyzed) {
        return await compiler.getTypeAtPosition(options.entryFile, options.line, options.column);
      }
    }
    if (typeof compiler.typeOf !== "function") return null;
    return await compiler.typeOf(entrySource, options.line, options.column);
  } catch {
    return null;
  }
}

function normalizeProjectFilesMap(
  entryFile: string,
  files: Record<string, string>,
): { entry: string; clientFiles: Record<string, string>; key: string } {
  const normEntry = entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
  const clientFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    const norm = k.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!norm.startsWith("schedule/") && norm.toLowerCase().endsWith(".atl")) {
      clientFiles[norm] = v;
    }
  }
  if (files[entryFile] !== undefined && clientFiles[normEntry] === undefined) {
    clientFiles[normEntry] = files[entryFile];
  }
  const sortedKeys = Object.keys(clientFiles).sort();
  let key = `${normEntry}\0`;
  for (const k of sortedKeys) {
    key += `${k}\u0001${clientFiles[k].length}\u0001${clientFiles[k]}\u0002`;
  }
  return { entry: normEntry, clientFiles, key };
}

async function ensureAnalysisSession(
  compiler: ACompiler,
  entryFile: string,
  files: Record<string, string>,
): Promise<AAnalysisResult | null> {
  if (typeof compiler.analyzeProject !== "function" && typeof compiler.analyze !== "function") {
    return null;
  }
  const { entry, clientFiles, key } = normalizeProjectFilesMap(entryFile, files);
  if (cachedAnalysisKey === key && cachedAnalysisResult) {
    return cachedAnalysisResult;
  }
  const entrySource = clientFiles[entry];
  if (entrySource === undefined) return null;
  try {
    let result: AAnalysisResult | null = null;
    if (typeof compiler.analyzeProject === "function" && Object.keys(clientFiles).length > 1) {
      result = await compiler.analyzeProject({ entry, files: clientFiles });
    } else if (typeof compiler.analyze === "function") {
      result = await compiler.analyze(entry, entrySource);
    } else if (typeof compiler.analyzeProject === "function") {
      result = await compiler.analyzeProject({ entry, files: clientFiles });
    }
    if (result) {
      cachedAnalysisKey = key;
      cachedAnalysisResult = result;
    }
    return result;
  } catch {
    return null;
  }
}

export async function getAutolangCapabilities(options?: {
  entryFile?: string;
  files?: Record<string, string>;
}): Promise<LanguageServiceCapabilities> {
  try {
    if (cachedCompiler) {
      return detectLanguageServiceCapabilities(cachedCompiler);
    }
    if (options?.entryFile && options.files) {
      const compiler = await ensureCompilerForProject(options.entryFile, options.files);
      return detectLanguageServiceCapabilities(compiler);
    }
    const { ACompiler: ACompilerClass } = await import("autolang-compiler");
    const proto = ACompilerClass.prototype as Partial<ACompiler>;
    const hasAnalysisSession =
      typeof proto.analyzeProject === "function" && typeof proto.disposeAnalysis === "function";
    return {
      diagnostics: typeof proto.getDiagnostics === "function",
      symbols: typeof proto.getScriptSymbols === "function",
      symbolRanges: hasAnalysisSession,
      typeResolution:
        typeof proto.getTypeAtPosition === "function" || typeof proto.typeOf === "function",
      scopeCompletion:
        typeof proto.getCompletions === "function" || typeof proto.scopeAt === "function",
      definitions: typeof proto.getDefinitionAtPosition === "function",
      references: typeof proto.findReferences === "function",
      rename:
        typeof proto.prepareRename === "function" && typeof proto.getRenameEdits === "function",
      signatureHelp: typeof proto.getSignatureHelp === "function",
      analysisSession: hasAnalysisSession,
    };
  } catch {
    return detectLanguageServiceCapabilities(null);
  }
}

export async function getAutolangDefinitionAt(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ASymbolLocation | null> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.getDefinitionAtPosition !== "function") return null;
    const analyzed = await ensureAnalysisSession(compiler, options.entryFile, options.files);
    if (!analyzed) return null;
    const normEntry = options.entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
    return await compiler.getDefinitionAtPosition(normEntry, options.line, options.column);
  } catch {
    return null;
  }
}

export async function findAutolangReferences(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
  includeDeclaration?: boolean;
}): Promise<AReference[]> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.findReferences !== "function") return [];
    const analyzed = await ensureAnalysisSession(compiler, options.entryFile, options.files);
    if (!analyzed) return [];
    const normEntry = options.entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
    const refs = await compiler.findReferences(normEntry, options.line, options.column, {
      includeDeclaration: options.includeDeclaration ?? true,
    });
    return Array.isArray(refs) ? refs : [];
  } catch {
    return [];
  }
}

export async function prepareAutolangRename(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<APrepareRenameResult> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.prepareRename !== "function") {
      return { canRename: false, reason: "Trình biên dịch hiện tại chưa hỗ trợ rename an toàn." };
    }
    const analyzed = await ensureAnalysisSession(compiler, options.entryFile, options.files);
    if (!analyzed) {
      return { canRename: false, reason: "Không thể phân tích mã nguồn để kiểm tra đổi tên." };
    }
    const normEntry = options.entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
    return await compiler.prepareRename(normEntry, options.line, options.column);
  } catch {
    return { canRename: false, reason: "Lỗi khi kiểm tra khả năng đổi tên." };
  }
}

export async function getAutolangRenameEdits(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
  newName: string;
}): Promise<ARenameResult> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.getRenameEdits !== "function") {
      return { ok: false, edits: [], reason: "Trình biên dịch hiện tại chưa hỗ trợ rename an toàn." };
    }
    const analyzed = await ensureAnalysisSession(compiler, options.entryFile, options.files);
    if (!analyzed) {
      return { ok: false, edits: [], reason: "Không thể phân tích mã nguồn để tạo danh sách chỉnh sửa." };
    }
    const normEntry = options.entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
    return await compiler.getRenameEdits(normEntry, options.line, options.column, options.newName);
  } catch {
    return { ok: false, edits: [], reason: "Lỗi khi tạo danh sách chỉnh sửa đổi tên." };
  }
}

export async function getAutolangCompletionsAt(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ACompletionItem[]> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.getCompletions !== "function") return [];
    const analyzed = await ensureAnalysisSession(compiler, options.entryFile, options.files);
    if (!analyzed) return [];
    const normEntry = options.entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
    const items = await compiler.getCompletions(normEntry, options.line, options.column);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export async function getAutolangSignatureHelpAt(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<ASignatureHelp | null> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    if (typeof compiler.getSignatureHelp !== "function") return null;
    const analyzed = await ensureAnalysisSession(compiler, options.entryFile, options.files);
    if (!analyzed) return null;
    const normEntry = options.entryFile.replace(/\\/g, "/").replace(/^\/+/, "");
    return await compiler.getSignatureHelp(normEntry, options.line, options.column);
  } catch {
    return null;
  }
}

export function clearAutolangSymbolCache(): void {
  symbolCache.clear();
  disposeCachedAnalysis();
}
