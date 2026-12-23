import { maskAutolangSource } from "./autolang-source-mask";
import type { ProjectDiagnostic } from "./templates";

const CLOSER_OF: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

function lineStartOf(code: string, offset: number): number {
  return code.lastIndexOf("\n", offset - 1) + 1;
}

function indentAt(code: string, offset: number): number {
  return /^[ \t]*/.exec(code.slice(lineStartOf(code, offset)))![0].length;
}

/**
 * Offset of the bracket that is never closed, or null when none is.
 * The brackets alone say that a `}` is missing, not which one: a block closed by a `}`
 * further left than the line that opened it took the brace of an outer block, so the
 * first such block is the one missing its own.
 */
export function findUnclosedBracket(source: string): number | null {
  const { code, endsIn } = maskAutolangSource(source);
  if (endsIn !== "code") return null;
  const open: number[] = [];
  let misaligned: number | null = null;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (CLOSER_OF[ch]) {
      open.push(i);
    } else if (ch === ")" || ch === "]" || ch === "}") {
      const opener = open.at(-1);
      if (opener !== undefined && CLOSER_OF[code[opener]] === ch) {
        open.pop();
        const startsLine = code.slice(lineStartOf(code, i), i).trim() === "";
        if (ch === "}" && startsLine && indentAt(code, i) < indentAt(code, opener)) misaligned ??= opener;
      } else {
        const closesOuter = open.some((at) => CLOSER_OF[code[at]] === ch);
        return closesOuter ? opener! : null;
      }
    }
  }
  return open.length > 0 ? (misaligned ?? open.at(-1)!) : null;
}

const CAUSED_BY_BRACKET = /^(?:Error: )?(?:Expected '?\}'? but not found|Unexpected '[)\]}]', you must use)/;
const UNFINISHED_TEXT = /Expected '["']+' but not found|Cannot find \*\//;

/**
 * The compiler reports a missing `}` at 1:1 or at the end of the file, and a missing `)`
 * at the braces after it. Replace those by one error at the bracket that was left open.
 */
export function locateUnclosedBrackets(
  diagnostics: ProjectDiagnostic[],
  files: Record<string, string>,
): ProjectDiagnostic[] {
  const located: ProjectDiagnostic[] = [];
  const locatedFiles = new Set<string>();
  for (const file of Object.keys(files)) {
    const own = diagnostics.filter((item) => item.file === file && item.severity === "error");
    if (!own.some((item) => CAUSED_BY_BRACKET.test(item.message))) continue;
    if (own.some((item) => UNFINISHED_TEXT.test(item.message))) continue;
    const offset = findUnclosedBracket(files[file]);
    if (offset === null) continue;
    const before = files[file].slice(0, offset).split("\n");
    const bracket = files[file][offset];
    const column = before[before.length - 1].length + 1;
    locatedFiles.add(file);
    located.push({
      id: `atl-error-bracket-${file}-${before.length}-${column}`,
      source: "autolang-compiler",
      code: "UNCLOSED_BRACKET",
      severity: "error",
      file,
      line: before.length,
      column,
      endLine: before.length,
      endColumn: column + 1,
      message: `Dấu "${bracket}" này chưa được đóng: thiếu "${CLOSER_OF[bracket]}".`,
    });
  }
  if (located.length === 0) return diagnostics;
  return [
    ...located,
    ...diagnostics.filter((item) => !(locatedFiles.has(item.file) && CAUSED_BY_BRACKET.test(item.message))),
  ];
}
