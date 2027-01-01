import type { ACompiler } from "autolang-compiler";
import { OS_SCHEDULER_CLIENT_SDK_SOURCE } from "../sdk/client/os-scheduler";
import { OS_TASK_SERVER_SDK_SOURCE } from "../sdk/server/os-task";
import { OS_TEMP_SERVER_SDK_SOURCE } from "../sdk/server/os-temp";
import { OS_CACHE_SERVER_SDK_SOURCE } from "../sdk/server/os-cache";
import { OS_HTTP_SERVER_SDK_SOURCE } from "../sdk/server/os-http";
import { OS_CLOUD_SDK_SOURCE } from "../sdk/shared/os-cloud";
import { OS_AI_SDK_SOURCE } from "../sdk/shared/os-ai";
import { OS_NOTIFY_SDK_SOURCE } from "../sdk/shared/os-notify";
import { generateClientSdk, generateServerSdkForSchedule, type GeneratedClientSdk } from "../codegen";
import type {
  ScheduleDiagnostic,
  ScheduleEntry,
  ScheduleProjectDiscovery,
} from "../contracts/types";
import { validateScheduleBoundaries } from "../manifest/boundaries";
import { discoverScheduleProject } from "../manifest/discovery";
import {
  formatStructuredDiagnosticMessage,
  readStructuredDiagnostics,
  resolveAutolangWasmConfig,
} from "../../../worker/engine/autolang/compiler-compat";

const DIAG_LOC_RE = /^([^\n:]+?):(\d+)(?::(\d+))?:\s*([\s\S]+)$/;

function parseDiagnosticLine(
  raw: string,
  fallbackFile: string,
  severity: "error" | "warn",
  target: "client" | "schedule",
  index: number,
  knownFiles: Set<string>,
): ScheduleDiagnostic {
  const trimmed = raw.trim();
  const match = DIAG_LOC_RE.exec(trimmed);
  if (!match) {
    return {
      id: `sched-diag-${target}-${severity}-${index}`,
      severity,
      file: fallbackFile,
      message: trimmed,
      target,
    };
  }
  const rawFile = match[1].trim();
  const rawLine = Number.parseInt(match[2], 10);
  const column = match[3] ? Number.parseInt(match[3], 10) : undefined;
  const message = match[4].trim();

  // Map errors originating from generated virtual libraries back to the user entry file
  // so generated code never hides or misleads diagnostics.
  let file = fallbackFile;
  if (knownFiles.has(rawFile)) {
    file = rawFile;
  } else if (!rawFile.startsWith("__scheduler") && !rawFile.startsWith("os_scheduler") && !rawFile.startsWith("os_task")) {
    if (knownFiles.has(`${rawFile}.atl`)) file = `${rawFile}.atl`;
  }

  return {
    id: `sched-diag-${target}-${severity}-${index}`,
    severity,
    file,
    ...(Number.isFinite(rawLine) ? { line: Math.max(1, rawLine) } : {}),
    ...(column !== undefined ? { column } : {}),
    message,
    target,
  };
}

/**
 * Compile a single Schedule script in isolation with the `schedule` compiler target:
 * - NO UI widgets, Modifier, Render, OsUi, OsWindow, Scheduler, OsScheduler.
 * - YES OsTask, getInput(), setOutput(), shared modules, std libraries.
 */
export async function compileScheduleEntry(
  entry: ScheduleEntry,
  sharedModules: Record<string, string>,
  serverModules: Record<string, string> = {},
): Promise<{
  ok: boolean;
  diagnostics: ScheduleDiagnostic[];
  serverSdkSource: string;
}> {
  const serverSdk = generateServerSdkForSchedule(entry);
  const collected: Array<{ severity: "error" | "warn"; text: string }> = [];
  const knownFiles = new Set<string>([
    entry.sourcePath,
    ...Object.keys(sharedModules).map((k) => `${k}.atl`),
    ...Object.keys(serverModules).map((k) => `${k}.atl`),
  ]);

  let compiler: ACompiler | null = null;
  try {
    const { ACompiler: ACompilerClass } = await import("autolang-compiler");
    compiler = await ACompilerClass.create({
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
    compiler.setOnError((msg: string) => collected.push({ severity: "error", text: msg }));
    compiler.setOnWarning((msg: string) => collected.push({ severity: "warn", text: msg }));

    // Register ONLY server-safe Scheduler SDK (`OsTask`, `OsTemp`, `OsCache`, `OsCloud` + per-script `getInput`/`setOutput`).
    // Notice: NO UI modules, NO client Scheduler/OsScheduler!
    compiler.registerBuiltInLibrary(
      "os_task_sdk",
      OS_TASK_SERVER_SDK_SOURCE,
      { autoImport: true, checkOnly: true },
    );
    compiler.registerBuiltInLibrary(
      "os_temp_sdk",
      OS_TEMP_SERVER_SDK_SOURCE,
      { autoImport: true, checkOnly: true },
    );
    compiler.registerBuiltInLibrary(
      "os_cache_sdk",
      OS_CACHE_SERVER_SDK_SOURCE,
      { autoImport: true, checkOnly: true },
    );
    compiler.registerBuiltInLibrary(
      "os_cloud_sdk",
      OS_CLOUD_SDK_SOURCE,
      { autoImport: true, checkOnly: true },
    );
    compiler.registerBuiltInLibrary(
      "os_http_sdk",
      OS_HTTP_SERVER_SDK_SOURCE,
      { autoImport: true, checkOnly: true },
    );
    compiler.registerBuiltInLibrary(
      "os/ai",
      OS_AI_SDK_SOURCE,
      { autoImport: false, checkOnly: true },
    );
    compiler.registerBuiltInLibrary(
      "os/notify",
      OS_NOTIFY_SDK_SOURCE,
      { autoImport: false, checkOnly: true },
    );
    compiler.registerBuiltInLibrary(
      `__scheduler_server_${entry.name}`,
      serverSdk.source,
      { autoImport: true },
    );

    // Register shared modules
    for (const [modId, source] of Object.entries(sharedModules).sort(([a], [b]) => a.localeCompare(b))) {
      compiler.registerBuiltInLibrary(modId, source, { autoImport: false });
    }
    // Register server-only lib modules (`schedule/libs/**/*.atl`)
    for (const [modId, source] of Object.entries(serverModules).sort(([a], [b]) => a.localeCompare(b))) {
      compiler.registerBuiltInLibrary(modId, source, { autoImport: false });
    }

    const compiled = await compiler.compile(entry.sourcePath, entry.source);
    const v40Diags = readStructuredDiagnostics(compiler);
    const legacyDiags =
      !v40Diags && typeof compiler.getDiagnostics === "function" ? compiler.getDiagnostics() : [];
    const hasStructured =
      (v40Diags !== null && v40Diags.length > 0) || legacyDiags.length > 0;

    if (
      (!compiled || compiler.hasCompilerError()) &&
      !hasStructured &&
      !collected.some((c) => c.severity === "error")
    ) {
      collected.push({ severity: "error", text: `Biên dịch thất bại cho ${entry.sourcePath}` });
    }

    const resolveDiagFile = (rawFile: string | undefined): string => {
      const cleaned = (rawFile ?? "").trim().replace(/\\/g, "/");
      if (!cleaned) return entry.sourcePath;
      if (knownFiles.has(cleaned)) return cleaned;
      if (
        !cleaned.startsWith("__scheduler") &&
        !cleaned.startsWith("os_scheduler") &&
        !cleaned.startsWith("os_task") &&
        knownFiles.has(`${cleaned}.atl`)
      ) {
        return `${cleaned}.atl`;
      }
      return entry.sourcePath;
    };

    const diagnostics: ScheduleDiagnostic[] =
      v40Diags && v40Diags.length > 0
        ? v40Diags.map((diag, idx) => {
            const severity: "error" | "warn" = diag.severity === "warning" ? "warn" : "error";
            const file = resolveDiagFile(diag.file);
            const line = diag.range?.start.line;
            const column = diag.range?.start.column;
            return {
              id: `sched-diag-schedule-${diag.code || severity}-${idx}`,
              severity,
              file,
              ...(line && line > 0 ? { line } : {}),
              ...(column && column > 0 ? { column } : {}),
              message: formatStructuredDiagnosticMessage(diag),
              target: "schedule" as const,
            };
          })
        : legacyDiags.length > 0
          ? legacyDiags.map((diag, idx) => {
              const severity: "error" | "warn" = diag.severity === "warning" ? "warn" : "error";
              const file = resolveDiagFile(diag.file);
              return {
                id: `sched-diag-schedule-${diag.code || severity}-${idx}`,
                severity,
                file,
                ...(diag.line > 0 ? { line: diag.line } : {}),
                ...(diag.col > 0 ? { column: diag.col } : {}),
                message: (diag.message || "").trim(),
                target: "schedule" as const,
              };
            })
          : collected.map((c, idx) =>
              parseDiagnosticLine(c.text, entry.sourcePath, c.severity, "schedule", idx, knownFiles),
            );
    const hasError = diagnostics.some((d) => d.severity === "error");
    return { ok: !hasError, diagnostics, serverSdkSource: serverSdk.source };
  } catch (err) {
    return {
      ok: false,
      diagnostics: [
        {
          id: `sched-compile-crash-${entry.name}`,
          severity: "error",
          file: entry.sourcePath,
          message: err instanceof Error ? err.message : String(err),
          target: "schedule",
        },
      ],
      serverSdkSource: serverSdk.source,
    };
  } finally {
    compiler?.dispose();
  }
}

export interface ProjectScheduleBuildResult {
  ok: boolean;
  discovery: ScheduleProjectDiscovery;
  clientSdk: GeneratedClientSdk;
  scheduleResults: Array<{
    name: string;
    sourcePath: string;
    ok: boolean;
    diagnostics: ScheduleDiagnostic[];
  }>;
  diagnostics: ScheduleDiagnostic[];
}

/**
 * Full Schedule-aware project build pipeline (Phases 1–4):
 * 1. Discover schedule entries and shared modules
 * 2. Validate manifests and JSON schemas
 * 3. Validate direct & transitive import boundaries
 * 4. Generate Server SDK & compile every Schedule entry
 * 5. Generate Client SDK (`Scheduler.*`, `OsScheduler`)
 */
export async function buildProjectSchedules(
  files: Record<string, string>,
): Promise<ProjectScheduleBuildResult> {
  const discovery = discoverScheduleProject(files);
  const clientSdk = generateClientSdk(discovery.schedules);
  const boundaryDiagnostics = validateScheduleBoundaries(discovery);
  const allDiagnostics: ScheduleDiagnostic[] = [...discovery.errors, ...boundaryDiagnostics];

  const scheduleResults: ProjectScheduleBuildResult["scheduleResults"] = [];
  for (const entry of discovery.schedules) {
    const res = await compileScheduleEntry(entry, discovery.sharedModules, discovery.serverModules);
    scheduleResults.push({
      name: entry.name,
      sourcePath: entry.sourcePath,
      ok: res.ok,
      diagnostics: res.diagnostics,
    });
    allDiagnostics.push(...res.diagnostics);
  }

  const hasError = allDiagnostics.some((d) => d.severity === "error");
  return {
    ok: !hasError,
    discovery,
    clientSdk,
    scheduleResults,
    diagnostics: allDiagnostics,
  };
}

export { OS_SCHEDULER_CLIENT_SDK_SOURCE };
