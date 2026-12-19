import { joinPath } from "@/lib/path";
import type { ProjectDiagnostic } from "./templates";

/**
 * Parses a runtime error message from a running Autolang/QuickJS app into a
 * structured diagnostic so App Studio can highlight the exact line in red and
 * jump straight to it.
 */
export function parseRuntimeErrorDiagnostic(
  errorMessage: string,
  context: {
    appId?: string | null;
    appDir?: string | null;
    appEntry?: string | null;
  },
): ProjectDiagnostic {
  const message = errorMessage.trim();
  const patterns: RegExp[] = [
    /([^\s:()]+\.(?:atl|js|json)):(\d+)(?::(\d+))?/i,
    /([^\s:()]+\.(?:atl|js|json))\((\d+)(?:,\s*(\d+))?\)/i,
    /(?:line|dòng)\s+(\d+)(?:[,:\s]+(?:col|column|cột)\s+(\d+))?/i,
  ];

  let fileRef: string | undefined;
  let line: number | undefined;
  let column: number | undefined;

  for (let i = 0; i < patterns.length; i += 1) {
    const match = patterns[i].exec(message);
    if (!match) continue;
    if (i < 2) {
      fileRef = match[1];
      line = Number.parseInt(match[2], 10);
      column = match[3] ? Number.parseInt(match[3], 10) : undefined;
    } else {
      line = Number.parseInt(match[1], 10);
      column = match[2] ? Number.parseInt(match[2], 10) : undefined;
    }
    break;
  }

  const resolvedFile = fileRef
    ? context.appDir && !fileRef.startsWith("/")
      ? joinPath(context.appDir, fileRef)
      : fileRef
    : context.appDir && context.appEntry
      ? joinPath(context.appDir, context.appEntry)
      : context.appId ?? "runtime";

  return {
    id: "runtime-err",
    severity: "error",
    file: resolvedFile,
    ...(line !== undefined && Number.isFinite(line) ? { line } : {}),
    ...(column !== undefined && Number.isFinite(column) ? { column } : {}),
    message,
  };
}
