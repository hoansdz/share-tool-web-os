import type {
  BoundaryErrorCode,
  CompilerTarget,
  ScheduleDiagnostic,
  ScheduleProjectDiscovery,
} from "../contracts/types";

export type ModuleKind =
  | "client_entry"
  | "client_module"
  | "shared"
  | "schedule_entry"
  | "server_module";

interface ParsedImport {
  raw: string;
  normalized: string;
  line: number;
  column: number;
  offset: number;
  isBuiltin: boolean;
  isInvalidPath: boolean;
}

interface TokenMatch {
  token: string;
  label: string;
  line: number;
  column: number;
  offset: number;
}

const BUILTIN_PREFIXES = ["std/", "os/", "ui/", "app/"];
const UI_MODULE_PREFIX = "ui/";
const CLIENT_ONLY_MODULES = new Set([
  "app/core",
  "app/terminal",
  "os/dialog",
  "os/intent",
  "os/clipboard",
  "os/keyboard",
  "os/theme",
  "os/schedule",
  "os/db",
]);

const CLIENT_ONLY_TOKEN_SPECS: Array<{ re: RegExp; label: string }> = [
  { re: /\bScheduler\s*\./g, label: "Scheduler" },
  { re: /\bOsScheduler\s*\./g, label: "OsScheduler" },
  { re: /\bOsUi\s*\./g, label: "OsUi" },
  { re: /\bOsState\s*\./g, label: "OsState" },
  { re: /\bOsData\s*\./g, label: "OsData" },
  { re: /\bOsWindow\s*\./g, label: "OsWindow" },
  { re: /\bOsDialog\s*\./g, label: "OsDialog" },
  { re: /\bOsIntent\s*\./g, label: "OsIntent" },
  { re: /\bRender\s*\(/g, label: "Render()" },
  { re: /\bModifier\s*\(/g, label: "Modifier()" },
];

const SERVER_ONLY_TOKEN_SPECS: Array<{ re: RegExp; label: string }> = [
  { re: /\bOsTask\s*\./g, label: "OsTask" },
  { re: /\bOsTemp\s*\./g, label: "OsTemp" },
  { re: /\bOsCache\s*\./g, label: "OsCache" },
  { re: /\bOsHttp\s*\./g, label: "OsHttp" },
];

const SCHEDULE_ENTRY_ONLY_TOKEN_SPECS: Array<{ re: RegExp; label: string }> = [
  { re: /\bgetInput\s*\(/g, label: "getInput()" },
  { re: /\bsetOutput\s*\(/g, label: "setOutput()" },
];

const CLOUD_TOKEN_SPEC = { re: /\bOsCloud\s*\./g, label: "OsCloud" };

function computeLineCol(source: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < offset && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: offset - lastNewline };
}

/**
 * Strip comments (`//...`, `/*...*\/`) and string literals while preserving exact
 * character offsets and line numbers so line/column diagnostics stay accurate.
 */
function stripCommentsAndStringsPreservingOffsets(source: string): string {
  // UTF-16 units, not code points: offsets must match `source` even after an emoji.
  const chars = source.split("");
  const len = chars.length;
  let i = 0;
  while (i < len) {
    const ch = chars[i];
    const next = i + 1 < len ? chars[i + 1] : "";
    if (ch === "/" && next === "/") {
      chars[i] = " ";
      chars[i + 1] = " ";
      i += 2;
      while (i < len && chars[i] !== "\n") {
        chars[i] = " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      chars[i] = " ";
      chars[i + 1] = " ";
      i += 2;
      while (i < len) {
        if (chars[i] === "*" && i + 1 < len && chars[i + 1] === "/") {
          chars[i] = " ";
          chars[i + 1] = " ";
          i += 2;
          break;
        }
        if (chars[i] !== "\n") chars[i] = " ";
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      chars[i] = " ";
      i += 1;
      while (i < len) {
        if (chars[i] === "\\" && i + 1 < len) {
          if (chars[i] !== "\n") chars[i] = " ";
          if (chars[i + 1] !== "\n") chars[i + 1] = " ";
          i += 2;
          continue;
        }
        const cur = chars[i];
        if (cur !== "\n") chars[i] = " ";
        i += 1;
        if (cur === '"') break;
      }
      continue;
    }
    if (ch === "'") {
      chars[i] = " ";
      i += 1;
      while (i < len) {
        if (chars[i] === "\\" && i + 1 < len) {
          if (chars[i] !== "\n") chars[i] = " ";
          if (chars[i + 1] !== "\n") chars[i + 1] = " ";
          i += 2;
          continue;
        }
        const cur = chars[i];
        if (cur !== "\n") chars[i] = " ";
        i += 1;
        if (cur === "'") break;
      }
      continue;
    }
    i += 1;
  }
  return chars.join("");
}

/**
 * Extract `@import("...")` statements while ignoring comments and strings.
 */
export function extractImportsWithPositions(source: string): ParsedImport[] {
  const out: ParsedImport[] = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : "";
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len) {
        if (source[i] === "*" && i + 1 < len && source[i + 1] === "/") {
          i += 2;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      i += 1;
      while (i < len) {
        if (source[i] === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (source[i] === ch) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === "@") {
      const slice = source.slice(i);
      const m = /^@import\s*\(\s*"([^"]*)"\s*\)/.exec(slice);
      if (m) {
        const raw = m[1];
        const { line, column } = computeLineCol(source, i);
        const norm = normalizeImportPath(raw);
        out.push({
          raw,
          normalized: norm.normalized,
          line,
          column,
          offset: i,
          isBuiltin: norm.isBuiltin,
          isInvalidPath: norm.isInvalid,
        });
        i += m[0].length;
        continue;
      }
    }
    i += 1;
  }
  return out;
}

function normalizeImportPath(raw: string): {
  normalized: string;
  isBuiltin: boolean;
  isInvalid: boolean;
} {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed || trimmed.includes("\0")) {
    return { normalized: trimmed, isBuiltin: false, isInvalid: true };
  }
  if (trimmed.startsWith("/") || /^[A-Za-z]:\//.test(trimmed)) {
    return { normalized: trimmed, isBuiltin: false, isInvalid: true };
  }
  const withoutExt = trimmed.replace(/\.atl$/i, "");
  const parts = withoutExt.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      return { normalized: trimmed, isBuiltin: false, isInvalid: true };
    }
    resolved.push(part);
  }
  if (resolved.length === 0) {
    return { normalized: trimmed, isBuiltin: false, isInvalid: true };
  }
  const normalized = resolved.join("/");
  const isBuiltin = BUILTIN_PREFIXES.some((prefix) => normalized.startsWith(prefix));
  return { normalized, isBuiltin, isInvalid: false };
}

function isUiModule(id: string): boolean {
  return id.startsWith(UI_MODULE_PREFIX) || CLIENT_ONLY_MODULES.has(id);
}

function findTokenMatches(
  source: string,
  specs: Array<{ re: RegExp; label: string }>,
): TokenMatch[] {
  const clean = stripCommentsAndStringsPreservingOffsets(source);
  const matches: TokenMatch[] = [];
  for (const spec of specs) {
    spec.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = spec.re.exec(clean)) !== null) {
      const { line, column } = computeLineCol(source, m.index);
      matches.push({
        token: m[0],
        label: spec.label,
        line,
        column,
        offset: m.index,
      });
    }
  }
  return matches;
}

function kindToTarget(kind: ModuleKind): CompilerTarget {
  if (kind === "shared") return "shared";
  if (kind === "schedule_entry") return "schedule";
  if (kind === "server_module") return "server";
  return "client";
}

function makeDiag(
  code: BoundaryErrorCode,
  file: string,
  line: number,
  column: number,
  offset: number,
  message: string,
  target: CompilerTarget,
): ScheduleDiagnostic {
  return {
    id: `env-${code.toLowerCase()}-${file}-${line}-${column}-${message.slice(0, 18)}`,
    code,
    severity: "error",
    file,
    line,
    column,
    offset,
    message: `${code} — ${file}:${line}:${column}: ${message}`,
    target,
  };
}

function canImport(sourceKind: ModuleKind, targetKind: ModuleKind): boolean {
  if (targetKind === "client_entry" || targetKind === "schedule_entry") {
    return false;
  }
  switch (sourceKind) {
    case "client_entry":
    case "client_module":
      return targetKind === "client_module" || targetKind === "shared";
    case "shared":
      return targetKind === "shared";
    case "schedule_entry":
    case "server_module":
      return targetKind === "shared" || targetKind === "server_module";
  }
}

export interface ValidateBoundariesOptions {
  /** Entry file from project manifest (defaults to `main.atl`). */
  clientEntry?: string;
  /** When true, report missing local module imports as ENV005. Default true. */
  checkMissingImports?: boolean;
}

/**
 * Validate direct and transitive import boundaries between `client_entry`,
 * `client_module`, `shared`, `schedule_entry`, and `server_module`, detect
 * circular dependencies (ENV004), missing modules (ENV005), invalid paths (ENV006),
 * shared environment leaks (ENV007), and forbidden SDK usage (ENV003).
 */
export function validateScheduleBoundaries(
  discovery: ScheduleProjectDiscovery,
  options: ValidateBoundariesOptions = {},
): ScheduleDiagnostic[] {
  const diagnostics: ScheduleDiagnostic[] = [];
  const checkMissing = options.checkMissingImports ?? true;
  const clientEntryFile = (options.clientEntry ?? "main.atl").replace(/\\/g, "/").replace(/^\.\//, "");
  const clientEntryId = clientEntryFile.replace(/\.atl$/i, "");

  const modules = new Map<
    string,
    { id: string; file: string; kind: ModuleKind; source: string; imports: ParsedImport[] }
  >();

  for (const [file, source] of Object.entries(discovery.clientFiles)) {
    const normFile = file.replace(/\\/g, "/").replace(/^\.\//, "");
    const modId = normFile.replace(/\.atl$/i, "");
    const kind: ModuleKind =
      modId === clientEntryId || normFile === clientEntryFile ? "client_entry" : "client_module";
    modules.set(modId, {
      id: modId,
      file: normFile,
      kind,
      source,
      imports: extractImportsWithPositions(source),
    });
  }

  for (const [modId, source] of Object.entries(discovery.sharedModules)) {
    modules.set(modId, {
      id: modId,
      file: `${modId}.atl`,
      kind: "shared",
      source,
      imports: extractImportsWithPositions(source),
    });
  }

  for (const [modId, source] of Object.entries(discovery.serverModules ?? {})) {
    modules.set(modId, {
      id: modId,
      file: `${modId}.atl`,
      kind: "server_module",
      source,
      imports: extractImportsWithPositions(source),
    });
  }

  for (const sched of discovery.schedules) {
    const modId = sched.sourcePath.replace(/\.atl$/i, "");
    modules.set(modId, {
      id: modId,
      file: sched.sourcePath,
      kind: "schedule_entry",
      source: sched.source,
      imports: extractImportsWithPositions(sched.source),
    });
  }

  // 1. Validate direct imports and SDK usage for every module
  for (const mod of modules.values()) {
    const target = kindToTarget(mod.kind);

    for (const imp of mod.imports) {
      if (imp.isInvalidPath) {
        diagnostics.push(
          makeDiag(
            "ENV006",
            mod.file,
            imp.line,
            imp.column,
            imp.offset,
            `Đường dẫn import không hợp lệ "${imp.raw}". Không cho phép đường dẫn tuyệt đối hoặc vượt ra ngoài thư mục dự án.`,
            target,
          ),
        );
        continue;
      }

      if (imp.isBuiltin) {
        if (isUiModule(imp.normalized)) {
          if (mod.kind === "shared") {
            diagnostics.push(
              makeDiag(
                "ENV007",
                mod.file,
                imp.line,
                imp.column,
                imp.offset,
                `Shared module "${mod.file}" không được phụ thuộc module giao diện/client "${imp.normalized}".`,
                target,
              ),
            );
          } else if (mod.kind === "schedule_entry" || mod.kind === "server_module") {
            diagnostics.push(
              makeDiag(
                "ENV001",
                mod.file,
                imp.line,
                imp.column,
                imp.offset,
                `Server/Schedule không được import module giao diện/client "${imp.normalized}".`,
                target,
              ),
            );
          }
        }
        continue;
      }

      const depMod = modules.get(imp.normalized);
      if (!depMod) {
        if (imp.normalized.startsWith("schedule/libs/")) {
          if (mod.kind === "client_entry" || mod.kind === "client_module") {
            diagnostics.push(
              makeDiag(
                "ENV001",
                mod.file,
                imp.line,
                imp.column,
                imp.offset,
                `Client không được import server module "${imp.normalized}".`,
                target,
              ),
            );
            continue;
          }
          if (mod.kind === "shared") {
            diagnostics.push(
              makeDiag(
                "ENV007",
                mod.file,
                imp.line,
                imp.column,
                imp.offset,
                `Shared module không được import server module "${imp.normalized}".`,
                target,
              ),
            );
            continue;
          }
        } else if (imp.normalized.startsWith("schedule/")) {
          const schedName = imp.normalized.slice("schedule/".length);
          if (mod.kind === "shared") {
            diagnostics.push(
              makeDiag(
                "ENV007",
                mod.file,
                imp.line,
                imp.column,
                imp.offset,
                `Shared module không được import Schedule "${imp.normalized}".`,
                target,
              ),
            );
            continue;
          }
          diagnostics.push(
            makeDiag(
              mod.kind === "client_entry" || mod.kind === "client_module" ? "ENV001" : "ENV002",
              mod.file,
              imp.line,
              imp.column,
              imp.offset,
              `Không được import Schedule entry "${imp.normalized}". Dùng Scheduler.${schedName}() từ Client.`,
              target,
            ),
          );
          continue;
        }
        if (checkMissing) {
          diagnostics.push(
            makeDiag(
              "ENV005",
              mod.file,
              imp.line,
              imp.column,
              imp.offset,
              `Không tìm thấy module "${imp.normalized}" trong dự án.`,
              target,
            ),
          );
        }
        continue;
      }

      if (depMod.kind === "schedule_entry") {
        const schedName = depMod.id.slice("schedule/".length);
        if (mod.kind === "client_entry" || mod.kind === "client_module") {
          diagnostics.push(
            makeDiag(
              "ENV001",
              mod.file,
              imp.line,
              imp.column,
              imp.offset,
              `Client không được import server module "${imp.normalized}". Dùng Scheduler.${schedName}() thay thế.`,
              target,
            ),
          );
        } else if (mod.kind === "shared") {
          diagnostics.push(
            makeDiag(
              "ENV007",
              mod.file,
              imp.line,
              imp.column,
              imp.offset,
              `Shared module không được phụ thuộc Schedule entry "${imp.normalized}".`,
              target,
            ),
          );
        } else {
          diagnostics.push(
            makeDiag(
              "ENV002",
              mod.file,
              imp.line,
              imp.column,
              imp.offset,
              `Không được import trực tiếp entry point "${imp.normalized}". Hãy tách logic dùng chung sang schedule/libs/.`,
              target,
            ),
          );
        }
        continue;
      }

      if (depMod.kind === "client_entry") {
        diagnostics.push(
          makeDiag(
            mod.kind === "shared" ? "ENV007" : "ENV002",
            mod.file,
            imp.line,
            imp.column,
            imp.offset,
            `Không được import client entry point "${imp.normalized}".`,
            target,
          ),
        );
        continue;
      }

      if (!canImport(mod.kind, depMod.kind)) {
        if (mod.kind === "shared") {
          diagnostics.push(
            makeDiag(
              "ENV007",
              mod.file,
              imp.line,
              imp.column,
              imp.offset,
              `Shared module "${mod.file}" không được phụ thuộc module riêng của môi trường "${imp.normalized}".`,
              target,
            ),
          );
        } else {
          diagnostics.push(
            makeDiag(
              "ENV001",
              mod.file,
              imp.line,
              imp.column,
              imp.offset,
              `Module "${mod.file}" (${mod.kind}) không được import "${imp.normalized}" (${depMod.kind}).`,
              target,
            ),
          );
        }
      }
    }

    // 2. SDK usage validation per environment
    if (mod.kind === "client_entry" || mod.kind === "client_module") {
      for (const hit of findTokenMatches(mod.source, [
        ...SERVER_ONLY_TOKEN_SPECS,
        ...SCHEDULE_ENTRY_ONLY_TOKEN_SPECS,
      ])) {
        diagnostics.push(
          makeDiag(
            "ENV003",
            mod.file,
            hit.line,
            hit.column,
            hit.offset,
            `Client không được sử dụng API chỉ dành cho server (${hit.label}).`,
            target,
          ),
        );
      }
    } else if (mod.kind === "shared") {
      for (const hit of findTokenMatches(mod.source, [
        ...CLIENT_ONLY_TOKEN_SPECS,
        ...SERVER_ONLY_TOKEN_SPECS,
        ...SCHEDULE_ENTRY_ONLY_TOKEN_SPECS,
        CLOUD_TOKEN_SPEC,
      ])) {
        diagnostics.push(
          makeDiag(
            "ENV003",
            mod.file,
            hit.line,
            hit.column,
            hit.offset,
            `Shared module không được sử dụng API riêng của môi trường (${hit.label}).`,
            target,
          ),
        );
      }
    } else if (mod.kind === "schedule_entry") {
      for (const hit of findTokenMatches(mod.source, CLIENT_ONLY_TOKEN_SPECS)) {
        diagnostics.push(
          makeDiag(
            "ENV003",
            mod.file,
            hit.line,
            hit.column,
            hit.offset,
            `Schedule không được sử dụng API chỉ dành cho client (${hit.label}).`,
            target,
          ),
        );
      }
    } else if (mod.kind === "server_module") {
      for (const hit of findTokenMatches(mod.source, [
        ...CLIENT_ONLY_TOKEN_SPECS,
        ...SCHEDULE_ENTRY_ONLY_TOKEN_SPECS,
      ])) {
        diagnostics.push(
          makeDiag(
            "ENV003",
            mod.file,
            hit.line,
            hit.column,
            hit.offset,
            `Server module không được sử dụng API không thuộc môi trường libs (${hit.label}).`,
            target,
          ),
        );
      }
    }
  }

  // 2. Transitive dependency validation for client, schedule, and server modules
  const collectTransitiveDeps = (startId: string): Array<{ dep: string; via: ParsedImport }> => {
    const startMod = modules.get(startId);
    if (!startMod) return [];
    const visited = new Set<string>([startId]);
    const out: Array<{ dep: string; via: ParsedImport }> = [];
    const queue: Array<{ modId: string; rootImp: ParsedImport }> = startMod.imports.map((imp) => ({
      modId: imp.normalized,
      rootImp: imp,
    }));
    while (queue.length > 0) {
      const item = queue.shift()!;
      if (visited.has(item.modId)) continue;
      visited.add(item.modId);
      const nextMod = modules.get(item.modId);
      if (!nextMod) continue;
      for (const nextImp of nextMod.imports) {
        if (nextImp.isInvalidPath) continue;
        if (!visited.has(nextImp.normalized)) {
          out.push({ dep: nextImp.normalized, via: item.rootImp });
          queue.push({ modId: nextImp.normalized, rootImp: item.rootImp });
        }
      }
    }
    return out;
  };

  for (const mod of modules.values()) {
    const target = kindToTarget(mod.kind);
    const transitive = collectTransitiveDeps(mod.id);
    for (const { dep, via } of transitive) {
      if ((mod.kind === "schedule_entry" || mod.kind === "server_module") && isUiModule(dep)) {
        diagnostics.push(
          makeDiag(
            "ENV001",
            mod.file,
            via.line,
            via.column,
            via.offset,
            `Schedule/Server "${mod.file}" phụ thuộc gián tiếp vào module giao diện/client "${dep}" qua "${via.normalized}".`,
            target,
          ),
        );
      } else if (
        (mod.kind === "client_entry" || mod.kind === "client_module") &&
        (dep.startsWith("schedule/") || modules.get(dep)?.kind === "server_module" || modules.get(dep)?.kind === "schedule_entry")
      ) {
        diagnostics.push(
          makeDiag(
            "ENV001",
            mod.file,
            via.line,
            via.column,
            via.offset,
            `Client "${mod.file}" phụ thuộc gián tiếp vào module server/schedule "${dep}" qua "${via.normalized}".`,
            target,
          ),
        );
      }
    }
  }

  // 3. Circular dependency detection (ENV004)
  const visited = new Set<string>();
  const onStack = new Set<string>();
  const reportedCycles = new Set<string>();

  const dfs = (modId: string, stack: string[]) => {
    visited.add(modId);
    onStack.add(modId);
    const mod = modules.get(modId);
    if (mod) {
      for (const imp of mod.imports) {
        if (imp.isBuiltin || imp.isInvalidPath) continue;
        if (!modules.has(imp.normalized)) continue;
        if (!visited.has(imp.normalized)) {
          dfs(imp.normalized, [...stack, imp.normalized]);
        } else if (onStack.has(imp.normalized)) {
          const cycleStart = stack.indexOf(imp.normalized);
          const cycle = [...stack.slice(cycleStart), imp.normalized];
          const key = cycle.slice().sort().join("->");
          if (!reportedCycles.has(key)) {
            reportedCycles.add(key);
            diagnostics.push(
              makeDiag(
                "ENV004",
                mod.file,
                imp.line,
                imp.column,
                imp.offset,
                `Phát hiện phụ thuộc vòng tròn (circular dependency): ${cycle.join(" -> ")}.`,
                kindToTarget(mod.kind),
              ),
            );
          }
        }
      }
    }
    onStack.delete(modId);
  };

  for (const modId of [...modules.keys()].sort((a, b) => a.localeCompare(b))) {
    if (!visited.has(modId)) {
      dfs(modId, [modId]);
    }
  }

  return diagnostics;
}
