import { matchingClose } from "./autolang-analysis-shadow";
import { maskAutolangSource } from "./autolang-source-mask";
import type { ProjectDiagnostic } from "./templates";

interface Region {
  file: string;
  start: number;
  end: number;
  /** Function names reachable through `this.` from here. */
  methods: Map<string, Region>;
}

const NETWORK_CALL = /(?<![.\w])((?:OsCloud|OsScheduler|OsAi|Scheduler)\.\w+)\s*\(/g;
const FUNCTION = /\bfun\s+(\w+)\s*\(/g;

/** Bodies of the functions declared between `start` and `end`, keyed by name. */
function functionBodies(file: string, code: string, start: number, end: number, methods: Map<string, Region>) {
  const bodies = new Map<string, Region>();
  FUNCTION.lastIndex = start;
  for (let match = FUNCTION.exec(code); match && match.index < end; match = FUNCTION.exec(code)) {
    const close = matchingClose(code, FUNCTION.lastIndex - 1);
    if (close < 0) break;
    const signature = /^[^{}=;]*\{/.exec(code.slice(close + 1, end));
    if (!signature) continue;
    const open = close + signature[0].length;
    const bodyEnd = matchingClose(code, open);
    if (bodyEnd < 0) break;
    bodies.set(match[1], { file, start: open + 1, end: bodyEnd, methods });
    FUNCTION.lastIndex = bodyEnd;
  }
  return bodies;
}

/**
 * The whole program runs again for every click, so what the constructor or a field initialiser of
 * the app asks the network is asked, and waited for, on every click. Follows direct calls and
 * `this.` calls; a call through another object is not followed.
 */
export function findStartupNetworkCalls(files: Record<string, string>): ProjectDiagnostic[] {
  const code = new Map<string, string>();
  for (const [file, source] of Object.entries(files)) {
    if (file.toLowerCase().endsWith(".atl") && !file.replace(/\\/g, "/").startsWith("schedule/")) {
      code.set(file, maskAutolangSource(source).code);
    }
  }

  const topLevel = new Map<string, Region>();
  const roots: Region[] = [];
  for (const [file, text] of code) {
    let outside = text;
    for (const match of text.matchAll(/\bclass\s+\w+[^{}]*\{/g)) {
      const open = match.index + match[0].length - 1;
      const end = matchingClose(text, open);
      if (end < 0) continue;
      outside = outside.slice(0, open) + " ".repeat(end + 1 - open) + outside.slice(end + 1);
      if (!/\bextends\s+Application\b/.test(match[0])) continue;
      const methods = new Map<string, Region>();
      const bodies = functionBodies(file, text, open + 1, end, methods);
      for (const [name, body] of bodies) methods.set(name, body);
      let from = open + 1;
      for (const body of [...bodies.values()].sort((a, b) => a.start - b.start)) {
        roots.push({ file, start: from, end: body.start, methods });
        from = body.end;
      }
      roots.push({ file, start: from, end, methods });
    }
    for (const [name, body] of functionBodies(file, outside, 0, outside.length, new Map())) topLevel.set(name, body);
  }

  const found = new Map<string, ProjectDiagnostic>();
  const visited = new Set<Region>(roots);
  for (const region of visited) {
    const text = (code.get(region.file) ?? "").slice(region.start, region.end);
    for (const match of text.matchAll(NETWORK_CALL)) {
      const offset = region.start + match.index;
      const before = files[region.file].slice(0, offset).split("\n");
      const column = before[before.length - 1].length + 1;
      const id = `atl-warn-startup-${region.file}-${before.length}-${column}`;
      found.set(id, {
        id,
        source: "autolang-compiler",
        code: "NETWORK_IN_CONSTRUCTOR",
        severity: "warn",
        file: region.file,
        line: before.length,
        column,
        endLine: before.length,
        endColumn: column + match[1].length,
        message:
          `${match[1]} được gọi từ constructor() hoặc giá trị khởi tạo của app. Phần đó chạy lại ở mỗi lần bấm, ` +
          "nên lần bấm nào cũng gọi mạng. Hãy gọi bản *Async trong onCreate() và nhận kết quả ở onAsyncResult.",
      });
    }
    for (const match of text.matchAll(/(?<![.\w])(this\s*\.\s*)?(\w+)\s*\(/g)) {
      const target = (match[1] ? region.methods : topLevel).get(match[2]);
      if (target) visited.add(target);
    }
  }
  return [...found.values()];
}
