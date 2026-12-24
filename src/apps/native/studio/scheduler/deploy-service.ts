import { generateServerSdkForSchedule } from "@/runtime/autolang/scheduler/codegen/server";
import { discoverScheduleProject } from "@/runtime/autolang/scheduler/manifest/discovery";
import { validateScheduleBoundaries } from "@/runtime/autolang/scheduler/manifest/boundaries";
import { SchedulerHttpTransport } from "@/runtime/autolang/scheduler/transport/http-transport";
import type { ScheduleDiagnostic, ScheduleEntry } from "@/runtime/autolang/scheduler/contracts/types";
import { validateAndApplyDefaults } from "@/runtime/autolang/scheduler/schema/validator";

export interface DeployProjectResult {
  ok: boolean;
  deploymentId?: string;
  version?: number;
  sourceHash?: string;
  scheduleCount: number;
  diagnostics: ScheduleDiagnostic[];
  error?: string;
}

async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** The server runs every schedule once with `test.input`, so that input has to match the schema. */
function validateTestInputs(schedules: ScheduleEntry[]): ScheduleDiagnostic[] {
  return schedules.flatMap((s) => {
    if (!s.manifest?.input) return [];
    const check = validateAndApplyDefaults(s.manifest.input, s.manifest.test?.input ?? {}, "test.input");
    if (check.ok) return [];
    const details = check.issues.map((i) => `${i.path}: ${i.message}`).join("; ");
    return [
      {
        id: `sched-test-input-${s.name}`,
        code: "SCH013",
        severity: "error" as const,
        file: s.manifestPath ?? s.sourcePath,
        line: 1,
        column: 1,
        message: s.manifest.test?.input
          ? `SCH013: Dữ liệu chạy thử của ${s.name} không khớp input. ${details}`
          : `SCH013: ${s.name} cần dữ liệu chạy thử, hãy thêm "test": { "input": { ... } } vào manifest. ${details}`,
        target: "schedule" as const,
      },
    ];
  });
}

/**
 * Discovers, validates, hashes, and deploys all `schedule/*.atl` entries and
 * `shared/*.atl` modules of a project through the WebOS Scheduler API Gateway.
 * Never uploads when validation or manifest diagnostics report errors. The server
 * runs each schedule once and rejects the deployment if any of them fails; otherwise
 * the new version replaces the previous one for every task.
 */
export async function deployProjectSchedules(options: {
  projectId: string;
  files: Record<string, string>;
  compilerVersion?: string;
  sdkVersion?: string;
  gatewayBaseUrl?: string;
}): Promise<DeployProjectResult> {
  const discovery = discoverScheduleProject(options.files);
  const boundaryDiagnostics = validateScheduleBoundaries(discovery);
  const diagnostics = [
    ...discovery.errors,
    ...boundaryDiagnostics,
    ...validateTestInputs(discovery.schedules),
  ];

  if (diagnostics.some((d) => d.severity === "error")) {
    return {
      ok: false,
      scheduleCount: discovery.schedules.length,
      diagnostics,
      error: "Dự án còn lỗi cấu hình, dữ liệu chạy thử hoặc ranh giới module nên chưa thể triển khai.",
    };
  }

  if (discovery.schedules.length === 0) {
    return {
      ok: false,
      scheduleCount: 0,
      diagnostics,
      error: "Dự án chưa có tệp lịch chạy nào trong thư mục schedule/.",
    };
  }

  const payload = {
    projectId: options.projectId,
    compilerVersion: options.compilerVersion ?? "0.0.39",
    sdkVersion: options.sdkVersion ?? "1",
    schedules: discovery.schedules.map((s) => ({
      name: s.name,
      source: s.source,
      // Without its generated SDK the server only offers an untyped `getInput(): String`.
      manifest: s.manifest && { ...s.manifest, serverSdk: generateServerSdkForSchedule(s).source },
    })),
    sharedModules: discovery.sharedModules,
    serverModules: discovery.serverModules,
  };

  const sourceHash = await sha256Hex(JSON.stringify(payload));
  const transport = new SchedulerHttpTransport({
    baseUrl: options.gatewayBaseUrl ?? "/api/scheduler",
  });

  try {
    const dep = await transport.deploy(payload);
    return {
      ok: true,
      deploymentId: dep.id,
      version: dep.version,
      sourceHash,
      scheduleCount: discovery.schedules.length,
      diagnostics,
    };
  } catch (err) {
    return {
      ok: false,
      sourceHash,
      scheduleCount: discovery.schedules.length,
      diagnostics,
      error: err instanceof Error ? err.message : "Không thể triển khai lên máy chủ Scheduler.",
    };
  }
}
