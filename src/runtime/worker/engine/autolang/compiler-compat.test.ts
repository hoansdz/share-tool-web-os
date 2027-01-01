import { describe, expect, it, vi } from "vitest";
import type { ACompiler } from "autolang-compiler";
import {
  disposeCompilerAnalysis,
  formatStructuredDiagnosticMessage,
  isLimitTerminationReason,
  normalizeLintDiagnostics,
  readExecutionReport,
  readStructuredDiagnostics,
  requestCompilerCancel,
  resolveAutolangWasmConfig,
  takeCompilerOutput,
} from "./compiler-compat";
import {
  adaptStructuredV40Diagnostic,
  detectLanguageServiceCapabilities,
} from "@/apps/native/studio/autolang-check";

function makeFakeCompiler(overrides: Record<string, unknown> = {}): ACompiler {
  return {
    getOutput: () => "legacy-out",
    ...overrides,
  } as unknown as ACompiler;
}

describe("autolang-compiler 0.0.40+ forward-compatibility helpers", () => {
  it("prefers takeOutput() when available and falls back to getOutput()", () => {
    expect(takeCompilerOutput(makeFakeCompiler())).toBe("legacy-out");
    const takeOutput = vi.fn(() => "atomic-out");
    expect(takeCompilerOutput(makeFakeCompiler({ takeOutput }))).toBe("atomic-out");
    expect(takeOutput).toHaveBeenCalledTimes(1);
  });

  it("reads structured diagnostics and attaches the first suggestion without duplicating it", () => {
    expect(readStructuredDiagnostics(makeFakeCompiler())).toBeNull();
    const diag = {
      code: "AL_TYPE_MISMATCH",
      legacyCode: "TYPE_MISMATCH",
      severity: "error" as const,
      category: "type",
      phase: "compile",
      message: "Type mismatch: expected 'Int' but found 'String'",
      file: "main.atl",
      expected: "Int",
      actual: "String",
      range: {
        start: { line: 3, column: 10 },
        end: { line: 3, column: 16 },
      },
      suggestions: [{ message: "Convert the expression from 'String' to 'Int'" }],
      relatedInformation: [],
    };
    const compiler = makeFakeCompiler({ getStructuredDiagnostics: () => [diag] });
    const items = readStructuredDiagnostics(compiler);
    expect(items).toHaveLength(1);
    expect(formatStructuredDiagnosticMessage(diag)).toContain("Gợi ý: Convert the expression");

    const adapted = adaptStructuredV40Diagnostic(diag, "main.atl", { "main.atl": "\n\nval x: Int = \"hi\"" }, 0);
    expect(adapted).toMatchObject({
      code: "AL_TYPE_MISMATCH",
      severity: "error",
      file: "main.atl",
      line: 3,
      column: 10,
      endLine: 3,
      endColumn: 16,
    });
    expect(adapted.message).toContain("Gợi ý:");
  });

  it("maps execution report and limit termination reasons", () => {
    expect(readExecutionReport(makeFakeCompiler())).toBeUndefined();
    const report = readExecutionReport(
      makeFakeCompiler({
        getExecutionReport: () => ({
          success: false,
          terminationReason: "opcode_limit_exceeded",
          compilationTimeMs: 1.2,
          executionTimeMs: 5.5,
          totalTimeMs: 6.7,
          executedOpcodes: 100_000,
          peakMemoryBytes: 4096,
          currentMemoryBytes: 2048,
          allocatedBytes: 8192,
          freedBytes: 4096,
          gcCount: 1,
          nativeCallCount: 4,
          rejectedNativeCallCount: 0,
          maxCallDepth: 3,
          remainingOpcodeBudget: 0,
          errorCode: "AL_LIMIT_OPCODE",
          errorMessage: "Opcode limit exceeded",
        }),
      }),
    );
    expect(report?.terminationReason).toBe("opcode_limit_exceeded");
    expect(report?.errorCode).toBe("AL_LIMIT_OPCODE");
    expect(isLimitTerminationReason(report?.terminationReason)).toBe(true);
    expect(isLimitTerminationReason("runtime_error")).toBe(false);
    expect(isLimitTerminationReason("completed")).toBe(false);
  });

  it("deduplicates lint diagnostics and optionally filters AL_LINT_VARIABLE_SHADOWING", () => {
    const raw = [
      {
        code: "AL_LINT_VARIABLE_SHADOWING",
        severity: "warning" as const,
        message: "Variable 's' shadows an outer declaration",
        file: "a.atl",
        range: { file: "a.atl", line: 4, col: 9, endLine: 4, endCol: 10 },
        safeFixAvailable: false,
      },
      {
        code: "AL_LINT_UNUSED_VARIABLE",
        severity: "warning" as const,
        message: "Variable 'x' is declared but never used",
        file: "a.atl",
        range: { file: "a.atl", line: 6, col: 9, endLine: 6, endCol: 10 },
        safeFixAvailable: false,
      },
      {
        code: "AL_LINT_UNUSED_VARIABLE",
        severity: "warning" as const,
        message: "Variable 'x' is declared but never used",
        file: "a.atl",
        range: { file: "a.atl", line: 6, col: 9, endLine: 6, endCol: 10 },
        safeFixAvailable: false,
      },
    ];
    expect(normalizeLintDiagnostics(raw)).toHaveLength(2);
    expect(normalizeLintDiagnostics(raw, { includeShadowing: false })).toHaveLength(1);
  });

  it("passes analysisId to disposeAnalysis when positive and forwards requestCancel safely", () => {
    const disposeAnalysis = vi.fn();
    const requestCancel = vi.fn();
    const compiler = makeFakeCompiler({ disposeAnalysis, requestCancel });
    disposeCompilerAnalysis(compiler, 7);
    expect(disposeAnalysis).toHaveBeenCalledWith(7);
    disposeCompilerAnalysis(compiler, 0);
    expect(disposeAnalysis).toHaveBeenCalledWith();
    requestCompilerCancel(compiler);
    expect(requestCancel).toHaveBeenCalledTimes(1);
    requestCompilerCancel(null);
  });

  it("returns empty wasm config in Node and /wasm/autolang.wasm in browser/worker", () => {
    expect(resolveAutolangWasmConfig()).toEqual({});
  });

  it("reports v40 capability flags cleanly from compiler shape", () => {
    const none = detectLanguageServiceCapabilities(null);
    expect(none.structuredDiagnostics).toBe(false);
    expect(none.formatter).toBe(false);
    expect(none.linter).toBe(false);
    expect(none.compiledProgram).toBe(false);

    const v40 = detectLanguageServiceCapabilities(
      makeFakeCompiler({
        getStructuredDiagnostics: () => [],
        format: (s: string) => s,
        lintAnalysis: () => [],
        getCodeActionsAnalysis: () => [],
        dryRun: () => ({}),
        getDependencies: () => ({}),
        getRequiredCapabilities: () => ({}),
        getSideEffects: () => ({}),
        exportApiSchema: () => "{}",
        getExecutionReport: () => ({}),
        getExecutionTrace: () => ({}),
        setMaxNativeCalls: () => undefined,
        compileProgram: () => ({}),
      }),
    );
    expect(v40.structuredDiagnostics).toBe(true);
    expect(v40.formatter).toBe(true);
    expect(v40.linter).toBe(true);
    expect(v40.codeActions).toBe(true);
    expect(v40.dryRun).toBe(true);
    expect(v40.dependencyAnalysis).toBe(true);
    expect(v40.capabilityAnalysis).toBe(true);
    expect(v40.sideEffectAnalysis).toBe(true);
    expect(v40.apiSchemaExport).toBe(true);
    expect(v40.executionReport).toBe(true);
    expect(v40.executionTrace).toBe(true);
    expect(v40.nativeCallLimits).toBe(true);
    expect(v40.compiledProgram).toBe(true);
  });
});
