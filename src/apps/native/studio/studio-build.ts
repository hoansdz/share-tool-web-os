const UTF8_ENCODER = new TextEncoder();

export interface CompactBuildResult {
  files: Record<string, string>;
  rawBytes: number;
  compactBytes: number;
  savedBytes: number;
}

/**
 * Safely strips single-line (`//`) and block (`/* ... *\/`) comments and trims
 * redundant blank lines/trailing spaces while preserving string literals, escapes,
 * and newlines required by Autolang's semicolon-optional syntax.
 */
export function compactAutolangSource(source: string): string {
  const input = source.replace(/\r\n/g, "\n");
  let out = "";
  let i = 0;
  let quote: '"' | "'" | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += "\n";
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 2;
        continue;
      }
      if (ch === "\n") {
        out += "\n";
      }
      i += 1;
      continue;
    }

    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 2;
      continue;
    }

    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .filter((line) => line.trim().length > 0)
    .join("\n")
    .concat("\n");
}

function byteSize(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

/**
 * Compacts project files in memory without renaming identifiers or altering paths,
 * so serialization keys, UI bindings, and Schedule targets remain intact.
 */
export function compactProjectFiles(files: Record<string, string>): CompactBuildResult {
  const out: Record<string, string> = {};
  let rawBytes = 0;
  let compactBytes = 0;

  for (const [relPath, content] of Object.entries(files)) {
    const normalized = content.replace(/\r\n/g, "\n");
    rawBytes += byteSize(normalized);

    let result = normalized;
    if (/\.atl$/i.test(relPath)) {
      result = compactAutolangSource(normalized);
    } else if (/\.json$/i.test(relPath)) {
      try {
        result = JSON.stringify(JSON.parse(normalized));
      } catch {
        result = normalized;
      }
    }

    out[relPath] = result;
    compactBytes += byteSize(result);
  }

  return {
    files: out,
    rawBytes,
    compactBytes,
    savedBytes: Math.max(0, rawBytes - compactBytes),
  };
}
