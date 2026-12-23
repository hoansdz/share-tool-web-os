import { maskAutolangSource } from "./autolang-source-mask";

/**
 * The text to analyze in place of a source, because the compiler's position queries:
 * - see nothing inside `constructor(...) { ... }`. Every constructor is repeated as an
 *   ordinary method at the end of its class, where the same names do resolve;
 * - give methods inherited from the SDK the line numbers of the SDK file but the name of
 *   this one, so they hide whatever stands there. The source starts below those lines.
 */
export interface AnalysisShadow {
  source: string;
  /** Offset to query for a character of the original: inside a constructor, its repeated copy. */
  toShadow(offset: number): number;
  /** Offset in the original source, or null for text that does not come from it. */
  toOriginal(offset: number): number | null;
}

export function matchingClose(code: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < code.length; i += 1) {
    if ("([{".includes(code[i])) depth += 1;
    else if (")]}".includes(code[i])) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** A method cannot call `super(...)`: leave its arguments behind as separate statements. */
function openSuperCalls(chars: string[], code: string, from: number, to: number): void {
  const superCall = /\bsuper\s*\(/g;
  superCall.lastIndex = from;
  for (let match = superCall.exec(code); match && match.index < to; match = superCall.exec(code)) {
    const open = match.index + match[0].length - 1;
    const close = matchingClose(code, open);
    if (close < 0 || close > to) return;
    for (let i = match.index; i <= open; i += 1) chars[i] = " ";
    chars[close] = " ";
    let depth = 0;
    let argumentStart = open + 1;
    for (let i = open + 1; i <= close; i += 1) {
      if (i === close || (depth === 0 && code[i] === ",")) {
        const label = /^\s*[A-Za-z_]\w*\s*[=:](?!=)/.exec(code.slice(argumentStart, i));
        if (label) chars.fill(" ", argumentStart, argumentStart + label[0].length);
        if (i < close) chars[i] = "\n";
        argumentStart = i + 1;
      } else if ("([{".includes(code[i])) depth += 1;
      else if (")]}".includes(code[i])) depth -= 1;
    }
  }
}

/** `linesAbove` has to exceed the length of every file whose classes this one can extend. */
export function buildAnalysisShadow(source: string, linesAbove: number): AnalysisShadow {
  const { code } = maskAutolangSource(source);
  const copies: Array<{ from: number; to: number; insertAt: number }> = [];
  const declaration = /\bconstructor\s*\(/g;
  for (let match = declaration.exec(code); match; match = declaration.exec(code)) {
    const from = match.index + match[0].length - 1;
    const paramsEnd = matchingClose(code, from);
    if (paramsEnd < 0) continue;
    const gap = /^\s*/.exec(code.slice(paramsEnd + 1))![0].length;
    const bodyStart = paramsEnd + 1 + gap;
    if (code[bodyStart] !== "{") continue;
    const bodyEnd = matchingClose(code, bodyStart);
    if (bodyEnd < 0) continue;
    let depth = 0;
    let classEnd = bodyEnd + 1;
    for (; classEnd < code.length; classEnd += 1) {
      if (code[classEnd] === "{") depth += 1;
      else if (code[classEnd] === "}") {
        if (depth === 0) break;
        depth -= 1;
      }
    }
    if (classEnd >= code.length) continue;
    copies.push({ from, to: bodyEnd + 1, insertAt: classEnd });
  }
  copies.sort((a, b) => a.insertAt - b.insertAt || a.from - b.from);

  // Fields declared with `val` may only be assigned in a constructor.
  const writable = source.split("");
  for (const match of code.matchAll(/\bval\b/g)) {
    writable[match.index + 2] = "r";
  }

  const parts: string[] = ["\n".repeat(linesAbove)];
  /** Pieces of the shadow in order; `copy` is the constructor a piece repeats. */
  const pieces: Array<{ start: number; end: number; original: number; copy: boolean }> = [];
  let length = linesAbove;
  let consumed = 0;
  const push = (text: string, original: number, copy: boolean) => {
    pieces.push({ start: length, end: length + text.length, original, copy });
    parts.push(text);
    length += text.length;
  };
  copies.forEach((copy, index) => {
    push(writable.slice(consumed, copy.insertAt).join(""), consumed, false);
    consumed = copy.insertAt;
    const head = `\nfun ctorShadow${index}`;
    parts.push(head);
    length += head.length;
    const chars = [...writable];
    openSuperCalls(chars, code, copy.from, copy.to);
    push(chars.slice(copy.from, copy.to).join(""), copy.from, true);
    parts.push("\n");
    length += 1;
  });
  push(writable.slice(consumed).join(""), consumed, false);

  return {
    source: parts.join(""),
    toShadow(offset) {
      const contains = (piece: (typeof pieces)[number]) =>
        offset >= piece.original && offset <= piece.original + (piece.end - piece.start);
      const piece = pieces.find((item) => item.copy && contains(item)) ?? pieces.find(contains);
      return piece ? piece.start + (offset - piece.original) : length;
    },
    toOriginal(offset) {
      const piece = pieces.find((item) => offset >= item.start && offset <= item.end);
      return piece ? piece.original + (offset - piece.start) : null;
    },
  };
}
