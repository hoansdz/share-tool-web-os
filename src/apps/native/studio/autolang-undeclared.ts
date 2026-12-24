import { maskAutolangSource } from "./autolang-source-mask";
import type { ProjectDiagnostic } from "./templates";

interface Frame {
  kind: "top" | "class" | "block" | "group";
  start: number;
  headerStart: number;
  className?: string;
}

interface Assignment {
  name: string;
  offset: number;
  classNames: string[];
  /** Start of the outermost function or block around the assignment, below any class. */
  unit: number;
}

interface ClassInfo {
  members: Set<string>;
  parent?: string;
}

interface SourceScan {
  topLevel: Set<string>;
  classes: Map<string, ClassInfo>;
  /** Names declared inside each function or block, by its start. */
  units: Map<number, Set<string>>;
  assignments: Assignment[];
}

const TOKEN = /[{}()[\]]|\b(?:val|var)\s+([A-Za-z_]\w*)|(?<![\w.$@])([A-Za-z_]\w*)\s*=(?![=>])/g;
const STATEMENT_START = /(?:^|[;{})]|->|\belse)[ \t]*$/;
const CLASS_HEADER = /\b(?:class|object|enum|interface)\s+([A-Za-z_]\w*)/g;
const LOCAL_NAMES = [
  /\b(?:val|var)\s+([A-Za-z_]\w*)/g,
  /\bfor\s*\(\s*([A-Za-z_]\w*)\s+in\b/g,
  /\bcatch\s*\(\s*([A-Za-z_]\w*)/g,
  /([A-Za-z_]\w*)\s*\??:/g,
];
const LAMBDA_PARAMETERS = /\{\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*->/g;

function localNames(text: string): Set<string> {
  const names = new Set<string>(["it"]);
  for (const pattern of LOCAL_NAMES) for (const match of text.matchAll(pattern)) names.add(match[1]);
  for (const match of text.matchAll(LAMBDA_PARAMETERS)) for (const name of match[1].split(",")) names.add(name.trim());
  return names;
}

/** Null when the brackets or strings are unfinished: scopes cannot be told apart then. */
function scanSource(source: string): SourceScan | null {
  const { code, endsIn } = maskAutolangSource(source);
  if (endsIn !== "code") return null;
  const scan: SourceScan = { topLevel: new Set(), classes: new Map(), units: new Map(), assignments: [] };
  const stack: Frame[] = [{ kind: "top", start: 0, headerStart: 0 }];
  const unitFrame = () => stack.find((frame) => frame.kind === "block" || frame.kind === "group");

  for (const match of code.matchAll(TOKEN)) {
    const at = match.index;
    const frame = stack[stack.length - 1];
    const token = match[0];
    if (token === "(" || token === "[") {
      stack.push({ kind: "group", start: at, headerStart: at + 1 });
    } else if (token === "{") {
      const header = frame.kind === "group" ? "" : code.slice(frame.headerStart, at);
      const owner = [...header.matchAll(CLASS_HEADER)].at(-1);
      if (owner && !/\b(?:fun|constructor)\b/.test(header.slice(owner.index))) {
        const text = header.slice(owner.index);
        scan.classes.set(owner[1], {
          members: localNames(text),
          parent: (/\bextends\s+([A-Za-z_]\w*)/.exec(text) ?? /\)?\s*:\s*([A-Za-z_]\w*)\s*(?:<[^{]*>)?\s*\([^{]*$/.exec(text.replace(/^[^(]*\([^)]*\)/, "")))?.[1],
        });
        stack.push({ kind: "class", start: at, headerStart: at + 1, className: owner[1] });
      } else {
        stack.push({ kind: "block", start: frame.kind === "group" ? at : frame.headerStart, headerStart: at + 1 });
      }
    } else if (token === "}" || token === ")" || token === "]") {
      if (stack.length === 1 || (token === "}") === (frame.kind === "group")) return null;
      const unit = unitFrame();
      stack.pop();
      if (unit === frame && frame.kind === "block") {
        scan.units.set(frame.start, localNames(code.slice(frame.start, at + 1)));
      }
      if (token === "}") stack[stack.length - 1].headerStart = at + 1;
    } else if (match[1]) {
      if (frame.kind === "top") scan.topLevel.add(match[1]);
      else if (frame.kind === "class") scan.classes.get(frame.className!)!.members.add(match[1]);
    } else if (frame.kind === "top" || frame.kind === "block") {
      const lineStart = code.lastIndexOf("\n", at - 1) + 1;
      if (!STATEMENT_START.test(code.slice(lineStart, at))) continue;
      const unit = unitFrame();
      if (unit?.kind === "group") continue;
      scan.assignments.push({
        name: match[2],
        offset: at,
        classNames: stack.flatMap((item) => item.className ?? []),
        unit: unit?.start ?? -1,
      });
    }
  }
  return stack.length === 1 ? scan : null;
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

export function closestName(name: string, visible: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestDistance = name.length > 4 ? 3 : 2;
  for (const candidate of visible) {
    if (candidate.length < 3) continue;
    const d = distance(name.toLowerCase(), candidate.toLowerCase());
    if (d < bestDistance) [best, bestDistance] = [candidate, d];
  }
  return best;
}

let librarySources: readonly string[] | null = null;
let libraryScans: SourceScan[] = [];

/**
 * The compiler turns `name = value` into a new variable when `name` is not declared, so a
 * mistyped name compiles and the intended variable keeps its old value. Warn about those.
 * Names are looked up as the compiler does: function, class and its parents, then top level.
 * A class whose parent is unknown is skipped rather than guessed at.
 */
export function findUndeclaredAssignments(
  files: Record<string, string>,
  libraries: readonly string[],
): ProjectDiagnostic[] {
  if (librarySources?.length !== libraries.length || librarySources.some((source, i) => source !== libraries[i])) {
    librarySources = libraries;
    libraryScans = libraries.flatMap((source) => scanSource(source) ?? []);
  }
  const scans = new Map<string, SourceScan>();
  for (const [file, source] of Object.entries(files)) {
    if (!file.toLowerCase().endsWith(".atl")) continue;
    const scan = scanSource(source);
    // Names of a file that cannot be read could be used by any other file.
    if (!scan) return [];
    scans.set(file, scan);
  }
  const all = [...libraryScans, ...scans.values()];
  const topLevel = new Set(all.flatMap((scan) => [...scan.topLevel]));

  const diagnostics: ProjectDiagnostic[] = [];
  for (const [file, scan] of scans) {
    const reported = new Set<string>();
    for (const { name, offset, classNames, unit } of scan.assignments) {
      const visible = new Set([...(scan.units.get(unit) ?? []), ...topLevel]);
      let known = true;
      for (const className of classNames) {
        const seen = new Set<string>();
        for (let current: string | undefined = className; current && !seen.has(current); ) {
          seen.add(current);
          const info: ClassInfo | undefined =
            scan.classes.get(current) ?? all.find((item) => item.classes.has(current!))?.classes.get(current);
          if (!info) {
            known = false;
            break;
          }
          for (const member of info.members) visible.add(member);
          current = info.parent;
        }
      }
      // The first assignment declares the name for the rest of the function.
      if (!known || visible.has(name) || reported.has(`${unit}:${name}`)) continue;
      reported.add(`${unit}:${name}`);
      const before = files[file].slice(0, offset).split("\n");
      const column = before[before.length - 1].length + 1;
      const suggestion = closestName(name, visible);
      diagnostics.push({
        id: `atl-warn-undeclared-${file}-${before.length}-${column}`,
        source: "autolang-compiler",
        code: "UNDECLARED_ASSIGNMENT",
        severity: "warn",
        file,
        line: before.length,
        column,
        endLine: before.length,
        endColumn: column + name.length,
        message:
          `"${name}" chưa được khai báo, nên phép gán này tạo một biến mới. ` +
          (suggestion ? `Có phải bạn muốn viết "${suggestion}"?` : `Nếu đúng ý bạn, hãy viết "var ${name} = ...".`),
      });
    }
  }
  return diagnostics;
}
