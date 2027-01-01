import type {
  AApiSchemaOptions,
  ACapabilityManifest,
  ACodeAction,
  ACompiler,
  ADependencyReport,
  AExecutionReport,
  AFormatOptions,
  ALintDiagnostic,
  ASideEffectReport,
  AStructuredDiagnostic,
} from "autolang-compiler";
import type { RuntimeExecutionReport } from "../../../contracts/engine";

/**
 * Shared helpers for `autolang-compiler` 0.0.40+ runtime diagnostics,
 * execution reports, output isolation, cancellation, analysis disposal,
 * and lint normalization.
 */

export type CompatStructuredDiagnostic = AStructuredDiagnostic;
export type CompatFormatOptions = AFormatOptions;
export type CompatLintDiagnostic = ALintDiagnostic;
export type CompatCodeAction = ACodeAction;
export type CompatDependencyReport = ADependencyReport;
export type CompatCapabilityManifest = ACapabilityManifest;
export type CompatSideEffectReport = ASideEffectReport;
export type CompatApiSchemaOptions = AApiSchemaOptions;
export type CompilerWithV40 = ACompiler;

const LIMIT_TERMINATION_REASONS = new Set<string>([
  "opcode_limit_exceeded",
  "memory_limit_exceeded",
  "execution_timeout",
  "native_call_limit_exceeded",
  "cancelled",
]);

export function asCompatCompiler(compiler: ACompiler): ACompiler {
  return compiler;
}

export function isLimitTerminationReason(reason: string | undefined): boolean {
  return typeof reason === "string" && LIMIT_TERMINATION_REASONS.has(reason);
}

/** Prefer `takeOutput()` (atomic read+clear) and fall back to `getOutput()`. */
export function takeCompilerOutput(compiler: ACompiler): string {
  const raw = typeof compiler.takeOutput === "function" ? compiler.takeOutput() : compiler.getOutput();
  return typeof raw === "string" ? raw : "";
}

/** Read `getStructuredDiagnostics()` from `autolang-compiler` 0.0.40+. */
export function readStructuredDiagnostics(compiler: ACompiler): AStructuredDiagnostic[] | null {
  if (typeof compiler.getStructuredDiagnostics !== "function") return null;
  try {
    const items = compiler.getStructuredDiagnostics();
    return Array.isArray(items) ? items : null;
  } catch {
    return null;
  }
}

/** Read `getExecutionReport()` from `autolang-compiler` 0.0.40+. */
export function readExecutionReport(compiler: ACompiler): RuntimeExecutionReport | undefined {
  if (typeof compiler.getExecutionReport !== "function") return undefined;
  try {
    const report: AExecutionReport = compiler.getExecutionReport();
    if (!report || typeof report !== "object") return undefined;
    return {
      success: Boolean(report.success),
      terminationReason: String(report.terminationReason ?? "not_started"),
      compilationTimeMs: Number(report.compilationTimeMs ?? 0),
      executionTimeMs: Number(report.executionTimeMs ?? 0),
      totalTimeMs: Number(report.totalTimeMs ?? 0),
      executedOpcodes: Number(report.executedOpcodes ?? 0),
      peakMemoryBytes: Number(report.peakMemoryBytes ?? 0),
      currentMemoryBytes: Number(report.currentMemoryBytes ?? 0),
      allocatedBytes: Number(report.allocatedBytes ?? 0),
      freedBytes: Number(report.freedBytes ?? 0),
      gcCount: Number(report.gcCount ?? 0),
      nativeCallCount: Number(report.nativeCallCount ?? 0),
      rejectedNativeCallCount: Number(report.rejectedNativeCallCount ?? 0),
      maxCallDepth: Number(report.maxCallDepth ?? 0),
      ...(report.remainingOpcodeBudget !== undefined
        ? { remainingOpcodeBudget: Number(report.remainingOpcodeBudget) }
        : {}),
      ...(report.errorCode ? { errorCode: String(report.errorCode) } : {}),
      ...(report.errorMessage ? { errorMessage: String(report.errorMessage) } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Request cooperative cancellation safely. */
export function requestCompilerCancel(compiler: ACompiler | null): void {
  if (!compiler || typeof compiler.requestCancel !== "function") return;
  try {
    compiler.requestCancel();
  } catch {
    /* ignore teardown/cancel errors */
  }
}

/** Dispose an analysis snapshot by ID when positive, otherwise the active snapshot. */
export function disposeCompilerAnalysis(compiler: ACompiler, analysisId = 0): void {
  if (typeof compiler.disposeAnalysis !== "function") return;
  try {
    if (analysisId > 0) {
      compiler.disposeAnalysis(analysisId);
    } else {
      compiler.disposeAnalysis();
    }
  } catch {
    /* ignore teardown errors */
  }
}

/** Format a structured diagnostic message with its first compiler suggestion when available. */
export function formatStructuredDiagnosticMessage(
  diag: AStructuredDiagnostic,
  explain: (message: string) => string = (msg) => msg,
): string {
  const base = explain((diag.message || "").trim());
  const hint = diag.suggestions?.[0]?.message?.trim();
  if (!hint || base.includes(hint)) return base;
  return `${base}\nGợi ý: ${hint}`;
}

/**
 * Return `{ wasmUrl }` in browser / Web Worker runtimes so `autolang-compiler`
 * always locates `/wasm/autolang.wasm` regardless of bundler (Turbopack or Webpack).
 * Returns `{}` in Node.js so the compiler reads the binary directly from disk.
 */
export function resolveAutolangWasmConfig(): { wasmUrl?: string } {
  const isNode = typeof process !== "undefined" && Boolean(process.versions?.node);
  if (isNode) return {};
  const origin =
    typeof self !== "undefined" && typeof self.location?.origin === "string"
      ? self.location.origin
      : "";
  if (origin && origin !== "null" && /^https?:\/\//i.test(origin)) {
    return { wasmUrl: `${origin}/wasm/autolang.wasm` };
  }
  return { wasmUrl: "/wasm/autolang.wasm" };
}

/** Deduplicate lint entries emitted at the same position (rule + file + line + col).
 * Callers may pass `includeShadowing: false` to omit `AL_LINT_VARIABLE_SHADOWING`.
 */
export function normalizeLintDiagnostics(
  items: ALintDiagnostic[],
  options?: { includeShadowing?: boolean },
): ALintDiagnostic[] {
  const includeShadowing = options?.includeShadowing !== false;
  const seen = new Set<string>();
  const out: ALintDiagnostic[] = [];
  for (const item of items) {
    if (!includeShadowing && item.code === "AL_LINT_VARIABLE_SHADOWING") continue;
    const key = `${item.code}:${item.file}:${item.range?.line ?? 0}:${item.range?.col ?? 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
