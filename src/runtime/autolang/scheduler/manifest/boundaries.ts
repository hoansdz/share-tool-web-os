import type { ScheduleDiagnostic, ScheduleProjectDiscovery } from "../contracts/types";

const IMPORT_RE = /@import\(\s*"([^"]+)"\s*\)/g;

const UI_MODULE_PREFIX = "ui/";
const CLIENT_ONLY_MODULES = new Set([
  "app/core",
  "app/terminal",
  "os/dialog",
  "os/clipboard",
  "os/keyboard",
  "os/theme",
  "os/schedule",
]);

const CLIENT_ONLY_TOKENS = [
  /\bScheduler\s*\./,
  /\bOsScheduler\s*\./,
  /\bOsUi\s*\./,
  /\bOsWindow\s*\./,
  /\bOsDialog\s*\./,
  /\bRender\s*\(/,
];

const SERVER_ONLY_TOKENS = [
  /\bOsTask\s*\./,
  /\bgetInput\s*\(/,
  /\bsetOutput\s*\(/,
];

function stripCommentsAndStrings(source: string): string {
  return source.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) =>
    match.startsWith('"') ? '""' : match.replace(/[^\n]/g, " "),
  );
}

function extractImports(source: string): string[] {
  const out: string[] = [];
  IMPORT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMPORT_RE.exec(source)) !== null) {
    out.push(match[1]);
  }
  return out;
}

function isUiModule(id: string): boolean {
  return id.startsWith(UI_MODULE_PREFIX) || CLIENT_ONLY_MODULES.has(id);
}

/**
 * Validate direct and transitive import boundaries between `client`, `schedule`,
 * and `shared` modules, and detect forbidden environment-specific SDK usage.
 */
export function validateScheduleBoundaries(discovery: ScheduleProjectDiscovery): ScheduleDiagnostic[] {
  const diagnostics: ScheduleDiagnostic[] = [];
  const allModules = new Map<string, { file: string; source: string; deps: string[] }>();

  for (const [file, source] of Object.entries(discovery.clientFiles)) {
    const modId = file.replace(/\.atl$/i, "");
    allModules.set(modId, { file, source, deps: extractImports(source) });
  }
  for (const [modId, source] of Object.entries(discovery.sharedModules)) {
    allModules.set(modId, { file: `${modId}.atl`, source, deps: extractImports(source) });
  }
  for (const sched of discovery.schedules) {
    const modId = sched.sourcePath.replace(/\.atl$/i, "");
    allModules.set(modId, { file: sched.sourcePath, source: sched.source, deps: extractImports(sched.source) });
  }

  // Helper: collect transitive local module imports
  const collectTransitiveDeps = (startId: string): string[] => {
    const visited = new Set<string>();
    const out: string[] = [];
    const stack = [...(allModules.get(startId)?.deps ?? [])];
    while (stack.length > 0) {
      const dep = stack.pop()!;
      if (visited.has(dep)) continue;
      visited.add(dep);
      out.push(dep);
      const next = allModules.get(dep);
      if (next) {
        for (const d of next.deps) {
          if (!visited.has(d)) stack.push(d);
        }
      }
    }
    return out;
  };

  // 1. Validate client files: cannot import schedule/*, cannot use server-only SDKs
  for (const [file, source] of Object.entries(discovery.clientFiles)) {
    const modId = file.replace(/\.atl$/i, "");
    const deps = collectTransitiveDeps(modId);
    for (const dep of deps) {
      if (dep.startsWith("schedule/")) {
        diagnostics.push({
          id: `boundary-ui-import-sched-${file}-${dep}`,
          severity: "error",
          file,
          line: 1,
          message: `Ứng dụng UI không được import trực tiếp hoặc gián tiếp module Schedule "${dep}".`,
          target: "client",
        });
      }
    }
    const clean = stripCommentsAndStrings(source);
    for (const re of SERVER_ONLY_TOKENS) {
      if (re.test(clean)) {
        diagnostics.push({
          id: `boundary-ui-server-sdk-${file}-${re.source}`,
          severity: "error",
          file,
          line: 1,
          message: `Ứng dụng UI không được sử dụng API chỉ dành cho server (${re.source.replace(/\\b|\\s\*\\\.|\\s\*\\\(/g, "")}).`,
          target: "client",
        });
      }
    }
  }

  // 2. Validate shared modules: cannot import UI/client/schedule modules or use env-specific SDKs
  for (const [modId, source] of Object.entries(discovery.sharedModules)) {
    const file = `${modId}.atl`;
    const deps = collectTransitiveDeps(modId);
    for (const dep of deps) {
      if (isUiModule(dep)) {
        diagnostics.push({
          id: `boundary-shared-ui-${modId}-${dep}`,
          severity: "error",
          file,
          line: 1,
          message: `Module dùng chung "${file}" không được phụ thuộc module giao diện/client "${dep}".`,
          target: "shared",
        });
      }
      if (dep.startsWith("schedule/")) {
        diagnostics.push({
          id: `boundary-shared-sched-${modId}-${dep}`,
          severity: "error",
          file,
          line: 1,
          message: `Module dùng chung "${file}" không được phụ thuộc module Schedule "${dep}".`,
          target: "shared",
        });
      }
      if (discovery.clientFiles[`${dep}.atl`] !== undefined) {
        diagnostics.push({
          id: `boundary-shared-client-${modId}-${dep}`,
          severity: "error",
          file,
          line: 1,
          message: `Module dùng chung "${file}" không được phụ thuộc module UI "${dep}".`,
          target: "shared",
        });
      }
    }
    const clean = stripCommentsAndStrings(source);
    for (const re of [...CLIENT_ONLY_TOKENS, ...SERVER_ONLY_TOKENS]) {
      if (re.test(clean)) {
        diagnostics.push({
          id: `boundary-shared-token-${modId}-${re.source}`,
          severity: "error",
          file,
          line: 1,
          message: `Module dùng chung "${file}" không được sử dụng API riêng của client hoặc server.`,
          target: "shared",
        });
      }
    }
  }

  // 3. Validate schedule scripts: cannot import UI/client modules or use client-only SDKs
  for (const sched of discovery.schedules) {
    const modId = sched.sourcePath.replace(/\.atl$/i, "");
    const deps = collectTransitiveDeps(modId);
    for (const dep of deps) {
      if (isUiModule(dep)) {
        diagnostics.push({
          id: `boundary-sched-ui-${sched.name}-${dep}`,
          severity: "error",
          file: sched.sourcePath,
          line: 1,
          message: `Schedule "${sched.sourcePath}" không được import module giao diện/client "${dep}".`,
          target: "schedule",
        });
      }
      if (discovery.clientFiles[`${dep}.atl`] !== undefined) {
        diagnostics.push({
          id: `boundary-sched-client-${sched.name}-${dep}`,
          severity: "error",
          file: sched.sourcePath,
          line: 1,
          message: `Schedule "${sched.sourcePath}" không được import module ứng dụng UI "${dep}".`,
          target: "schedule",
        });
      }
    }
    const clean = stripCommentsAndStrings(sched.source);
    for (const re of CLIENT_ONLY_TOKENS) {
      if (re.test(clean)) {
        diagnostics.push({
          id: `boundary-sched-token-${sched.name}-${re.source}`,
          severity: "error",
          file: sched.sourcePath,
          line: 1,
          message: `Schedule "${sched.sourcePath}" không được sử dụng API chỉ dành cho client.`,
          target: "schedule",
        });
      }
    }
  }

  return diagnostics;
}
