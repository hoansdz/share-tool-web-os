import { extension } from "@/lib/path";

export type CodeLanguage = "js" | "atl" | "json" | "html" | "css" | "md" | "sql" | "txt";
export type TokenKind = "plain" | "keyword" | "string" | "comment" | "number" | "tag" | "attr" | "operator";

export interface CodeToken {
  text: string;
  kind: TokenKind;
}

export const SUPPORTED_LANGUAGES: ReadonlyArray<{ id: CodeLanguage; label: string }> = [
  { id: "txt", label: "Plain Text" },
  { id: "js", label: "JavaScript" },
  { id: "atl", label: "Autolang" },
  { id: "json", label: "JSON" },
  { id: "md", label: "Markdown" },
  { id: "html", label: "HTML / XML" },
  { id: "css", label: "CSS" },
  { id: "sql", label: "SQL" },
];

export function detectLanguage(pathOrLang: string): CodeLanguage {
  const lower = pathOrLang.trim().toLowerCase();
  if (!lower || lower === "auto") return "txt";
  const ext = lower.includes(".") || lower.includes("/") ? extension(lower) : lower;
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
    case "ts":
    case "tsx":
    case "jsx":
    case "javascript":
      return "js";
    case "atl":
    case "al":
    case "atls":
    case "autolang":
      return "atl";
    case "json":
      return "json";
    case "html":
    case "htm":
    case "xml":
    case "svg":
      return "html";
    case "css":
    case "scss":
      return "css";
    case "md":
    case "markdown":
      return "md";
    case "sql":
      return "sql";
    default:
      return "txt";
  }
}

function normalizeEolAndTrim(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+$/g, ""));
  while (lines.length > 1 && lines[lines.length - 1] === "" && lines[lines.length - 2] === "") {
    lines.pop();
  }
  return lines.join("\n");
}

function countBraceDelta(line: string): { leadingClose: number; netDelta: number } {
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  let leadingClose = 0;
  let seenContent = false;
  let delta = 0;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (inSingle || inDouble || inTemplate) {
      if (ch === "\\") {
        escaped = true;
      } else if (inSingle && ch === "'") {
        inSingle = false;
      } else if (inDouble && ch === '"') {
        inDouble = false;
      } else if (inTemplate && ch === "`") {
        inTemplate = false;
      }
      continue;
    }

    if (ch === "/" && next === "/") break;
    if (ch === "'" ) {
      inSingle = true;
      seenContent = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      seenContent = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      seenContent = true;
      continue;
    }

    if (ch === "}" || ch === "]" || ch === ")") {
      if (!seenContent) leadingClose += 1;
      delta -= 1;
      seenContent = true;
    } else if (ch === "{" || ch === "[" || ch === "(") {
      delta += 1;
      seenContent = true;
    } else if (!/\s/.test(ch)) {
      seenContent = true;
    }
  }

  return { leadingClose, netDelta: delta };
}

function formatBraceLanguage(text: string, indentSize: number): string {
  const normalized = text.replace(/\r\n?/g, "\n");
  // Expand single-line multi-statement blocks like `{a;b}` gently while preserving strings/comments.
  const rawLines = normalized.split("\n");
  const out: string[] = [];
  let depth = 0;
  let inBlockComment = false;
  let prevBlank = false;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && !prevBlank) {
        out.push("");
        prevBlank = true;
      }
      continue;
    }
    prevBlank = false;

    if (inBlockComment) {
      const prefix = " ".repeat(depth * indentSize);
      out.push(`${prefix}${trimmed.startsWith("*") ? ` ${trimmed}` : trimmed}`);
      if (trimmed.includes("*/")) inBlockComment = false;
      continue;
    }

    if (trimmed.startsWith("/*") && !trimmed.includes("*/")) {
      out.push(`${" ".repeat(depth * indentSize)}${trimmed}`);
      inBlockComment = true;
      continue;
    }

    const { leadingClose, netDelta } = countBraceDelta(trimmed);
    const lineDepth = Math.max(0, depth - leadingClose);
    out.push(`${" ".repeat(lineDepth * indentSize)}${trimmed}`);
    depth = Math.max(0, depth + netDelta);
  }

  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return `${out.join("\n")}\n`;
}

function formatCss(text: string): string {
  const expanded = text
    .replace(/\r\n?/g, "\n")
    .replace(/\s*\{\s*/g, " {\n")
    .replace(/;\s*(?!\n|\})/g, ";\n")
    .replace(/\s*\}\s*/g, "\n}\n")
    .split("\n")
    .map((line) => line.replace(/^(\s*[a-zA-Z-]+)\s*:\s*/, "$1: "))
    .join("\n");
  return formatBraceLanguage(expanded, 2);
}

const VOID_HTML_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
]);

function formatHtml(text: string): string {
  const tokens = text
    .replace(/\r\n?/g, "\n")
    .replace(/>\s*</g, ">\n<")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const out: string[] = [];
  let depth = 0;

  for (const line of tokens) {
    const isClosing = /^<\/[a-zA-Z0-9:-]+/.test(line);
    if (isClosing) depth = Math.max(0, depth - 1);

    out.push(`${"  ".repeat(depth)}${line}`);

    const openMatch = line.match(/^<([a-zA-Z0-9:-]+)(?:\s[^>]*)?>/);
    if (
      openMatch &&
      !isClosing &&
      !/\/>$/.test(line) &&
      !line.includes(`</${openMatch[1]}>`) &&
      !VOID_HTML_TAGS.has(openMatch[1].toLowerCase()) &&
      !line.startsWith("<!") &&
      !line.startsWith("<?")
    ) {
      depth += 1;
    }
  }

  return out.length > 0 ? `${out.join("\n")}\n` : "";
}

function formatMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inFence = false;
  let prevBlank = false;

  for (const line of lines) {
    const trimmedRight = line.replace(/[ \t]+$/g, "");
    if (/^\s*```/.test(trimmedRight)) {
      inFence = !inFence;
      prevBlank = false;
      out.push(trimmedRight.trimStart());
      continue;
    }
    if (inFence) {
      out.push(trimmedRight);
      continue;
    }
    if (!trimmedRight.trim()) {
      if (out.length > 0 && !prevBlank) {
        out.push("");
        prevBlank = true;
      }
      continue;
    }
    prevBlank = false;
    // Normalize `#Heading` -> `# Heading` and `-  item` -> `- item`
    const fixedHeading = trimmedRight.replace(/^(#{1,6})([^\s#])/, "$1 $2");
    const fixedList = fixedHeading.replace(/^(\s*[-*+])\s{2,}/, "$1 ");
    out.push(fixedList);
  }

  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.length > 0 ? `${out.join("\n")}\n` : "";
}

const SQL_CLAUSES = [
  "SELECT", "FROM", "WHERE", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "JOIN",
  "GROUP BY", "ORDER BY", "HAVING", "LIMIT", "INSERT INTO", "VALUES",
  "UPDATE", "SET", "DELETE FROM", "CREATE TABLE", "ALTER TABLE", "ON", "AND", "OR",
];

const SQL_KEYWORDS = new Set([
  "select", "from", "where", "join", "left", "right", "inner", "outer", "on", "as",
  "and", "or", "not", "in", "is", "null", "group", "by", "order", "asc", "desc",
  "having", "limit", "offset", "insert", "into", "values", "update", "set", "delete",
  "create", "table", "alter", "drop", "if", "exists", "primary", "key", "unique",
  "default", "check", "text", "integer", "bigint", "boolean", "jsonb", "timestamptz",
]);

function formatSql(text: string): string {
  let out = text.replace(/\r\n?/g, "\n").replace(/\s+/g, " ").trim();
  for (const kw of SQL_KEYWORDS) {
    out = out.replace(new RegExp(`\\b${kw}\\b`, "gi"), kw.toUpperCase());
  }
  for (const clause of SQL_CLAUSES) {
    if (clause === "AND" || clause === "OR") {
      out = out.replace(new RegExp(`\\s+${clause}\\b`, "g"), `\n  ${clause}`);
    } else if (clause !== "SELECT" && clause !== "CREATE TABLE" && clause !== "INSERT INTO" && clause !== "UPDATE") {
      out = out.replace(new RegExp(`\\s+${clause}\\b`, "g"), `\n${clause}`);
    }
  }
  return out ? `${out}\n` : "";
}

export function formatCode(text: string, langOrPath = "auto"): string {
  const lang = detectLanguage(langOrPath);
  if (!text.trim()) return "";

  switch (lang) {
    case "json":
      try {
        return `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
      } catch {
        return formatBraceLanguage(text, 2);
      }
    case "js":
      return formatBraceLanguage(text, 2);
    case "atl":
      return formatBraceLanguage(text, 4);
    case "css":
      return formatCss(text);
    case "html":
      return formatHtml(text);
    case "md":
      return formatMarkdown(text);
    case "sql":
      return formatSql(text);
    default:
      return `${normalizeEolAndTrim(text)}\n`;
  }
}

export function minifyJson(text: string): string {
  return JSON.stringify(JSON.parse(text));
}

const JS_KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "switch",
  "case", "break", "continue", "default", "class", "extends", "constructor", "super",
  "this", "new", "try", "catch", "finally", "throw", "typeof", "instanceof", "true",
  "false", "null", "undefined", "import", "export", "from", "async", "await",
]);

const ATL_KEYWORDS = new Set([
  "val", "var", "fun", "class", "extends", "constructor", "super", "this", "return",
  "if", "else", "for", "in", "while", "when", "break", "continue", "true", "false",
  "null", "is", "as", "import",
]);

export function tokenizeLine(line: string, lang: CodeLanguage): CodeToken[] {
  if (!line) return [];

  if (lang === "md") {
    if (/^\s*#{1,6}\s/.test(line)) return [{ text: line, kind: "keyword" }];
    if (/^\s*```/.test(line)) return [{ text: line, kind: "comment" }];
    if (/^\s*[-*+]\s/.test(line) || /^\s*\d+\.\s/.test(line)) return [{ text: line, kind: "attr" }];
    if (/^\s*>/.test(line)) return [{ text: line, kind: "comment" }];
  }

  const tokens: CodeToken[] = [];
  const push = (text: string, kind: TokenKind) => {
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else tokens.push({ text, kind });
  };

  let i = 0;
  while (i < line.length) {
    const ch = line[i];

    // Comments
    if ((ch === "/" && line[i + 1] === "/") || (lang === "sql" && ch === "-" && line[i + 1] === "-")) {
      push(line.slice(i), "comment");
      break;
    }

    // HTML/XML tag markers
    if (lang === "html" && ch === "<") {
      const end = line.indexOf(">", i);
      if (end !== -1) {
        push(line.slice(i, end + 1), "tag");
        i = end + 1;
        continue;
      }
    }

    // Annotations like @override, @import, @native
    if (lang === "atl" && ch === "@") {
      const match = line.slice(i).match(/^@[A-Za-z_][A-Za-z0-9_]*/);
      if (match) {
        push(match[0], "attr");
        i += match[0].length;
        continue;
      }
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      push(line.slice(i, j), lang === "json" && line.slice(j).trimStart().startsWith(":") ? "attr" : "string");
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      const match = line.slice(i).match(/^(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)/);
      if (match) {
        push(match[0], "number");
        i += match[0].length;
        continue;
      }
    }

    // Identifiers / keywords
    if (/[A-Za-z_$]/.test(ch)) {
      const match = line.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
      if (match) {
        const word = match[0];
        const lower = word.toLowerCase();
        let kind: TokenKind = "plain";
        if (lang === "js" && JS_KEYWORDS.has(word)) kind = "keyword";
        else if (lang === "atl" && ATL_KEYWORDS.has(word)) kind = "keyword";
        else if (lang === "sql" && SQL_KEYWORDS.has(lower)) kind = "keyword";
        else if (lang === "json" && (word === "true" || word === "false" || word === "null")) kind = "keyword";
        else if (lang === "css" && line.slice(i + word.length).trimStart().startsWith(":")) kind = "attr";
        push(word, kind);
        i += word.length;
        continue;
      }
    }

    push(ch, "plain");
    i += 1;
  }

  return tokens;
}
