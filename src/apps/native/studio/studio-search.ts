import { osFs } from "@/lib/os-fs";
import { basename, isInside, joinPath } from "@/lib/path";
import { foldSearchText } from "@/lib/search-text";
import { isTextFile } from "@/runtime/shell/file-associations";

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  useRegex?: boolean;
}

export interface TextMatch {
  start: number;
  end: number;
  line: number;
  column: number;
  lineText: string;
  matchInLineStart: number;
  matchInLineEnd: number;
}

export interface FileSearchMatches {
  matches: TextMatch[];
  error: string | null;
  truncated: boolean;
}

export interface WorkspaceFileResult {
  path: string;
  relativePath: string;
  name: string;
  matches: TextMatch[];
  truncated: boolean;
}

export interface WorkspaceSearchResult {
  files: WorkspaceFileResult[];
  totalMatches: number;
  scannedFiles: number;
  /** Files left out because they exceed the size limit. */
  skippedLargeFiles: number;
  truncated: boolean;
  error: string | null;
}

export interface WorkspaceSearchParams {
  rootDir: string;
  query: string;
  options?: SearchOptions;
  includePattern?: string;
  excludePattern?: string;
  getDraftText?: (path: string) => string | undefined;
  fs?: Pick<typeof osFs, "list" | "stat" | "readText">;
  maxFiles?: number;
  maxTotalMatches?: number;
  maxMatchesPerFile?: number;
  maxFileBytes?: number;
}

const DEFAULT_MAX_LOCAL_MATCHES = 2000;
const DEFAULT_MAX_WORKSPACE_FILES = 500;
const DEFAULT_MAX_WORKSPACE_MATCHES = 1500;
const DEFAULT_MAX_MATCHES_PER_FILE = 200;
const DEFAULT_MAX_FILE_BYTES = 512 * 1024;
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR_RE.test(ch);
}

export function buildSearchRegex(
  query: string,
  options: SearchOptions = {},
): { regex: RegExp | null; error: string | null } {
  if (!query) return { regex: null, error: null };
  const source = options.useRegex ? query : escapeRegExp(query);
  // "m": ^ and $ mean line start and end, as in every code editor.
  const flags = options.caseSensitive ? "gm" : "gim";
  try {
    return { regex: new RegExp(source, flags), error: null };
  } catch {
    return { regex: null, error: "Biểu thức chính quy không hợp lệ" };
  }
}

export function findMatchesInText(
  text: string,
  query: string,
  options: SearchOptions = {},
  maxMatches = DEFAULT_MAX_LOCAL_MATCHES,
): FileSearchMatches {
  if (!query) return { matches: [], error: null, truncated: false };
  const { regex, error } = buildSearchRegex(query, options);
  if (error || !regex) return { matches: [], error, truncated: false };

  const matches: TextMatch[] = [];
  let truncated = false;

  // Track line start incrementally so line/column calculation stays O(N) on large files.
  let currentLine = 1;
  let currentLineStart = 0;
  let scanCursor = 0;

  const advanceTo = (offset: number) => {
    while (scanCursor < offset) {
      const nl = text.indexOf("\n", scanCursor);
      if (nl < 0 || nl >= offset) {
        scanCursor = offset;
        break;
      }
      currentLine += 1;
      currentLineStart = nl + 1;
      scanCursor = nl + 1;
    }
  };

  const wholeWord = Boolean(options.wholeWord);
  let execMatch: RegExpExecArray | null;
  while ((execMatch = regex.exec(text)) !== null) {
    const raw = execMatch[0];
    const start = execMatch.index;
    const end = start + raw.length;

    if (raw.length === 0) {
      if (regex.lastIndex >= text.length) break;
      regex.lastIndex += 1;
      continue;
    }

    if (wholeWord && (isWordChar(text[start - 1]) || isWordChar(text[end]))) {
      continue;
    }

    if (matches.length >= maxMatches) {
      truncated = true;
      break;
    }

    advanceTo(start);
    let lineEnd = text.indexOf("\n", currentLineStart);
    if (lineEnd < 0) lineEnd = text.length;
    if (lineEnd > currentLineStart && text.charCodeAt(lineEnd - 1) === 13) {
      lineEnd -= 1;
    }

    const lineText = text.slice(currentLineStart, lineEnd);
    const column = start - currentLineStart + 1;
    const matchInLineStart = start - currentLineStart;
    const matchInLineEnd = Math.min(lineText.length, end - currentLineStart);

    matches.push({
      start,
      end,
      line: currentLine,
      column,
      lineText,
      matchInLineStart,
      matchInLineEnd,
    });
  }

  return { matches, error: null, truncated };
}

/** Expand `$1`, `$&`, `$<name>`... the way String.replace does. */
function expandTemplate(match: RegExpExecArray, replacement: string): string {
  return replacement.replace(/\$(?:([$&`'])|(\d{1,2})|<([^>]*)>)/g, (token, symbol, digits, name) => {
    if (symbol === "$") return "$";
    if (symbol === "&") return match[0];
    if (symbol === "`") return match.input.slice(0, match.index);
    if (symbol === "'") return match.input.slice(match.index + match[0].length);
    if (digits !== undefined) {
      const groups = match.length - 1;
      const whole = Number(digits);
      if (whole >= 1 && whole <= groups) return match[whole] ?? "";
      const first = Number(digits[0]);
      if (digits.length === 2 && first >= 1 && first <= groups) return `${match[first] ?? ""}${digits[1]}`;
      return token;
    }
    return match.groups ? (match.groups[name] ?? "") : token;
  });
}

/**
 * Text to insert for the match starting at `start`; null when nothing matches there. The pattern runs
 * on the whole text, not on the matched slice, so lookarounds, `^` and `\b` see their surroundings.
 */
function replacementAt(text: string, start: number, sticky: RegExp | null, replacement: string): string | null {
  if (!sticky) return replacement;
  sticky.lastIndex = start;
  const match = sticky.exec(text);
  return match ? expandTemplate(match, replacement) : null;
}

function buildStickyRegex(query: string, options: SearchOptions): RegExp | null {
  if (!options.useRegex) return null;
  const { regex } = buildSearchRegex(query, options);
  return regex ? new RegExp(regex.source, regex.flags.replace("g", "y")) : null;
}

export function replaceMatchAt(
  text: string,
  match: Pick<TextMatch, "start" | "end">,
  query: string,
  replacement: string,
  options: SearchOptions = {},
): string {
  const inserted = replacementAt(text, match.start, buildStickyRegex(query, options), replacement);
  if (inserted === null) return text;
  return `${text.slice(0, match.start)}${inserted}${text.slice(match.end)}`;
}

export function replaceAllMatchesInText(
  text: string,
  query: string,
  replacement: string,
  options: SearchOptions = {},
): { nextText: string; count: number; error: string | null } {
  const { matches, error } = findMatchesInText(text, query, options, Number.MAX_SAFE_INTEGER);
  if (error) return { nextText: text, count: 0, error };

  const sticky = buildStickyRegex(query, options);
  let cursor = 0;
  let count = 0;
  const chunks: string[] = [];
  for (const m of matches) {
    const inserted = replacementAt(text, m.start, sticky, replacement);
    if (inserted === null) continue;
    chunks.push(text.slice(cursor, m.start), inserted);
    cursor = m.end;
    count += 1;
  }
  chunks.push(text.slice(cursor));
  return { nextText: chunks.join(""), count, error: null };
}

function globToRegExp(glob: string): RegExp {
  const normalized = glob.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const toPattern = (piece: string) =>
    piece
      .split("*")
      .map((segment) => segment.split("?").map(escapeRegExp).join("[^/]"))
      .join(".*");
  // "**/" also stands for no folder at all, so "**/main.atl" finds a file at the root.
  const pattern = normalized.split("**/").map(toPattern).join("(?:.*/)?");
  // Match either full relative path or basename when pattern has no slash.
  if (!normalized.includes("/")) {
    return new RegExp(`(^|/)${pattern}$`, "i");
  }
  return new RegExp(`^${pattern}(/.*)?$`, "i");
}

function parseFilterList(raw?: string): RegExp[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      if (!item.includes("*") && !item.includes("?")) {
        return new RegExp(escapeRegExp(item.replace(/\\/g, "/")), "i");
      }
      return globToRegExp(item);
    });
}

export function matchesFileFilter(
  relativePath: string,
  includePattern?: string,
  excludePattern?: string,
): boolean {
  const cleanRel = relativePath.replace(/^\/+/, "");
  const includes = parseFilterList(includePattern);
  const excludes = parseFilterList(excludePattern);

  if (includes.length > 0 && !includes.some((re) => re.test(cleanRel))) {
    return false;
  }
  if (excludes.some((re) => re.test(cleanRel))) {
    return false;
  }
  return true;
}

export function toRelativePath(filePath: string, rootDir: string): string {
  if (filePath === rootDir) return basename(filePath);
  if (isInside(filePath, rootDir)) {
    const prefix = rootDir.endsWith("/") ? rootDir : `${rootDir}/`;
    if (filePath.startsWith(prefix)) return filePath.slice(prefix.length);
  }
  return filePath;
}

export async function collectWorkspaceFiles(
  rootDir: string,
  options?: {
    maxFiles?: number;
    textOnly?: boolean;
    accept?(path: string): boolean;
    fs?: Pick<typeof osFs, "list">;
  },
): Promise<string[]> {
  const maxFiles = options?.maxFiles ?? DEFAULT_MAX_WORKSPACE_FILES;
  const textOnly = options?.textOnly ?? false;
  const fs = options?.fs ?? osFs;
  const files: string[] = [];
  const queue: string[] = [rootDir];

  while (queue.length > 0 && files.length < maxFiles) {
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await fs.list(dir);
    } catch {
      continue;
    }
    entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, "vi");
    });
    for (const entry of entries) {
      if (entry.kind === "dir") {
        queue.push(entry.path);
      } else {
        if (textOnly && !isTextFile(entry.path)) continue;
        if (options?.accept && !options.accept(entry.path)) continue;
        files.push(entry.path);
        if (files.length >= maxFiles) break;
      }
    }
  }

  return files;
}

export async function searchWorkspace(params: WorkspaceSearchParams): Promise<WorkspaceSearchResult> {
  const {
    rootDir,
    query,
    options = {},
    includePattern,
    excludePattern,
    getDraftText,
    fs = osFs,
    maxFiles = DEFAULT_MAX_WORKSPACE_FILES,
    maxTotalMatches = DEFAULT_MAX_WORKSPACE_MATCHES,
    maxMatchesPerFile = DEFAULT_MAX_MATCHES_PER_FILE,
    maxFileBytes = DEFAULT_MAX_FILE_BYTES,
  } = params;

  if (!query) {
    return { files: [], totalMatches: 0, scannedFiles: 0, skippedLargeFiles: 0, truncated: false, error: null };
  }

  const { error } = buildSearchRegex(query, options);
  if (error) {
    return { files: [], totalMatches: 0, scannedFiles: 0, skippedLargeFiles: 0, truncated: false, error };
  }

  // Filter while walking, so the file limit counts only files the user asked for.
  const filePaths = await collectWorkspaceFiles(rootDir, {
    maxFiles: maxFiles + 1,
    textOnly: true,
    accept: (path) => matchesFileFilter(toRelativePath(path, rootDir), includePattern, excludePattern),
    fs,
  });
  const results: WorkspaceFileResult[] = [];
  let totalMatches = 0;
  let scannedFiles = 0;
  let skippedLargeFiles = 0;
  let truncated = filePaths.length > maxFiles;

  for (const filePath of filePaths.slice(0, maxFiles)) {
    const relativePath = toRelativePath(filePath, rootDir);

    let text = getDraftText?.(filePath);
    if (text === undefined) {
      try {
        const stat = await fs.stat(filePath);
        if (!stat || stat.kind !== "file") continue;
        if (stat.size > maxFileBytes) {
          skippedLargeFiles += 1;
          continue;
        }
        text = await fs.readText(filePath);
      } catch {
        continue;
      }
    }

    scannedFiles += 1;
    const remainingBudget = Math.max(1, maxTotalMatches - totalMatches);
    const limit = Math.min(maxMatchesPerFile, remainingBudget);
    const found = findMatchesInText(text, query, options, limit);
    if (found.matches.length > 0) {
      results.push({
        path: filePath,
        relativePath,
        name: basename(filePath),
        matches: found.matches,
        truncated: found.truncated,
      });
      totalMatches += found.matches.length;
    }

    if (totalMatches >= maxTotalMatches) {
      truncated = true;
      break;
    }
  }

  return {
    files: results,
    totalMatches,
    scannedFiles,
    skippedLargeFiles,
    truncated,
    error: null,
  };
}

/** Match score for Quick Open file finder; null when query characters are absent. */
export function scoreFileQuickOpen(relativePath: string, query: string): number | null {
  const cleanQuery = foldSearchText(query.trim());
  if (!cleanQuery) return 0;
  const target = foldSearchText(relativePath);
  const name = basename(target);

  if (name === cleanQuery) return 1000;
  if (name.startsWith(cleanQuery)) return 800 - name.length;
  const nameIdx = name.indexOf(cleanQuery);
  if (nameIdx >= 0) return 600 - nameIdx * 2 - name.length;
  const pathIdx = target.indexOf(cleanQuery);
  if (pathIdx >= 0) return 400 - pathIdx - target.length;

  // Fallback subsequence match across path characters.
  let qi = 0;
  let gapPenalty = 0;
  let lastMatch = -1;
  for (let i = 0; i < target.length && qi < cleanQuery.length; i += 1) {
    if (target[i] === cleanQuery[qi]) {
      if (lastMatch >= 0) gapPenalty += i - lastMatch - 1;
      lastMatch = i;
      qi += 1;
    }
  }
  if (qi < cleanQuery.length) return null;
  return Math.max(1, 200 - gapPenalty - target.length);
}

export function buildQuickOpenTargetPath(rootDir: string, filePath: string): string {
  return filePath.startsWith("/") ? filePath : joinPath(rootDir, filePath);
}
