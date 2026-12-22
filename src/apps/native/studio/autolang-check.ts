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

function normalizeRelPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
}

function stripAtlExt(relPath: string): string {
  return relPath.replace(/\.atl$/i, "");
}

function resolveProjectModulePath(
  rawFile: string | undefined,
  clientFiles: Record<string, string>,
): string | null {
  if (!rawFile) return null;
  const norm = normalizeRelPath(rawFile);
  if (!norm || norm === "input.al" || norm === "os_sdk" || norm === "app_framework") {
    return null;
  }
  if (clientFiles[norm] !== undefined) return norm;
  if (!norm.toLowerCase().endsWith(".atl") && clientFiles[`${norm}.atl`] !== undefined) {
    return `${norm}.atl`;
  }
  return null;
}

function mapModulePathToProjectFile(
  rawFile: string | undefined,
  entry: string,
  clientFiles: Record<string, string>,
): string {
  if (!rawFile) return entry;
  const norm = normalizeRelPath(rawFile);
  if (!norm || norm === "input.al" || norm === "os_sdk" || norm === "app_framework") {
    return entry;
  }
  return resolveProjectModulePath(norm, clientFiles) ?? norm;
}

function mapRangeToProjectFile(
  range: ASymbolLocation["range"],
  entry: string,
  clientFiles: Record<string, string>,
): ASymbolLocation["range"] {
  if (!range) return undefined;
  return {
    ...range,
    file: mapModulePathToProjectFile(range.file, entry, clientFiles),
  };
}

function mapDiagnosticsToProjectFiles(
  diags: ADiagnostic[],
  entry: string,
  clientFiles: Record<string, string>,
): ADiagnostic[] {
  return diags.map((d) => ({
    ...d,
    file: mapModulePathToProjectFile(d.file, entry, clientFiles),
  }));
}

function mapSymbolsToProjectFiles(
  symbols: AScriptSymbols,
  entry: string,
  clientFiles: Record<string, string>,
): AScriptSymbols {
  const mapVar = (v: AVarMeta): AVarMeta => ({
    ...v,
    ...(v.module !== undefined ? { module: mapModulePathToProjectFile(v.module, entry, clientFiles) } : {}),
    ...(v.range ? { range: mapRangeToProjectFile(v.range, entry, clientFiles) } : {}),
    ...(v.selectionRange ? { selectionRange: mapRangeToProjectFile(v.selectionRange, entry, clientFiles) } : {}),
  });
  const mapFn = (fn: AScriptSymbols["functions"][number]): AScriptSymbols["functions"][number] => ({
    ...fn,
    ...(fn.module !== undefined ? { module: mapModulePathToProjectFile(fn.module, entry, clientFiles) } : {}),
    params: (fn.params ?? []).map(mapVar),
    ...(fn.range ? { range: mapRangeToProjectFile(fn.range, entry, clientFiles) } : {}),
    ...(fn.selectionRange ? { selectionRange: mapRangeToProjectFile(fn.selectionRange, entry, clientFiles) } : {}),
  });
  return {
    classes: (symbols.classes ?? []).map((cls) => ({
      ...cls,
      ...(cls.module !== undefined ? { module: mapModulePathToProjectFile(cls.module, entry, clientFiles) } : {}),
      properties: (cls.properties ?? []).map(mapVar),
      functions: Object.fromEntries(
        Object.entries(cls.functions ?? {}).map(([k, list]) => [k, (list ?? []).map(mapFn)]),
      ),
      ...(cls.range ? { range: mapRangeToProjectFile(cls.range, entry, clientFiles) } : {}),
      ...(cls.selectionRange ? { selectionRange: mapRangeToProjectFile(cls.selectionRange, entry, clientFiles) } : {}),
    })),
    functions: (symbols.functions ?? []).map(mapFn),
    globals: (symbols.globals ?? []).map(mapVar),
  };
}

function mapDefinitionToProjectFile(
  def: ASymbolLocation,
  entry: string,
  clientFiles: Record<string, string>,
): ASymbolLocation {
  return {
    ...def,
    module: mapModulePathToProjectFile(def.module, entry, clientFiles),
    ...(def.range ? { range: mapRangeToProjectFile(def.range, entry, clientFiles) } : {}),
    ...(def.selectionRange ? { selectionRange: mapRangeToProjectFile(def.selectionRange, entry, clientFiles) } : {}),
  };
}

function mapReferenceToProjectFile(
  ref: AReference,
  entry: string,
  clientFiles: Record<string, string>,
): AReference {
  return {
    ...ref,
    range: {
      ...ref.range,
      file: mapModulePathToProjectFile(ref.range.file, entry, clientFiles),
    },
  };
}

interface IdentifierOccurrence {
  line: number;
  col: number;
  endLine: number;
  endCol: number;
}

function isLowSurrogate(ch: number): boolean {
  return ch >= 0xdc00 && ch <= 0xdfff;
}

function isIdentChar(ch: number): boolean {
  return (
    (ch >= 48 && ch <= 57) || // 0-9
    (ch >= 65 && ch <= 90) || // A-Z
    (ch >= 97 && ch <= 122) || // a-z
    ch === 95 // _
  );
}

/**
 * Scan all occurrences of `name` as a standalone identifier outside comments and
 * plain string text. Interpolations (`$name`, `${expr}`) are code, so they count.
 * Returns 1-based line/column ranges with columns in code points, like the compiler.
 */
export function findIdentifierOccurrences(source: string, name: string): IdentifierOccurrence[] {
  if (!name) return [];
  const results: IdentifierOccurrence[] = [];
  const len = source.length;
  const nameLen = name.length;
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (count = 1) => {
    for (let k = 0; k < count && i < len; k += 1) {
      if (source.charCodeAt(i) === 10) {
        line += 1;
        col = 1;
      } else if (!isLowSurrogate(source.charCodeAt(i))) {
        // The compiler counts code points, so an emoji is one column.
        col += 1;
      }
      i += 1;
    }
  };

  const scanIdentifier = () => {
    const startIdx = i;
    const startLine = line;
    const startCol = col;
    while (i < len && isIdentChar(source.charCodeAt(i))) advance(1);
    if (i - startIdx === nameLen && source.startsWith(name, startIdx)) {
      results.push({ line: startLine, col: startCol, endLine: line, endCol: col });
    }
  };

  const scanString = () => {
    const quote = source[i];
    const delimiter = source.startsWith('"""', i) ? '"""' : quote;
    advance(delimiter.length);
    while (i < len) {
      if (source.startsWith(delimiter, i)) {
        advance(delimiter.length);
        return;
      }
      if (source[i] === "\\") {
        advance(2);
      } else if (quote === '"' && source.startsWith("${", i)) {
        advance(2);
        scanCode(true);
      } else if (quote === '"' && source[i] === "$" && isIdentChar(source.charCodeAt(i + 1))) {
        advance(1);
        scanIdentifier();
      } else {
        advance(1);
      }
    }
  };

  /** With `inInterpolation`, stops after the `}` that closes the current `${`. */
  const scanCode = (inInterpolation: boolean) => {
    let depth = 0;
    while (i < len) {
      if (source.startsWith("//", i)) {
        while (i < len && source[i] !== "\n") advance(1);
      } else if (source.startsWith("/*", i)) {
        const close = source.indexOf("*/", i + 2);
        advance((close < 0 ? len : close + 2) - i);
      } else if (source[i] === '"' || source[i] === "'") {
        scanString();
      } else if (isIdentChar(source.charCodeAt(i))) {
        scanIdentifier();
      } else {
        const ch = source[i];
        advance(1);
        if (!inInterpolation) continue;
        if (ch === "{") depth += 1;
        else if (ch === "}") {
          if (depth === 0) return;
          depth -= 1;
        }
      }
    }
  };

  scanCode(false);
  return results;
}

function sameRange(a: ASymbolLocation["range"], b: ASymbolLocation["range"]): boolean {
  if (!a || !b) return false;
  return (
    a.file === b.file &&
    a.line === b.line &&
    a.col === b.col &&
    a.endLine === b.endLine &&
    a.endCol === b.endCol
  );
}

function sameResolvedTarget(a: ASymbolLocation, b: ASymbolLocation): boolean {
  if (a.isBuiltin || b.isBuiltin) return false;
  const aRange = a.selectionRange ?? a.range;
  const bRange = b.selectionRange ?? b.range;
  if (aRange && bRange && sameRange(aRange, bRange)) return true;
  return a.module === b.module && a.kind === b.kind && a.name === b.name && a.signature === b.signature;
}

function isRealSdkBuiltin(def: ASymbolLocation | null, clientFiles: Record<string, string>): boolean {
  if (!def || !def.isBuiltin) return false;
  return resolveProjectModulePath(def.module, clientFiles) === null;
}

async function resolveProjectBuiltinDefinition(
  compiler: ACompiler,
  def: ASymbolLocation,
  clientFiles: Record<string, string>,
): Promise<ASymbolLocation | null> {
  if (!def.isBuiltin) return def;
  const targetFile = resolveProjectModulePath(def.module, clientFiles);
  if (!targetFile) return def;

  const analyzed = await ensureAnalysisSession(compiler, targetFile, clientFiles);
  if (!analyzed) return null;

  const normKind = def.kind.toLowerCase();
  const candidates: Array<{ range?: ASymbolLocation["range"]; selectionRange?: ASymbolLocation["selectionRange"] }> = [];
  if (normKind === "function") {
    for (const fn of analyzed.symbols.functions ?? []) {
      if (!fn.library && fn.ownerClassId === null && fn.name === def.name) {
        candidates.push({ range: fn.range, selectionRange: fn.selectionRange });
      }
    }
  } else if (normKind === "class" || normKind === "enum") {
    for (const cls of analyzed.symbols.classes ?? []) {
      if (!cls.library && cls.name === def.name) {
        candidates.push({ range: cls.range, selectionRange: cls.selectionRange });
      }
    }
  } else if (normKind === "method") {
    for (const cls of analyzed.symbols.classes ?? []) {
      if (cls.library) continue;
      for (const overloads of Object.values(cls.functions ?? {})) {
        for (const fn of overloads ?? []) {
          if (fn.name === def.name) {
            candidates.push({ range: fn.range, selectionRange: fn.selectionRange });
          }
        }
      }
    }
  } else if (normKind === "property" || normKind === "field") {
    for (const cls of analyzed.symbols.classes ?? []) {
      if (cls.library) continue;
      for (const prop of cls.properties ?? []) {
        if (prop.name === def.name) {
          candidates.push({ range: prop.range, selectionRange: prop.selectionRange });
        }
      }
    }
  } else if (normKind === "variable" || normKind === "global" || normKind === "const") {
    for (const g of analyzed.symbols.globals ?? []) {
      if (g.name === def.name) {
        candidates.push({ range: g.range, selectionRange: g.selectionRange });
      }
    }
  } else {
    return null;
  }

  const matched: ASymbolLocation[] = [];
  for (const cand of candidates) {
    const pos = cand.selectionRange ?? cand.range;
    if (!pos || pos.line <= 0) continue;
    const candDef = await compiler.getDefinitionAtPosition(targetFile, pos.line, pos.col);
    if (!candDef || candDef.isBuiltin) continue;
    if (candDef.kind !== def.kind || candDef.name !== def.name) continue;
    if (def.signature && candDef.signature && candDef.signature !== def.signature) continue;
    matched.push(mapDefinitionToProjectFile(candDef, targetFile, clientFiles));
  }

  if (matched.length !== 1) return null;
  return {
    ...matched[0],
    isBuiltin: false,
    module: targetFile,
  };
}

async function resolveDefinitionInFile(
  compiler: ACompiler,
  entryFile: string,
  line: number,
  column: number,
  clientFiles: Record<string, string>,
): Promise<ASymbolLocation | null> {
  const analyzed = await ensureAnalysisSession(compiler, entryFile, clientFiles);
  if (!analyzed) return null;
  const rawDef = await compiler.getDefinitionAtPosition(entryFile, line, column);
  if (!rawDef) return null;
  if (!rawDef.isBuiltin) {
    return mapDefinitionToProjectFile(rawDef, entryFile, clientFiles);
  }
  if (resolveProjectModulePath(rawDef.module, clientFiles) === null) {
    return mapDefinitionToProjectFile(rawDef, entryFile, clientFiles);
  }
  return await resolveProjectBuiltinDefinition(compiler, rawDef, clientFiles);
}

interface CrossFileCollectResult {
  target: ASymbolLocation;
  references: AReference[];
  unresolved: Array<{ file: string; line: number; col: number }>;
}

async function collectCrossFileReferences(
  compiler: ACompiler,
  target: ASymbolLocation,
  clientFiles: Record<string, string>,
  includeDeclaration: boolean,
): Promise<CrossFileCollectResult> {
  const references: AReference[] = [];
  const unresolved: Array<{ file: string; line: number; col: number }> = [];
  const declRange = target.selectionRange ?? target.range;
  const filePaths = Object.keys(clientFiles).sort();

  for (const filePath of filePaths) {
    const source = clientFiles[filePath];
    const occurrences = findIdentifierOccurrences(source, target.name);
    if (occurrences.length === 0) continue;

    for (const occ of occurrences) {
      const resolved = await resolveDefinitionInFile(compiler, filePath, occ.line, occ.col, clientFiles);
      if (!resolved) {
        unresolved.push({ file: filePath, line: occ.line, col: occ.col });
        continue;
      }
      if (!sameResolvedTarget(resolved, target)) continue;
      const range = {
        file: filePath,
        line: occ.line,
        col: occ.col,
        endLine: occ.endLine,
        endCol: occ.endCol,
      };
      const isDecl = Boolean(declRange && sameRange(range, declRange));
      if (isDecl && !includeDeclaration) continue;
      references.push({
        symbolId: target.symbolId,
        range,
        kind: isDecl ? "declaration" : "reference",
      });
    }
  }

  return { target, references, unresolved };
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

const symbolCache = new Map<string, { key: string; symbols: AScriptSymbols | null }>();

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
 * Compiler with every client file registered, the open one included, so files
 * importing it can be analyzed too. Rebuilt when any file changes: use it for
 * references and rename, not for per-keystroke queries.
 */
function ensureCompilerForWholeProject(files: Record<string, string>): Promise<ACompiler> {
  return ensureCompilerForProject("", files);
}

/**
 * Extract script symbols (`classes`, `functions`, `globals`) from the official
 * Autolang compiler API. Prefers `analyze()` (0.0.37+) to preserve
 * `range`, `selectionRange`, and `symbolId`, falling back to `getScriptSymbols()`.
 */
export async function getAutolangScriptSymbols(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<AScriptSymbols | null> {
  const entrySource = options.files[options.entryFile];
  if (entrySource === undefined) return null;

  const prepared = prepareAutolangEntrySource(entrySource);
  const { entry: normEntry, key: projectKey } = normalizeProjectFilesMap(options.entryFile, options.files);
  const cached = symbolCache.get(normEntry);
  if (cached && cached.key === projectKey && cachedCompiler) {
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
    symbolCache.set(normEntry, { key: projectKey, symbols });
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
): {
  entry: string;
  clientFiles: Record<string, string>;
  analysisFiles: Record<string, string>;
  key: string;
} {
  const normEntry = normalizeRelPath(entryFile);
  const clientFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    const norm = normalizeRelPath(k);
    if (!norm.startsWith("schedule/") && norm.toLowerCase().endsWith(".atl")) {
      clientFiles[norm] = v;
    }
  }
  if (files[entryFile] !== undefined && clientFiles[normEntry] === undefined) {
    clientFiles[normEntry] = files[entryFile];
  }
  const entryNoExt = stripAtlExt(normEntry);
  const escapedEntry = entryNoExt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const importsEntryRe = new RegExp(`@import\\s*\\(\\s*["']${escapedEntry}(?:\\.atl)?["']\\s*\\)`);
  const analysisFiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(clientFiles)) {
    if (k === normEntry) {
      analysisFiles[k] = v;
    } else if (!importsEntryRe.test(v)) {
      analysisFiles[stripAtlExt(k)] = v;
    }
  }
  const sortedKeys = Object.keys(clientFiles).sort();
  let key = `${normEntry}\0`;
  for (const k of sortedKeys) {
    key += `${k}\u0001${clientFiles[k].length}\u0001${clientFiles[k]}\u0002`;
  }
  return { entry: normEntry, clientFiles, analysisFiles, key };
}

async function ensureAnalysisSession(
  compiler: ACompiler,
  entryFile: string,
  files: Record<string, string>,
): Promise<AAnalysisResult | null> {
  if (typeof compiler.analyzeProject !== "function" && typeof compiler.analyze !== "function") {
    return null;
  }
  const { entry, clientFiles, analysisFiles, key } = normalizeProjectFilesMap(entryFile, files);
  if (cachedAnalysisKey === key && cachedAnalysisResult) {
    return cachedAnalysisResult;
  }
  const entrySource = clientFiles[entry];
  if (entrySource === undefined) return null;
  try {
    let result: AAnalysisResult | null = null;
    // `analyzeProject()` ignores registered libraries, so any file using the SDK
    // (`extends Application`) fails there. `analyze()` sees the SDK and the
    // project modules that `ensureCompiler()` registered.
    if (typeof compiler.analyze === "function") {
      result = await compiler.analyze(entry, entrySource);
    } else if (typeof compiler.analyzeProject === "function") {
      result = await compiler.analyzeProject({ entry, files: analysisFiles });
    }
    if (result) {
      const mapped: AAnalysisResult = {
        ...result,
        file: mapModulePathToProjectFile(result.file, entry, clientFiles),
        diagnostics: mapDiagnosticsToProjectFiles(result.diagnostics ?? [], entry, clientFiles),
        symbols: mapSymbolsToProjectFiles(result.symbols, entry, clientFiles),
      };
      cachedAnalysisKey = key;
      cachedAnalysisResult = mapped;
      return mapped;
    }
    return null;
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
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    return await resolveDefinitionInFile(compiler, entry, options.line, options.column, clientFiles);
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
    const compiler = await ensureCompilerForWholeProject(options.files);
    if (typeof compiler.findReferences !== "function") return [];
    const includeDeclaration = options.includeDeclaration ?? true;
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const hasMultipleFiles = Object.keys(clientFiles).length > 1;

    if (hasMultipleFiles && typeof compiler.getDefinitionAtPosition === "function") {
      const target = await resolveDefinitionInFile(compiler, entry, options.line, options.column, clientFiles);
      if (target && !target.isBuiltin) {
        const collected = await collectCrossFileReferences(compiler, target, clientFiles, includeDeclaration);
        if (collected.references.length > 0) {
          return collected.references;
        }
      }
    }

    const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
    if (!analyzed) return [];
    const refs = await compiler.findReferences(entry, options.line, options.column, {
      includeDeclaration,
    });
    return Array.isArray(refs) ? refs.map((ref) => mapReferenceToProjectFile(ref, entry, clientFiles)) : [];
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
    const compiler = await ensureCompilerForWholeProject(options.files);
    if (typeof compiler.prepareRename !== "function") {
      return { canRename: false, reason: "Trình biên dịch hiện tại chưa hỗ trợ rename an toàn." };
    }
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const hasMultipleFiles = Object.keys(clientFiles).length > 1;

    if (hasMultipleFiles && typeof compiler.getDefinitionAtPosition === "function") {
      const target = await resolveDefinitionInFile(compiler, entry, options.line, options.column, clientFiles);
      if (isRealSdkBuiltin(target, clientFiles)) {
        return {
          canRename: false,
          reason: `Không thể đổi tên biểu tượng tích hợp sẵn '${target!.name}'.`,
        };
      }
      if (target && !target.isBuiltin) {
        const declRange = target.selectionRange ?? target.range;
        const declFile = declRange?.file || target.module;
        if (declFile && clientFiles[declFile] !== undefined && declRange && declRange.line > 0) {
          const declAnalyzed = await ensureAnalysisSession(compiler, declFile, clientFiles);
          if (!declAnalyzed) {
            return { canRename: false, reason: `Không thể phân tích tệp khai báo ${declFile}.` };
          }
          const declPrep = await compiler.prepareRename(declFile, declRange.line, declRange.col);
          if (!declPrep.canRename) {
            return {
              canRename: false,
              reason: declPrep.reason || `Không thể đổi tên '${target.name}'.`,
            };
          }
          const collected = await collectCrossFileReferences(compiler, target, clientFiles, true);
          if (collected.unresolved.length > 0) {
            const first = collected.unresolved[0];
            return {
              canRename: false,
              reason: `Không thể đổi tên '${target.name}' vì còn vị trí cùng tên chưa xác định được ngữ nghĩa tại ${first.file}:${first.line}:${first.col}.`,
            };
          }
          const localRange =
            target.module === entry
              ? mapRangeToProjectFile(declPrep.range, declFile, clientFiles)
              : declRange;
          return {
            canRename: true,
            placeholder: declPrep.placeholder || target.name,
            range: localRange,
          };
        }
      }
    }

    const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
    if (!analyzed) {
      return { canRename: false, reason: "Không thể phân tích mã nguồn để kiểm tra đổi tên." };
    }
    const prep = await compiler.prepareRename(entry, options.line, options.column);
    if (prep.range) {
      return { ...prep, range: mapRangeToProjectFile(prep.range, entry, clientFiles) };
    }
    return prep;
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
    const compiler = await ensureCompilerForWholeProject(options.files);
    if (typeof compiler.getRenameEdits !== "function") {
      return { ok: false, edits: [], reason: "Trình biên dịch hiện tại chưa hỗ trợ rename an toàn." };
    }
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const hasMultipleFiles = Object.keys(clientFiles).length > 1;

    if (hasMultipleFiles && typeof compiler.getDefinitionAtPosition === "function") {
      const target = await resolveDefinitionInFile(compiler, entry, options.line, options.column, clientFiles);
      if (isRealSdkBuiltin(target, clientFiles)) {
        return {
          ok: false,
          edits: [],
          reason: `Không thể đổi tên biểu tượng tích hợp sẵn '${target!.name}'.`,
        };
      }
      if (target && !target.isBuiltin) {
        const declRange = target.selectionRange ?? target.range;
        const declFile = declRange?.file || target.module;
        if (declFile && clientFiles[declFile] !== undefined && declRange && declRange.line > 0) {
          const declAnalyzed = await ensureAnalysisSession(compiler, declFile, clientFiles);
          if (!declAnalyzed) {
            return { ok: false, edits: [], reason: `Không thể phân tích tệp khai báo ${declFile}.` };
          }
          const declPrep = await compiler.prepareRename(declFile, declRange.line, declRange.col);
          if (!declPrep.canRename) {
            return {
              ok: false,
              edits: [],
              reason: declPrep.reason || `Không thể đổi tên '${target.name}'.`,
            };
          }
          const collected = await collectCrossFileReferences(compiler, target, clientFiles, true);
          if (collected.unresolved.length > 0) {
            const first = collected.unresolved[0];
            return {
              ok: false,
              edits: [],
              reason: `Không thể đổi tên '${target.name}' vì còn vị trí cùng tên chưa xác định được ngữ nghĩa tại ${first.file}:${first.line}:${first.col}.`,
            };
          }
          if (collected.references.length === 0) {
            return {
              ok: false,
              edits: [],
              reason: `Không tìm thấy vị trí an toàn nào để đổi tên '${target.name}'.`,
            };
          }
          return {
            ok: true,
            edits: collected.references.map((ref) => ({
              range: ref.range,
              newText: options.newName,
            })),
          };
        }
      }
    }

    const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
    if (!analyzed) {
      return { ok: false, edits: [], reason: "Không thể phân tích mã nguồn để tạo danh sách chỉnh sửa." };
    }
    const res = await compiler.getRenameEdits(entry, options.line, options.column, options.newName);
    return {
      ...res,
      edits: (res.edits ?? []).map((edit) => ({
        ...edit,
        range: {
          ...edit.range,
          file: mapModulePathToProjectFile(edit.range.file, entry, clientFiles),
        },
      })),
    };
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
