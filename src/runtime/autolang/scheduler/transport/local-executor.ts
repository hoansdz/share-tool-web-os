import type { ACompiler } from "autolang-compiler";
import { generateServerSdkForSchedule } from "../codegen/server";
import type {
  ScheduleEntry,
  ScheduleLogEntry,
  ScheduleRunResult,
  ScheduleRunStatus,
} from "../contracts/types";
import { validateAndApplyDefaults } from "../schema/validator";
import { createServerTaskNativeMethods, OS_TASK_SERVER_SDK_SOURCE } from "../sdk/server/os-task";
import {
  readExecutionReport,
  requestCompilerCancel,
  resolveAutolangWasmConfig,
  takeCompilerOutput,
} from "../../../worker/engine/autolang/compiler-compat";

export interface LocalExecutionOptions {
  taskId?: string;
  runId?: string;
  taskName: string;
  input: Record<string, unknown>;
  sharedModules?: Record<string, string>;
  checkpoint?: string;
  signal?: AbortSignal;
  onLog?: (entry: ScheduleLogEntry) => void;
  onProgress?: (percent: number, message: string) => void;
}

/**
 * Phase 5 — Local Schedule Executor.
 * Executes a single Autolang Schedule script in an isolated `ACompiler` instance
 * using ONLY the `schedule` target SDK (`OsTask`, `getInput()`, `setOutput()`).
 * Validates input against schema (applying defaults), enforces timeout & cancel,
 * records logs/progress/checkpoint, and validates output before returning.
 */
export async function executeScheduleLocally(
  entry: ScheduleEntry,
  options: LocalExecutionOptions,
): Promise<ScheduleRunResult> {
  const started = performance.now();
  const taskId = options.taskId ?? `local-task-${Date.now()}`;
  const runId = options.runId ?? `local-run-${Date.now()}`;
  const logs: ScheduleLogEntry[] = [];
  let progress = 0;
  let message = "";
  let status: ScheduleRunStatus = "RUNNING";
  let checkpoint = options.checkpoint ?? "";
  let rawOutputJson: string | undefined;
  let explicitFailMessage: string | undefined;

  const pushLog = (level: ScheduleLogEntry["level"], text: string) => {
    const logEntry: ScheduleLogEntry = {
      level,
      message: text,
      createdAt: new Date().toISOString(),
    };
    logs.push(logEntry);
    options.onLog?.(logEntry);
  };

  // 1. Validate input & apply defaults
  let effectiveInput: Record<string, unknown> = options.input ?? {};
  if (entry.manifest?.input) {
    const validated = validateAndApplyDefaults(entry.manifest.input, options.input ?? {}, "input");
    if (!validated.ok) {
      const errMsg = validated.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
      pushLog("error", errMsg);
      return {
        taskId,
        runId,
        scriptName: entry.name,
        taskName: options.taskName,
        status: "FAILED",
        progress: 0,
        message: "Dữ liệu đầu vào không hợp lệ",
        error: errMsg,
        logs,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        inputJson: JSON.stringify(options.input ?? {}),
      };
    }
    effectiveInput = validated.value;
  }

  const inputJson = JSON.stringify(effectiveInput);
  const timeoutMs = Math.max(100, (entry.manifest?.execution.timeoutSeconds ?? 30) * 1000);
  const serverSdk = generateServerSdkForSchedule(entry);

  const effectiveTimeoutMs = Math.min(timeoutMs, 30_000);

  let compiler: ACompiler | null = null;
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    requestCompilerCancel(compiler);
  }, timeoutMs);
  const onAbort = () => requestCompilerCancel(compiler);
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const { ACompiler: ACompilerClass } = await import("autolang-compiler");
    compiler = await ACompilerClass.create({
      ...resolveAutolangWasmConfig(),
      limits: {
        maxOpcodeCount: 5_000_000,
        maxMemoryBytes: 32 * 1024 * 1024,
        enableGC: true,
      },
      libraries: {
        file: { enabled: false },
        http: { enabled: false },
      },
    });
    compiler.setExecutionTimeoutMs(effectiveTimeoutMs);

    const compileErrors: string[] = [];
    compiler.setOnError((err: string) => compileErrors.push(err));
    compiler.setOnWarning(null);

    const natives = createServerTaskNativeMethods({
      getId: () => taskId,
      getName: () => options.taskName,
      getRunId: () => runId,
      log: (msg) => pushLog("info", msg),
      setMessage: (msg) => {
        message = msg;
        options.onProgress?.(progress, message);
      },
      setProgress: (pct) => {
        progress = pct;
        options.onProgress?.(progress, message);
      },
      isCancelled: () => Boolean(options.signal?.aborted || timedOut),
      fail: (msg) => {
        explicitFailMessage = msg;
        pushLog("error", msg);
      },
      getCheckpoint: () => checkpoint,
      setCheckpoint: (data) => {
        checkpoint = data;
      },
      getInputJson: () => inputJson,
      setOutputJson: (json) => {
        rawOutputJson = json;
      },
    });

    compiler.registerBuiltInLibrary("os_task_sdk", OS_TASK_SERVER_SDK_SOURCE, { autoImport: true }, natives);
    compiler.registerBuiltInLibrary(`__scheduler_server_${entry.name}`, serverSdk.source, { autoImport: true });

    for (const [modId, source] of Object.entries(options.sharedModules ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
      compiler.registerBuiltInLibrary(modId, source, { autoImport: false });
    }

    const compiled = await compiler.compile(entry.sourcePath, entry.source);
    if (!compiled || compiler.hasCompilerError()) {
      const errMsg = compileErrors.join("\n") || "Biên dịch Schedule thất bại.";
      pushLog("error", errMsg);
      return {
        taskId,
        runId,
        scriptName: entry.name,
        taskName: options.taskName,
        status: "FAILED",
        progress,
        message: "Lỗi biên dịch",
        error: errMsg,
        checkpoint,
        logs,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        inputJson,
      };
    }

    if (options.signal?.aborted) {
      status = "CANCELLED";
      return {
        taskId,
        runId,
        scriptName: entry.name,
        taskName: options.taskName,
        status,
        progress,
        message: message || "Đã hủy",
        checkpoint,
        logs,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        inputJson,
      };
    }

    const ok = await compiler.run();
    const stdout = takeCompilerOutput(compiler);
    if (stdout.trim()) {
      pushLog("info", stdout.trim());
    }
    const report = readExecutionReport(compiler);

    if (options.signal?.aborted || report?.terminationReason === "cancelled") {
      return {
        taskId,
        runId,
        scriptName: entry.name,
        taskName: options.taskName,
        status: "CANCELLED",
        progress,
        message: message || "Đã hủy",
        checkpoint,
        logs,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        inputJson,
      };
    }

    // `run()` blocks this thread, so the timer above cannot fire during it: the
    // compiler's own deadline is what stops a script that never returns.
    const hitDeadline =
      report?.terminationReason === "execution_timeout" ||
      /^Execution timed out/i.test(compiler.getException()?.message ?? "");
    if (timedOut || hitDeadline) {
      const errMsg = `Timeout sau ${effectiveTimeoutMs / 1000}s`;
      pushLog("error", errMsg);
      return {
        taskId,
        runId,
        scriptName: entry.name,
        taskName: options.taskName,
        status: "TIMEOUT",
        progress,
        message: "Vượt quá thời gian thực thi cho phép",
        error: errMsg,
        checkpoint,
        logs,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        inputJson,
      };
    }

    if (explicitFailMessage) {
      return {
        taskId,
        runId,
        scriptName: entry.name,
        taskName: options.taskName,
        status: "FAILED",
        progress,
        message: explicitFailMessage,
        error: explicitFailMessage,
        checkpoint,
        logs,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        inputJson,
      };
    }

    if (!ok || compiler.hasException()) {
      const errMsg = compiler.getException()?.message ?? "Lỗi thực thi Schedule.";
      pushLog("error", errMsg);
      return {
        taskId,
        runId,
        scriptName: entry.name,
        taskName: options.taskName,
        status: "FAILED",
        progress,
        message: errMsg,
        error: errMsg,
        checkpoint,
        logs,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        inputJson,
      };
    }

    // Parse & validate output if produced
    let parsedOutput: unknown = undefined;
    if (rawOutputJson !== undefined) {
      try {
        parsedOutput = JSON.parse(rawOutputJson);
      } catch {
        const errMsg = "Kết quả setOutput() không phải JSON hợp lệ.";
        pushLog("error", errMsg);
        return {
          taskId,
          runId,
          scriptName: entry.name,
          taskName: options.taskName,
          status: "FAILED",
          progress,
          message: errMsg,
          error: errMsg,
          checkpoint,
          logs,
          durationMs: Math.round((performance.now() - started) * 100) / 100,
          inputJson,
          outputJson: rawOutputJson,
        };
      }

      if (entry.manifest?.output) {
        const outValidated = validateAndApplyDefaults(entry.manifest.output, parsedOutput, "output");
        if (!outValidated.ok) {
          const errMsg = outValidated.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
          pushLog("error", `Output không khớp schema: ${errMsg}`);
          return {
            taskId,
            runId,
            scriptName: entry.name,
            taskName: options.taskName,
            status: "FAILED",
            progress,
            message: "Kết quả đầu ra không khớp schema",
            error: errMsg,
            checkpoint,
            logs,
            durationMs: Math.round((performance.now() - started) * 100) / 100,
            inputJson,
            outputJson: rawOutputJson,
          };
        }
        parsedOutput = outValidated.value;
        rawOutputJson = JSON.stringify(parsedOutput);
      }
    }

    return {
      taskId,
      runId,
      scriptName: entry.name,
      taskName: options.taskName,
      status: "COMPLETED",
      progress: progress === 0 ? 100 : progress,
      message: message || "Hoàn tất",
      ...(parsedOutput !== undefined ? { output: parsedOutput } : {}),
      checkpoint,
      logs,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      inputJson,
      ...(rawOutputJson !== undefined ? { outputJson: rawOutputJson } : {}),
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
    compiler?.dispose();
  }
}
