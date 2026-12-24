import { iconConstant, ICON_NAMES, isIconName } from "@/runtime/contracts/icon-names";
import { matchingClose } from "./autolang-analysis-shadow";
import { maskAutolangSource } from "./autolang-source-mask";
import { closestName } from "./autolang-undeclared";
import type { ProjectDiagnostic } from "./templates";

interface IconParameter {
  index: number;
  name: string;
}

interface Argument {
  start: number;
  end: number;
}

/** Comma-separated parts between two brackets, ignoring commas inside nested brackets. */
function splitArguments(code: string, start: number, end: number): Argument[] {
  const parts: Argument[] = [];
  let depth = 0;
  let from = start;
  for (let i = start; i < end; i += 1) {
    const char = code[i];
    if (char === "(" || char === "[" || char === "{") depth += 1;
    else if (char === ")" || char === "]" || char === "}") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push({ start: from, end: i });
      from = i + 1;
    }
  }
  parts.push({ start: from, end });
  return parts;
}

/** Widgets that take an icon name, read from the SDK so a new widget is covered by itself. */
function iconWidgets(libraries: readonly string[]): Map<string, IconParameter> {
  const widgets = new Map<string, IconParameter>();
  for (const source of libraries) {
    const { code } = maskAutolangSource(source);
    for (const match of code.matchAll(/\bfun\s+([A-Z]\w*)\s*\(/g)) {
      const open = match.index + match[0].length - 1;
      const close = matchingClose(code, open);
      if (close < 0) continue;
      const wanted = match[1] === "Icon" ? "name" : "icon";
      const index = splitArguments(code, open + 1, close).findIndex((part) =>
        new RegExp(`^\\s*${wanted}\\s*:\\s*String\\b`).test(code.slice(part.start, part.end)),
      );
      if (index >= 0) widgets.set(match[1], { index, name: wanted });
    }
  }
  return widgets;
}

let cachedLibraries: readonly string[] | null = null;
let cachedWidgets = new Map<string, IconParameter>();

/**
 * An unknown icon name draws nothing, so a mistyped one leaves an empty space and no message.
 * Report names written directly in the call; names computed at run time cannot be checked.
 */
export function findUnknownIcons(
  files: Record<string, string>,
  libraries: readonly string[],
): ProjectDiagnostic[] {
  if (cachedLibraries !== libraries) {
    cachedLibraries = libraries;
    cachedWidgets = iconWidgets(libraries);
  }
  const masked = Object.entries(files)
    .filter(([file]) => file.toLowerCase().endsWith(".atl"))
    .map(([file, source]) => ({ file, source, code: maskAutolangSource(source).code }));
  // A project function with the same name is not the SDK widget.
  const own = new Set(masked.flatMap(({ code }) => [...code.matchAll(/\b(?:fun|class)\s+(\w+)/g)].map((m) => m[1])));

  const diagnostics: ProjectDiagnostic[] = [];
  for (const { file, source, code } of masked) {
    for (const match of code.matchAll(/(?<![.\w])([A-Z]\w*)\s*\(/g)) {
      const parameter = cachedWidgets.get(match[1]);
      if (!parameter || own.has(match[1])) continue;
      const open = match.index + match[0].length - 1;
      const close = matchingClose(code, open);
      if (close < 0) continue;
      const parts = splitArguments(code, open + 1, close);
      const isNamed = (part: Argument) => /^\s*\w+\s*=(?!=)/.test(code.slice(part.start, part.end));
      const named = parts.find((part) =>
        new RegExp(`^\\s*${parameter.name}\\s*=(?!=)`).test(code.slice(part.start, part.end)),
      );
      const positional = parts[parameter.index];
      const part = named ?? (positional && !isNamed(positional) ? positional : undefined);
      if (!part) continue;
      const text = source.slice(part.start, part.end);
      const literal = /^((?:\s*\w+\s*=)?\s*)"([^"\\$\n]*)"\s*$/.exec(text);
      if (!literal) continue;
      const name = literal[2];
      if (name === "" || isIconName(name.trim().toLowerCase())) continue;

      const offset = part.start + literal[1].length;
      const before = source.slice(0, offset).split("\n");
      const column = before[before.length - 1].length + 1;
      const suggestion = closestName(name, ICON_NAMES);
      diagnostics.push({
        id: `atl-error-icon-${file}-${before.length}-${column}`,
        source: "autolang-compiler",
        code: "UNKNOWN_ICON",
        severity: "error",
        file,
        line: before.length,
        column,
        endLine: before.length,
        endColumn: column + name.length + 2,
        message:
          `Không có icon "${name}", nên chỗ này sẽ để trống. ` +
          (suggestion
            ? `Có phải bạn muốn dùng Icons.${iconConstant(suggestion)}?`
            : "Gõ Icons. để xem các icon có sẵn."),
      });
    }
  }
  return diagnostics;
}
