export interface MaskedSource {
  /** Same length as the input: comments and string text are spaces, line breaks and code stay. */
  code: string;
  /** What the end of the input is inside of, for example a string that is still being typed. */
  endsIn: "code" | "string" | "comment";
}

const IDENT_CHAR = /[A-Za-z0-9_]/;

/**
 * Blank out comments and plain string text without moving anything else.
 * `$name` and `${expr}` inside double-quoted strings are code, so they are kept,
 * together with the braces around an expression.
 */
export function maskAutolangSource(source: string): MaskedSource {
  const len = source.length;
  const out: string[] = [];
  let i = 0;
  let endsIn: MaskedSource["endsIn"] = "code";

  const blank = (count: number) => {
    for (let k = 0; k < count && i < len; k += 1, i += 1) {
      out.push(source[i] === "\n" || source[i] === "\r" ? source[i] : " ");
    }
  };
  const keep = () => {
    out.push(source[i]);
    i += 1;
  };

  const scanString = () => {
    const quote = source[i];
    const delimiter = source.startsWith('"""', i) ? '"""' : quote;
    blank(delimiter.length);
    while (i < len) {
      if (source.startsWith(delimiter, i)) {
        blank(delimiter.length);
        return;
      }
      if (source[i] === "\\") {
        blank(2);
      } else if (quote === '"' && source.startsWith("${", i)) {
        blank(1);
        keep();
        // The input ended inside the expression, so its state is already set.
        if (!scanCode(true)) return;
      } else if (quote === '"' && source[i] === "$" && IDENT_CHAR.test(source[i + 1] ?? "")) {
        blank(1);
        while (i < len && IDENT_CHAR.test(source[i])) keep();
        if (i >= len) return;
      } else {
        blank(1);
      }
    }
    endsIn = "string";
  };

  /** Returns true after the `}` that closes an interpolation, false at the end of the input. */
  const scanCode = (inInterpolation: boolean): boolean => {
    let depth = 0;
    while (i < len) {
      if (source.startsWith("//", i)) {
        const lineEnd = source.indexOf("\n", i);
        blank((lineEnd < 0 ? len : lineEnd) - i);
        if (lineEnd < 0) endsIn = "comment";
      } else if (source.startsWith("/*", i)) {
        const close = source.indexOf("*/", i + 2);
        blank((close < 0 ? len : close + 2) - i);
        if (close < 0) endsIn = "comment";
      } else if (source[i] === '"' || source[i] === "'") {
        scanString();
      } else {
        const ch = source[i];
        keep();
        if (!inInterpolation) continue;
        if (ch === "{") depth += 1;
        else if (ch === "}") {
          if (depth === 0) return true;
          depth -= 1;
        }
      }
    }
    return false;
  };

  scanCode(false);
  return { code: out.join(""), endsIn };
}
