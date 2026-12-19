import { AUTOLANG_OS_API_SOURCE } from "../../../../api/autolang-os-api";
import { OS_SDK_SOURCE } from "../../../../api/os-sdk";

/**
 * Extract a top-level block starting with `header` up to its matching closing brace.
 * Throws if missing so drift between `src/runtime/api` and module definitions fails loudly.
 */
export function sliceBlock(source: string, header: string): string {
  const idx = source.indexOf(header);
  if (idx < 0) {
    throw new Error(`Autolang SDK slice missing block: ${header}`);
  }
  const openBrace = source.indexOf("{", idx);
  if (openBrace < 0) {
    throw new Error(`Autolang SDK slice missing '{' for: ${header}`);
  }
  let depth = 0;
  for (let i = openBrace; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        // Include preceding @no_constructor if present
        const prefix = source.slice(Math.max(0, idx - 24), idx);
        const start = prefix.includes("@no_constructor")
          ? idx - prefix.length + prefix.lastIndexOf("@no_constructor")
          : idx;
        return source.slice(start, i + 1).trim();
      }
    }
  }
  throw new Error(`Autolang SDK slice unclosed block: ${header}`);
}

/** Extract one or more single-line declarations (DTO classes or `@native` lines). */
export function sliceLine(source: string, prefix: string): string {
  const lines = source.split(/\r?\n/);
  const idx = lines.findIndex((line) => line.startsWith(prefix));
  if (idx < 0) {
    throw new Error(`Autolang SDK slice missing line: ${prefix}`);
  }
  // If previous line is @native(...), include it
  if (idx > 0 && lines[idx - 1].trim().startsWith("@native(")) {
    return `${lines[idx - 1].trim()}\n${lines[idx].trim()}`;
  }
  return lines[idx].trim();
}

/** Extract a `@native(...)` declaration (matching either native key or Autolang function name). */
export function sliceNative(nativeName: string, from: string = AUTOLANG_OS_API_SOURCE): string {
  const marker = `@native("${nativeName}")`;
  let idx = from.indexOf(marker);
  if (idx < 0) {
    const funMarker = `fun ${nativeName}(`;
    const funIdx = from.indexOf(funMarker);
    if (funIdx >= 0) {
      const prevLineStart = from.lastIndexOf("\n", Math.max(0, funIdx - 2));
      const before = from.slice(Math.max(0, prevLineStart - 120), funIdx);
      const natIdx = before.lastIndexOf("@native(");
      if (natIdx >= 0) {
        idx = Math.max(0, prevLineStart - 120) + natIdx;
      }
    }
  }
  if (idx < 0) {
    if (from !== OS_SDK_SOURCE) return sliceNative(nativeName, OS_SDK_SOURCE);
    throw new Error(`Autolang SDK slice missing native: ${nativeName}`);
  }
  const rest = from.slice(idx);
  const lines = rest.split(/\r?\n/);
  return `${lines[0].trim()}\n${lines[1].trim()}`;
}

export function sliceOsClass(className: string): string {
  return sliceBlock(AUTOLANG_OS_API_SOURCE, `class ${className} {`);
}

export function sliceEnum(enumName: string): string {
  return sliceBlock(AUTOLANG_OS_API_SOURCE, `enum ${enumName} {`);
}

export function sliceFun(funName: string): string {
  return sliceBlock(AUTOLANG_OS_API_SOURCE, `fun ${funName}(`);
}

export function sliceDto(className: string): string {
  return sliceLine(AUTOLANG_OS_API_SOURCE, `class ${className}(`);
}

export function joinParts(...parts: string[]): string {
  return parts.filter((p) => p.trim() !== "").join("\n\n");
}
