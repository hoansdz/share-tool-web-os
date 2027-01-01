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
  APartialCheckResult,
} from "autolang-compiler";
import {
  explainAutolangMessage,
  prepareAutolangEntrySource,
  sortAutolangModules,
} from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { ALL_AUTOLANG_MODULES } from "@/runtime/worker/engine/autolang/framework/registry";
import { registerAutolangModules, validateModuleImports } from "@/runtime/worker/engine/autolang/framework/resolver";
import {
  asCompatCompiler,
  disposeCompilerAnalysis,
  formatStructuredDiagnosticMessage,
  normalizeLintDiagnostics,
  readStructuredDiagnostics,
  resolveAutolangWasmConfig,
  type CompatApiSchemaOptions,
  type CompatCapabilityManifest,
  type CompatCodeAction,
  type CompatDependencyReport,
  type CompatFormatOptions,
  type CompatLintDiagnostic,
  type CompatSideEffectReport,
  type CompatStructuredDiagnostic,
} from "@/runtime/worker/engine/autolang/compiler-compat";
import {
  buildProjectSchedules,
  discoverScheduleProject,
  generateClientSdk,
} from "@/runtime/autolang/scheduler";
import { buildAnalysisShadow, matchingClose } from "./autolang-analysis-shadow";
import { locateUnclosedBrackets } from "./autolang-brackets";
import { maskAutolangSource } from "./autolang-source-mask";
import { findUnknownIcons } from "./autolang-icons";
import { findStartupNetworkCalls } from "./autolang-startup";
import { findUndeclaredAssignments } from "./autolang-undeclared";
import { autolangRangeToUtf16Range, utf16OffsetToAutolangPosition } from "./source-range";
import type { ProjectDiagnostic } from "./templates";

const SDK_SOURCES = ALL_AUTOLANG_MODULES.map((module) => module.source);

const DIAG_LOC_RE = /^([^\n:]+?):(\d+)(?::(\d+))?:\s*([\s\S]+)$/;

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
  structuredDiagnostics: boolean;
  symbols: boolean;
  symbolRanges: boolean;
  typeResolution: boolean;
  scopeCompletion: boolean;
  definitions: boolean;
  references: boolean;
  rename: boolean;
  signatureHelp: boolean;
  analysisSession: boolean;
  formatter: boolean;
  linter: boolean;
  codeActions: boolean;
  dryRun: boolean;
  dependencyAnalysis: boolean;
  capabilityAnalysis: boolean;
  sideEffectAnalysis: boolean;
  apiSchemaExport: boolean;
  executionReport: boolean;
  executionTrace: boolean;
  nativeCallLimits: boolean;
  compiledProgram: boolean;
}

export function detectLanguageServiceCapabilities(compiler: ACompiler | null): LanguageServiceCapabilities {
  if (!compiler) {
    return {
      diagnostics: false,
      structuredDiagnostics: false,
      symbols: false,
      symbolRanges: false,
      typeResolution: false,
      scopeCompletion: false,
      definitions: false,
      references: false,
      rename: false,
      signatureHelp: false,
      analysisSession: false,
      formatter: false,
      linter: false,
      codeActions: false,
      dryRun: false,
      dependencyAnalysis: false,
      capabilityAnalysis: false,
      sideEffectAnalysis: false,
      apiSchemaExport: false,
      executionReport: false,
      executionTrace: false,
      nativeCallLimits: false,
      compiledProgram: false,
    };
  }
  const compat = asCompatCompiler(compiler);
  const hasAnalysisSession =
    typeof compiler.analyzeProject === "function" && typeof compiler.disposeAnalysis === "function";
  return {
    diagnostics: typeof compiler.getDiagnostics === "function",
    structuredDiagnostics: typeof compat.getStructuredDiagnostics === "function",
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
    formatter: typeof compat.format === "function",
    linter: typeof compat.lint === "function" || typeof compat.lintAnalysis === "function",
    codeActions:
      typeof compat.getCodeActions === "function" || typeof compat.getCodeActionsAnalysis === "function",
    dryRun: typeof compat.dryRun === "function",
    dependencyAnalysis:
      typeof compat.getDependencies === "function" || typeof compat.analyzeDependencies === "function",
    capabilityAnalysis: typeof compat.getRequiredCapabilities === "function",
    sideEffectAnalysis: typeof compat.getSideEffects === "function",
    apiSchemaExport: typeof compat.exportApiSchema === "function",
    executionReport: typeof compat.getExecutionReport === "function",
    executionTrace: typeof compat.getExecutionTrace === "function",
    nativeCallLimits: typeof compat.setMaxNativeCalls === "function",
    compiledProgram: typeof compat.compileProgram === "function",
  };
}

let cachedAnalysisKey = "";
let cachedAnalysisId = 0;
let cachedAnalysisResult: AAnalysisResult | null = null;

function disposeCachedAnalysis(): void {
  if (cachedCompiler) {
    disposeCompilerAnalysis(cachedCompiler, cachedAnalysisId);
  }
  cachedAnalysisKey = "";
  cachedAnalysisId = 0;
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
  if (a.isBuiltin !== b.isBuiltin) return false;
  if (a.isBuiltin) {
    return a.module === b.module && a.kind === b.kind && a.name === b.name && a.signature === b.signature;
  }
  const aRange = a.selectionRange ?? a.range;
  const bRange = b.selectionRange ?? b.range;
  if (aRange && bRange && sameRange(aRange, bRange)) return true;
  return a.module === b.module && a.kind === b.kind && a.name === b.name && a.signature === b.signature;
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

/** Masked code of the sources seen last. */
const maskedCodeCache = new Map<string, string>();

function maskedCode(source: string): string {
  const cached = maskedCodeCache.get(source);
  if (cached !== undefined) return cached;
  if (maskedCodeCache.size >= 64) maskedCodeCache.clear();
  const { code } = maskAutolangSource(source);
  maskedCodeCache.set(source, code);
  return code;
}

/** Longer than any SDK file that declares a class an app can extend. */
const LINES_ABOVE_SHADOW = 2000;

function positionToOffset(source: string, line: number, column: number): number {
  return autolangRangeToUtf16Range(source, { startLine: line, startColumn: column }).start;
}

function offsetsToRange(
  source: string,
  file: string,
  start: number,
  end: number,
): NonNullable<ASymbolLocation["range"]> {
  const from = utf16OffsetToAutolangPosition(source, start);
  const to = utf16OffsetToAutolangPosition(source, end);
  return { file, line: from.line, col: from.column, endLine: to.line, endCol: to.column };
}

/**
 * The compiler returns nothing for a class name, or line 1 for `Name(...)`.
 * A name that one class of the project declares is that class wherever it stands alone.
 */
function resolveProjectClassName(
  source: string,
  offset: number,
  clientFiles: Record<string, string>,
): ASymbolLocation | null {
  const code = maskedCode(source);
  let start = offset;
  let end = offset;
  while (start > 0 && isIdentChar(code.charCodeAt(start - 1))) start -= 1;
  while (end < code.length && isIdentChar(code.charCodeAt(end))) end += 1;
  const name = code.slice(start, end);
  if (!/^[A-Za-z_]/.test(name) || /\.\s*$/.test(code.slice(0, start))) return null;

  const found: ASymbolLocation[] = [];
  for (const [file, text] of Object.entries(clientFiles)) {
    for (const match of maskedCode(text).matchAll(new RegExp(`\\b(class|enum)(\\s+)${name}\\b`, "g"))) {
      const nameStart = match.index + match[1].length + match[2].length;
      const range = offsetsToRange(text, file, nameStart, nameStart + name.length);
      found.push({
        symbolId: `${file}#${name}`,
        name,
        kind: match[1],
        module: file,
        isBuiltin: false,
        range,
        selectionRange: range,
      } as ASymbolLocation);
    }
  }
  return found.length === 1 ? found[0] : null;
}

async function resolveDefinitionInFile(
  compiler: ACompiler,
  entryFile: string,
  line: number,
  column: number,
  clientFiles: Record<string, string>,
): Promise<ASymbolLocation | null> {
  const source = clientFiles[entryFile];
  if (source === undefined) return null;
  const offset = positionToOffset(source, line, column);
  const classDef = resolveProjectClassName(source, offset, clientFiles);
  if (classDef) return classDef;

  const linesAbove = Math.max(LINES_ABOVE_SHADOW, ...Object.values(clientFiles).map((text) => text.split("\n").length));
  const shadow = buildAnalysisShadow(source, linesAbove);
  const analyzed = await ensureAnalysisSession(compiler, entryFile, { ...clientFiles, [entryFile]: shadow.source });
  if (!analyzed) return null;
  const at = utf16OffsetToAutolangPosition(shadow.source, shadow.toShadow(offset));
  const rawDef = await compiler.getDefinitionAtPosition(entryFile, at.line, at.column);
  if (!rawDef) return null;
  const module = resolveProjectModulePath(rawDef.module, clientFiles);
  if (!rawDef.isBuiltin && module === entryFile) {
    const shadowRange = rawDef.selectionRange ?? rawDef.range;
    if (!shadowRange) return null;
    const start = shadow.toOriginal(positionToOffset(shadow.source, shadowRange.line, shadowRange.col));
    const end = start === null ? 0 : start + rawDef.name.length;
    if (start !== null && maskedCode(source).slice(start, end) === rawDef.name) {
      const range = offsetsToRange(source, entryFile, start, end);
      return { ...rawDef, module: entryFile, range, selectionRange: range };
    }
    // An inherited or overridden member: its position belongs to the file of the parent class.
    return findOnlyDeclaration(rawDef, clientFiles);
  }
  if (!rawDef.isBuiltin || module === null) {
    return mapDefinitionToProjectFile(rawDef, entryFile, clientFiles);
  }
  return await resolveProjectBuiltinDefinition(compiler, rawDef, clientFiles);
}

/** The declaration of a member whose reported position is not usable, when only one has its name. */
function findOnlyDeclaration(def: ASymbolLocation, clientFiles: Record<string, string>): ASymbolLocation | null {
  const found: ASymbolLocation[] = [];
  for (const [file, text] of Object.entries(clientFiles)) {
    for (const match of maskedCode(text).matchAll(new RegExp(`\\b(?:fun|var|val)\\s+${def.name}\\b`, "g"))) {
      const end = match.index + match[0].length;
      const range = offsetsToRange(text, file, end - def.name.length, end);
      found.push({ ...def, isBuiltin: false, module: file, range, selectionRange: range });
    }
  }
  return found.length === 1 ? found[0] : null;
}

/** Index of the bracket that directly encloses `offset`, or -1. */
function enclosingOpener(code: string, offset: number): number {
  let depth = 0;
  for (let i = offset - 1; i >= 0; i -= 1) {
    if (")]}".includes(code[i])) depth += 1;
    else if ("([{".includes(code[i])) {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return -1;
}

/** The block in which a local variable or parameter declared at `offset` is visible. */
function localScope(code: string, offset: number): { start: number; end: number } {
  let opener = enclosingOpener(code, offset);
  while (opener >= 0 && code[opener] !== "{") {
    const close = matchingClose(code, opener);
    const body = close < 0 ? null : /^[^\n{}=;]*\{/.exec(code.slice(close + 1));
    if (code[opener] === "(" && body) {
      const end = matchingClose(code, close + body[0].length);
      return { start: opener, end: end < 0 ? code.length : end };
    }
    opener = enclosingOpener(code, opener);
  }
  const end = opener < 0 ? -1 : matchingClose(code, opener);
  return { start: Math.max(0, opener), end: end < 0 ? code.length : end };
}

/** Kinds visible only inside one block. */
function isLocalKind(kind: string): boolean {
  return kind === "local" || kind === "parameter";
}

/** True for `.name` that cannot mean `target`: a member of an SDK class, or `target` is no member. */
function isUnrelatedMember(
  source: string,
  offset: number,
  target: ASymbolLocation,
  clientFiles: Record<string, string>,
): boolean {
  const before = /(\w*)\s*\.\s*$/.exec(maskedCode(source).slice(Math.max(0, offset - 200), offset));
  if (!before) return false;
  if (isLocalKind(target.kind) || target.kind === "class" || target.kind === "function") return true;
  const receiver = before[1];
  if (!/^[A-Z]/.test(receiver)) return false;
  const isSdkClass = ALL_AUTOLANG_MODULES.some((item) =>
    new RegExp(`\\b(?:class|enum)\\s+${receiver}\\b`).test(item.source),
  );
  return (
    isSdkClass &&
    !Object.values(clientFiles).some((text) =>
      new RegExp(`\\b(?:class|enum|var|val)\\s+${receiver}\\b`).test(maskedCode(text)),
    )
  );
}

/**
 * True for `label` in `Text(label = ...)` when it cannot mean `target`: it names a
 * parameter of the function being called, not a variable of the project.
 */
function isUnrelatedArgumentLabel(
  source: string,
  offset: number,
  target: ASymbolLocation,
  clientFiles: Record<string, string>,
): boolean {
  const code = maskedCode(source);
  if (!/^\w+\s*=(?!=)/.test(code.slice(offset, offset + target.name.length + 200))) return false;
  if (!/[(,]\s*$/.test(code.slice(0, offset))) return false;
  const opener = enclosingOpener(code, offset);
  if (opener < 0 || code[opener] !== "(") return false;
  const callee = /([A-Za-z_]\w*)\s*$/.exec(code.slice(0, opener))?.[1];
  if (!callee) return false;
  const declares = (keyword: string) => {
    const pattern = new RegExp(`\\b${keyword}\\s+${callee}\\b`);
    return Object.values(clientFiles).some((text) => pattern.test(maskedCode(text)));
  };
  // In `fun name(label: T = value)` the name is a declaration, not a label.
  if (/\bfun\s+\w+\s*$/.test(code.slice(0, opener)) || callee === "constructor") return false;
  if (declares("class")) return false;
  if (!declares("fun")) return true;
  const declRange = target.selectionRange ?? target.range;
  const declSource = declRange && clientFiles[declRange.file || target.module];
  if (!declRange || !declSource) return false;
  const declCode = maskedCode(declSource);
  return declCode[enclosingOpener(declCode, positionToOffset(declSource, declRange.line, declRange.col))] !== "(";
}

function localScopeOf(
  target: ASymbolLocation,
  clientFiles: Record<string, string>,
): { file: string; start: number; end: number } | null {
  const range = target.selectionRange ?? target.range;
  if (!isLocalKind(target.kind) || !range) return null;
  const file = range.file || target.module;
  const source = clientFiles[file];
  if (source === undefined) return null;
  return { file, ...localScope(maskedCode(source), positionToOffset(source, range.line, range.col)) };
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
  const scope = localScopeOf(target, clientFiles);

  for (const filePath of filePaths) {
    const source = clientFiles[filePath];
    const occurrences = findIdentifierOccurrences(source, target.name);
    if (occurrences.length === 0) continue;

    for (const occ of occurrences) {
      const offset = positionToOffset(source, occ.line, occ.col);
      if (scope && (filePath !== scope.file || offset < scope.start || offset > scope.end)) continue;
      if (isUnrelatedMember(source, offset, target, clientFiles)) continue;
      if (isUnrelatedArgumentLabel(source, offset, target, clientFiles)) continue;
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
    ...resolveAutolangWasmConfig(),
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
  registerAutolangModules(compiler, "checkOnly");

  if (clientSchedulerSource) {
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

export function adaptLintDiagnostic(
  diag: CompatLintDiagnostic,
  entryFile: string,
  relFiles: Record<string, string>,
  index: number,
): ProjectDiagnostic {
  const severity: ProjectDiagnostic["severity"] =
    diag.severity === "error"
      ? "error"
      : diag.severity === "warning"
        ? "warn"
        : "info";
  const resolvedFile = resolveDiagnosticFile(diag.file ?? "", entryFile, relFiles);
  const targetSource = relFiles[resolvedFile];

  const rawStartLine = diag.range?.line ?? 0;
  const rawStartCol = diag.range?.col ?? 0;
  const rawEndLine = diag.range?.endLine ?? 0;
  const rawEndCol = diag.range?.endCol ?? 0;
  const hasStart = Number.isFinite(rawStartLine) && rawStartLine > 0;
  const hasEnd = Number.isFinite(rawEndLine) && rawEndLine > 0 && Number.isFinite(rawEndCol) && rawEndCol > 0;

  let line: number | undefined = hasStart ? rawStartLine : undefined;
  let column: number | undefined = hasStart && rawStartCol > 0 ? rawStartCol : undefined;
  let endLine: number | undefined = hasEnd ? rawEndLine : undefined;
  let endColumn: number | undefined = hasEnd ? rawEndCol : undefined;

  if (targetSource !== undefined && hasStart) {
    const converted = autolangRangeToUtf16Range(targetSource, {
      startLine: rawStartLine,
      startColumn: rawStartCol > 0 ? rawStartCol : 1,
      ...(hasEnd ? { endLine: rawEndLine, endColumn: rawEndCol } : {}),
    });
    line = converted.line;
    column = converted.column;
    if (hasEnd) {
      endLine = converted.endLine;
      endColumn = converted.endColumn;
    }
  }

  return {
    id: `atl-lint-${diag.code || "rule"}-${resolvedFile}-${line ?? 0}-${column ?? 0}-${index}`,
    source: "autolang-linter",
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

export function adaptStructuredV40Diagnostic(
  diag: CompatStructuredDiagnostic,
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

  const rawStartLine = diag.range?.start.line ?? 0;
  const rawStartCol = diag.range?.start.column ?? 0;
  const rawEndLine = diag.range?.end.line ?? 0;
  const rawEndCol = diag.range?.end.column ?? 0;
  const hasStart = Number.isFinite(rawStartLine) && rawStartLine > 0;
  const hasEnd = Number.isFinite(rawEndLine) && rawEndLine > 0 && Number.isFinite(rawEndCol) && rawEndCol > 0;

  let line: number | undefined = hasStart ? rawStartLine : undefined;
  let column: number | undefined = hasStart && rawStartCol > 0 ? rawStartCol : undefined;
  let endLine: number | undefined = hasEnd ? rawEndLine : undefined;
  let endColumn: number | undefined = hasEnd ? rawEndCol : undefined;

  if (targetSource !== undefined && hasStart) {
    const converted = autolangRangeToUtf16Range(targetSource, {
      startLine: rawStartLine,
      startColumn: rawStartCol > 0 ? rawStartCol : 1,
      ...(hasEnd ? { endLine: rawEndLine, endColumn: rawEndCol } : {}),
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
    message: formatStructuredDiagnosticMessage(diag, explainAutolangMessage),
  };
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
    message: explainAutolangMessage((diag.message || "").trim()),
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
    const v40Diags = readStructuredDiagnostics(ensured.compiler);
    const structuredDiags =
      !v40Diags && typeof ensured.compiler.getDiagnostics === "function"
        ? ensured.compiler.getDiagnostics()
        : [];
    const hasStructuredError =
      (v40Diags ?? []).some(
        (d) => d.severity !== "warning" && d.severity !== "info" && d.severity !== "hint",
      ) ||
      structuredDiags.some(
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
      v40Diags && v40Diags.length > 0
        ? v40Diags.map((diag, idx) => adaptStructuredV40Diagnostic(diag, entryFile, files, idx))
        : structuredDiags.length > 0
          ? structuredDiags.map((diag, idx) => adaptStructuredDiagnostic(diag, entryFile, files, idx))
          : collectedMessages.map((item, idx) =>
              parseAutolangCompilerMessage(item.text, entryFile, files, item.severity, idx),
            );

    const diagnostics = [
      ...locateUnclosedBrackets([...extraDiagnostics, ...compilerDiagnostics], files),
      ...findUndeclaredAssignments(files, SDK_SOURCES),
      ...findUnknownIcons(files, SDK_SOURCES),
      ...findStartupNetworkCalls(files),
    ];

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

/**
 * Check client code that is still being written: blocks left open count as closed at the
 * end, and problems that later code may still fix are marked `provisional`.
 */
export async function checkAutolangPartial(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<APartialCheckResult> {
  const source = options.files[options.entryFile];
  if (source === undefined) throw new Error(`Missing ${options.entryFile}`);
  if (normalizeRelPath(options.entryFile).startsWith("schedule/")) {
    throw new Error("Chưa hỗ trợ kiểm tra mã viết dở trong schedule/.");
  }
  const compiler = await ensureCompilerForProject(options.entryFile, options.files);
  return compiler.checkPartialScript(options.entryFile, source);
}

const symbolCache = new Map<string, { key: string; symbols: AScriptSymbols | null }>();

/** The generated `Schedules` SDK that client code of a project with `schedule/` compiles against. */
function clientSchedulerSourceOf(files: Record<string, string>): string {
  if (!Object.keys(files).some((path) => /^(schedule|shared)\//.test(normalizeRelPath(path)))) return "";
  const discovery = discoverScheduleProject(files);
  if (discovery.schedules.length === 0 || discovery.errors.length > 0) return "";
  return generateClientSdk(discovery.schedules).source;
}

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
  const ensured = await ensureCompiler(modules, clientSchedulerSourceOf(files));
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
      const resultId = (result as { id?: number }).id;
      const mapped: AAnalysisResult = {
        ...result,
        file: mapModulePathToProjectFile(result.file, entry, clientFiles),
        diagnostics: mapDiagnosticsToProjectFiles(result.diagnostics ?? [], entry, clientFiles),
        symbols: mapSymbolsToProjectFiles(result.symbols, entry, clientFiles),
      };
      cachedAnalysisKey = key;
      cachedAnalysisId = typeof resultId === "number" && resultId > 0 ? resultId : 0;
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
      structuredDiagnostics: typeof proto.getStructuredDiagnostics === "function",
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
      formatter: typeof proto.format === "function",
      linter: typeof proto.lint === "function" || typeof proto.lintAnalysis === "function",
      codeActions:
        typeof proto.getCodeActions === "function" || typeof proto.getCodeActionsAnalysis === "function",
      dryRun: typeof proto.dryRun === "function",
      dependencyAnalysis:
        typeof proto.getDependencies === "function" || typeof proto.analyzeDependencies === "function",
      capabilityAnalysis: typeof proto.getRequiredCapabilities === "function",
      sideEffectAnalysis: typeof proto.getSideEffects === "function",
      apiSchemaExport: typeof proto.exportApiSchema === "function",
      executionReport: typeof proto.getExecutionReport === "function",
      executionTrace: typeof proto.getExecutionTrace === "function",
      nativeCallLimits: typeof proto.setMaxNativeCalls === "function",
      compiledProgram: typeof proto.compileProgram === "function",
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

    if (typeof compiler.getDefinitionAtPosition === "function") {
      const target = await resolveDefinitionInFile(compiler, entry, options.line, options.column, clientFiles);
      if (target) {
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

type RenamePlan =
  | { ok: true; target: ASymbolLocation; range: NonNullable<ASymbolLocation["range"]>; references: AReference[] }
  | { ok: false; reason: string };

/**
 * Every place a rename has to change, or the reason it is not safe. The compiler's own
 * `getRenameEdits()` skips constructors and code after an error without saying so, and its
 * ranges after `this.` are one character too long, so each occurrence is resolved here.
 */
async function planAutolangRename(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<RenamePlan & { clientFiles: Record<string, string> }> {
  const compiler = await ensureCompilerForWholeProject(options.files);
  const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
  const refuse = (reason: string) => ({ ok: false as const, reason, clientFiles });
  if (typeof compiler.prepareRename !== "function" || typeof compiler.getDefinitionAtPosition !== "function") {
    return refuse("Trình biên dịch hiện tại chưa hỗ trợ rename an toàn.");
  }
  const hintFor = async (file: string): Promise<string> => {
    const analyzed = await ensureAnalysisSession(compiler, file, clientFiles);
    return analyzed?.diagnostics.some((item) => item.severity === "error")
      ? " Hãy sửa lỗi biên dịch của tệp này rồi thử lại."
      : "";
  };

  const target = await resolveDefinitionInFile(compiler, entry, options.line, options.column, clientFiles);
  if (!target) {
    const source = clientFiles[entry] ?? "";
    const before = maskedCode(source).slice(0, positionToOffset(source, options.line, options.column));
    if (/@override\s+fun\s+\w*$/.test(before)) {
      return refuse("Không thể đổi tên hàm ghi đè (@override) vì tên phải khớp với lớp cha.");
    }
    return refuse(`Không xác định được biểu tượng này trong ${entry}.${await hintFor(entry)}`);
  }
  if (target.isBuiltin) {
    return refuse(`Không thể đổi tên biểu tượng tích hợp sẵn '${target.name}'.`);
  }
  const declRange = target.selectionRange ?? target.range;
  const declFile = declRange?.file || target.module;
  if (!declRange || declRange.line <= 0 || clientFiles[declFile] === undefined) {
    return refuse(`Không tìm thấy nơi khai báo '${target.name}'.`);
  }
  const overrides = new RegExp(`@override\\s+fun\\s+${target.name}\\b`);
  if (target.kind === "method" && Object.values(clientFiles).some((text) => overrides.test(maskedCode(text)))) {
    return refuse(`Không thể đổi tên '${target.name}' vì hàm này ghi đè hoặc bị ghi đè ở lớp khác.`);
  }
  const serverFile = Object.keys(options.files).find(
    (path) =>
      normalizeRelPath(path).startsWith("schedule/") &&
      clientFiles[normalizeRelPath(path)] === undefined &&
      findIdentifierOccurrences(options.files[path], target.name).length > 0,
  );
  if (declFile.startsWith("shared/") && serverFile) {
    return refuse(`Không thể đổi tên '${target.name}' vì ${serverFile} chạy trên máy chủ cũng dùng tên này.`);
  }
  const { references, unresolved } = await collectCrossFileReferences(compiler, target, clientFiles, true);
  if (unresolved.length > 0) {
    const first = unresolved[0];
    return refuse(
      `Không thể đổi tên '${target.name}' vì còn vị trí cùng tên chưa xác định được ngữ nghĩa tại ${first.file}:${first.line}:${first.col}.${await hintFor(first.file)}`,
    );
  }
  if (references.length === 0) {
    return refuse(`Không tìm thấy vị trí an toàn nào để đổi tên '${target.name}'.`);
  }
  return { ok: true, target, range: { ...declRange, file: declFile }, references, clientFiles };
}

export async function prepareAutolangRename(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
}): Promise<APrepareRenameResult> {
  try {
    const plan = await planAutolangRename(options);
    if (!plan.ok) return { canRename: false, reason: plan.reason };
    return { canRename: true, placeholder: plan.target.name, range: plan.range };
  } catch {
    return { canRename: false, reason: "Lỗi khi kiểm tra khả năng đổi tên." };
  }
}

/** Where `newName` is already used so that the renamed symbol would clash with it. */
function findRenameClash(
  newName: string,
  target: ASymbolLocation,
  references: AReference[],
  clientFiles: Record<string, string>,
): { file: string; line: number } | null {
  const scope = localScopeOf(target, clientFiles);
  for (const file of new Set(references.map((ref) => ref.range.file))) {
    const source = clientFiles[file];
    const clash = findIdentifierOccurrences(source, newName).find((occ) => {
      const offset = positionToOffset(source, occ.line, occ.col);
      return (
        (!scope || (offset >= scope.start && offset <= scope.end)) &&
        !isUnrelatedMember(source, offset, target, clientFiles) &&
        !isUnrelatedArgumentLabel(source, offset, target, clientFiles)
      );
    });
    if (clash) return { file, line: clash.line };
  }
  return null;
}

export async function getAutolangRenameEdits(options: {
  entryFile: string;
  files: Record<string, string>;
  line: number;
  column: number;
  newName: string;
}): Promise<ARenameResult> {
  try {
    const plan = await planAutolangRename(options);
    if (!plan.ok) return { ok: false, edits: [], reason: plan.reason };
    const clash = findRenameClash(options.newName, plan.target, plan.references, plan.clientFiles);
    if (clash) {
      return {
        ok: false,
        edits: [],
        reason: `Tên '${options.newName}' đã được dùng tại ${clash.file}:${clash.line}.`,
      };
    }
    return {
      ok: true,
      edits: plan.references.map((ref) => ({ range: ref.range, newText: options.newName })),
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

/**
 * Format Autolang source using the official idempotent token-aware formatter
 * (`autolang-compiler` 0.0.40+). Returns `null` when unavailable so callers can
 * fall back to the generic formatter.
 */
export async function formatAutolangSource(
  source: string,
  options?: CompatFormatOptions,
): Promise<string | null> {
  try {
    const compiler = cachedCompiler ?? (await ensureCompiler([])).compiler;
    const compat = asCompatCompiler(compiler);
    if (typeof compat.format !== "function") return null;
    const result = compat.format(source, options);
    return typeof result === "string" ? result : null;
  } catch {
    return null;
  }
}

export async function formatAutolangRange(
  source: string,
  startLine: number,
  endLine: number,
  options?: CompatFormatOptions,
): Promise<string | null> {
  try {
    const compiler = cachedCompiler ?? (await ensureCompiler([])).compiler;
    const compat = asCompatCompiler(compiler);
    if (typeof compat.formatRange !== "function") return null;
    const result = compat.formatRange(source, startLine, endLine, options);
    return typeof result === "string" ? result : null;
  } catch {
    return null;
  }
}

/**
 * Run static Autolang lint rules (`AL_LINT_*`) when supported by the active compiler.
 * Reuses the cached analysis snapshot via `lintAnalysis(analysisId)` when available.
 */
export async function lintAutolangSource(options: {
  entryFile: string;
  files: Record<string, string>;
  includeShadowing?: boolean;
}): Promise<CompatLintDiagnostic[]> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    const compat = asCompatCompiler(compiler);
    if (typeof compat.lintAnalysis !== "function" && typeof compat.lint !== "function") {
      return [];
    }
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const source = clientFiles[entry];
    if (source === undefined) return [];
    let raw: CompatLintDiagnostic[] = [];
    let usedSnapshot = false;
    if (typeof compat.lintAnalysis === "function") {
      const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
      if (analyzed && cachedAnalysisId > 0) {
        raw = compat.lintAnalysis(cachedAnalysisId);
        usedSnapshot = true;
      }
    }
    if (!usedSnapshot && typeof compat.lint === "function") {
      raw = compat.lint(entry, source);
    }
    return normalizeLintDiagnostics(Array.isArray(raw) ? raw : [], {
      includeShadowing: options.includeShadowing,
    }).map((item) => ({
      ...item,
      file: mapModulePathToProjectFile(item.file, entry, clientFiles),
      range: {
        ...item.range,
        file: mapModulePathToProjectFile(item.range.file, entry, clientFiles),
      },
    }));
  } catch {
    return [];
  }
}

/**
 * Compute code actions / quick fixes (`AL_LINT_*`, `AL_FORMAT`) when supported by
 * `autolang-compiler` 0.0.40+.
 */
export async function getAutolangCodeActions(options: {
  entryFile: string;
  files: Record<string, string>;
  startLine?: number;
  endLine?: number;
}): Promise<CompatCodeAction[]> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    const compat = asCompatCompiler(compiler);
    if (
      typeof compat.getCodeActionsAnalysis !== "function" &&
      typeof compat.getCodeActions !== "function"
    ) {
      return [];
    }
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const source = clientFiles[entry];
    if (source === undefined) return [];
    let actions: CompatCodeAction[] = [];
    let usedSnapshot = false;
    if (typeof compat.getCodeActionsAnalysis === "function") {
      const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
      if (analyzed && cachedAnalysisId > 0) {
        actions = compat.getCodeActionsAnalysis(
          cachedAnalysisId,
          options.startLine ?? 0,
          options.endLine ?? 0,
        );
        usedSnapshot = true;
      }
    }
    if (!usedSnapshot && typeof compat.getCodeActions === "function") {
      actions = compat.getCodeActions(entry, source, options.startLine ?? 0, options.endLine ?? 0);
    }
    return Array.isArray(actions) ? actions : [];
  } catch {
    return [];
  }
}

export async function analyzeAutolangDependencies(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<CompatDependencyReport | null> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    const compat = asCompatCompiler(compiler);
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const source = clientFiles[entry];
    if (source === undefined) return null;
    if (typeof compat.getDependencies === "function") {
      const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
      if (analyzed && cachedAnalysisId > 0) {
        return compat.getDependencies(cachedAnalysisId);
      }
    }
    if (typeof compat.analyzeDependencies === "function") {
      return compat.analyzeDependencies(entry, source);
    }
    return null;
  } catch {
    return null;
  }
}

export async function getAutolangCapabilitiesManifest(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<CompatCapabilityManifest | null> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    const compat = asCompatCompiler(compiler);
    if (typeof compat.getRequiredCapabilities !== "function") return null;
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
    if (!analyzed || cachedAnalysisId <= 0) return null;
    return compat.getRequiredCapabilities(cachedAnalysisId);
  } catch {
    return null;
  }
}

export async function getAutolangSideEffects(options: {
  entryFile: string;
  files: Record<string, string>;
}): Promise<CompatSideEffectReport | null> {
  try {
    const compiler = await ensureCompilerForProject(options.entryFile, options.files);
    const compat = asCompatCompiler(compiler);
    if (typeof compat.getSideEffects !== "function") return null;
    const { entry, clientFiles } = normalizeProjectFilesMap(options.entryFile, options.files);
    const analyzed = await ensureAnalysisSession(compiler, entry, clientFiles);
    if (!analyzed || cachedAnalysisId <= 0) return null;
    return compat.getSideEffects(cachedAnalysisId);
  } catch {
    return null;
  }
}

export async function exportAutolangApiSchema(
  options?: CompatApiSchemaOptions,
): Promise<string | null> {
  try {
    const compiler = cachedCompiler ?? (await ensureCompiler([])).compiler;
    const compat = asCompatCompiler(compiler);
    if (options?.format === "markdown" && typeof compat.exportApiMarkdown === "function") {
      return compat.exportApiMarkdown(options);
    }
    if (options?.format === "compact" && typeof compat.exportCompactSchema === "function") {
      return compat.exportCompactSchema(options);
    }
    if (typeof compat.exportApiSchema === "function") {
      return compat.exportApiSchema(options);
    }
    return null;
  } catch {
    return null;
  }
}

export function clearAutolangSymbolCache(): void {
  symbolCache.clear();
  disposeCachedAnalysis();
}
