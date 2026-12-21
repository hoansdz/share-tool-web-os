import type {
  ScheduleDiagnostic,
  ScheduleEntry,
  ScheduleProjectDiscovery,
} from "../contracts/types";
import { parseScheduleManifest } from "./parser";

const VALID_SCHEDULE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

const RESERVED_SCHEDULE_NAMES = new Set([
  "Scheduler",
  "OsScheduler",
  "OsTask",
  "ScheduleTrigger",
  "getInput",
  "setOutput",
  "list",
  "get",
  "cancel",
  "restart",
  "delete",
  "getLogs",
  "getHistory",
  "constructor",
  "class",
  "fun",
  "val",
  "var",
  "if",
  "else",
  "when",
  "while",
  "for",
  "return",
  "null",
  "true",
  "false",
]);

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

/**
 * Discover `schedule/*.atl`, optional `schedule/*.manifest.json`, and `shared/*.atl`
 * from an in-memory project file map. Projects without `schedule/` return empty arrays
 * with zero errors for full backward compatibility.
 */
export function discoverScheduleProject(files: Record<string, string>): ScheduleProjectDiscovery {
  const schedulesMap = new Map<string, { sourcePath: string; source: string }>();
  const manifestsMap = new Map<string, { manifestPath: string; raw: string }>();
  const sharedModules: Record<string, string> = {};
  const serverModules: Record<string, string> = {};
  const clientFiles: Record<string, string> = {};
  const errors: ScheduleDiagnostic[] = [];

  for (const [rawPath, content] of Object.entries(files)) {
    const path = normalizePath(rawPath);

    if (path.startsWith("schedule/libs/")) {
      if (path.toLowerCase().endsWith(".atl")) {
        const moduleId = path.replace(/\.atl$/i, "");
        serverModules[moduleId] = content;
      }
      continue;
    }

    if (path.startsWith("schedule/")) {
      const rest = path.slice("schedule/".length);
      if (rest.includes("/")) {
        if (rest.toLowerCase().endsWith(".atl") || rest.toLowerCase().endsWith(".manifest.json")) {
          errors.push({
            id: `sched-nested-${path}`,
            severity: "error",
            file: path,
            message: "File Schedule phải đặt trực tiếp trong thư mục schedule/, hoặc đặt thư viện server trong schedule/libs/.",
            target: "schedule",
          });
        }
        continue;
      }

      if (rest.toLowerCase().endsWith(".manifest.json")) {
        const name = rest.slice(0, -".manifest.json".length);
        if (manifestsMap.has(name)) {
          errors.push({
            id: `sched-dup-manifest-${name}`,
            severity: "error",
            file: path,
            message: `Trùng manifest cho Schedule "${name}".`,
            target: "schedule",
          });
          continue;
        }
        manifestsMap.set(name, { manifestPath: path, raw: content });
        continue;
      }

      if (rest.toLowerCase().endsWith(".atl")) {
        const name = rest.slice(0, -".atl".length);
        if (!VALID_SCHEDULE_NAME_RE.test(name)) {
          errors.push({
            id: `sched-invalid-name-${path}`,
            severity: "error",
            file: path,
            message: `Tên Schedule "${name}" phải là identifier Autolang hợp lệ.`,
            target: "schedule",
          });
          continue;
        }
        if (RESERVED_SCHEDULE_NAMES.has(name)) {
          errors.push({
            id: `sched-reserved-name-${path}`,
            severity: "error",
            file: path,
            message: `Tên Schedule "${name}" xung đột với tên dành riêng của hệ thống.`,
            target: "schedule",
          });
          continue;
        }
        if (schedulesMap.has(name)) {
          errors.push({
            id: `sched-dup-script-${name}`,
            severity: "error",
            file: path,
            message: `Trùng tên Schedule "${name}".`,
            target: "schedule",
          });
          continue;
        }
        schedulesMap.set(name, { sourcePath: path, source: content });
        continue;
      }

      continue;
    }

    if (path.startsWith("shared/") && path.toLowerCase().endsWith(".atl")) {
      const moduleId = path.replace(/\.atl$/i, "");
      sharedModules[moduleId] = content;
      continue;
    }

    if (path.toLowerCase().endsWith(".atl")) {
      clientFiles[path] = content;
    }
  }

  // Detect orphan manifests without matching .atl script
  for (const [name, info] of manifestsMap.entries()) {
    if (!schedulesMap.has(name)) {
      errors.push({
        id: `sched-orphan-manifest-${name}`,
        code: "SCH011",
        severity: "error",
        file: info.manifestPath,
        message: `SCH011: Manifest "${info.manifestPath}" không có file script tương ứng "schedule/${name}.atl".`,
        target: "schedule",
      });
    }
  }

  // Check duplicate generated API names across case variants (e.g. abc vs getAbc)
  const generatedGetterNames = new Set<string>();
  const schedules: ScheduleEntry[] = [];
  for (const name of [...schedulesMap.keys()].sort((a, b) => a.localeCompare(b))) {
    const info = schedulesMap.get(name)!;
    const getterName = `get${name.charAt(0).toUpperCase()}${name.slice(1)}`;
    if (schedulesMap.has(getterName) || generatedGetterNames.has(getterName)) {
      errors.push({
        id: `sched-api-collision-${name}`,
        severity: "error",
        file: info.sourcePath,
        message: `Tên API tự sinh "${getterName}" xung đột với Schedule khác.`,
        target: "schedule",
      });
      continue;
    }
    generatedGetterNames.add(getterName);

    const manifestInfo = manifestsMap.get(name);
    let manifest;
    if (manifestInfo) {
      const parsed = parseScheduleManifest(manifestInfo.raw, name, manifestInfo.manifestPath);
      if (parsed.diagnostics.length > 0) {
        errors.push(...parsed.diagnostics);
      } else {
        manifest = parsed.manifest;
      }
    }

    schedules.push({
      name,
      sourcePath: info.sourcePath,
      source: info.source,
      ...(manifestInfo ? { manifestPath: manifestInfo.manifestPath, manifestRaw: manifestInfo.raw } : {}),
      ...(manifest ? { manifest } : {}),
    });
  }

  return {
    schedules,
    sharedModules,
    serverModules,
    clientFiles,
    errors,
  };
}
