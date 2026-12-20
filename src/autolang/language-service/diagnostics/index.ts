import type { WorkspaceIndexer } from "../indexer";

export interface DiagnosticQuickFix {
  title: string;
  start: number;
  end: number;
  newText: string;
}

export interface LanguageDiagnostic {
  file: string;
  line: number;
  column: number;
  severity: "error" | "warn";
  message: string;
  quickFix?: DiagnosticQuickFix;
}

const LLM_TYPE_ALIASES: Array<{ pattern: RegExp; replacement: string; message: string }> = [
  { pattern: /\b(?:ArrayList|Vector|List)\s*(?=<)/g, replacement: "Array", message: 'Nên dùng "Array<T>" thay vì tên kiểu tương đương từ ngôn ngữ khác.' },
  { pattern: /\bHashMap\s*(?=<)/g, replacement: "Map", message: 'Nên dùng "Map<K, V>" thay vì "HashMap".' },
  { pattern: /\bdict\b/g, replacement: "Map", message: 'Nên dùng "Map<K, V>" thay vì "dict".' },
  { pattern: /:\s*int\b/g, replacement: ": Int", message: 'Kiểu số nguyên trong AutoLang là "Int".' },
  { pattern: /:\s*string\b/g, replacement: ": String", message: 'Kiểu chuỗi trong AutoLang là "String".' },
  { pattern: /:\s*bool\b/g, replacement: ": Bool", message: 'Kiểu đúng/sai trong AutoLang là "Bool".' },
  { pattern: /:\s*Double\b/g, replacement: ": Float", message: 'Kiểu số thực 64-bit chuẩn trong AutoLang là "Float".' },
];

function offsetToLineCol(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, offset);
  const lines = before.split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

/**
 * Fast semantic diagnostics on top-level duplicate declarations plus
 * LLM-tolerant pattern warnings with Quick Fixes (type aliases, `.push()`/`.append()`,
 * and `import foo.*` normalization) without invoking WASM.
 */
export function getSemanticDiagnostics(
  indexer: WorkspaceIndexer,
  path: string,
): LanguageDiagnostic[] {
  const entry = indexer.getFile(path);
  if (!entry) return [];

  const diagnostics: LanguageDiagnostic[] = [];
  const seen = new Map<string, number>();

  for (const cls of entry.parsed.classes) {
    if (seen.has(cls.name)) {
      diagnostics.push({
        file: entry.path,
        line: cls.span.line,
        column: cls.span.column,
        severity: "error",
        message: `Khai báo trùng lặp class "${cls.name}".`,
      });
    } else {
      seen.set(cls.name, cls.span.line);
    }
  }

  for (const fn of entry.parsed.functions) {
    if (seen.has(fn.name)) {
      diagnostics.push({
        file: entry.path,
        line: fn.span.line,
        column: fn.span.column,
        severity: "error",
        message: `Khai báo trùng lặp function "${fn.name}".`,
      });
    } else {
      seen.set(fn.name, fn.span.line);
    }
  }

  for (const en of entry.parsed.enums) {
    if (seen.has(en.name)) {
      diagnostics.push({
        file: entry.path,
        line: en.span.line,
        column: en.span.column,
        severity: "error",
        message: `Khai báo trùng lặp enum "${en.name}".`,
      });
    } else {
      seen.set(en.name, en.span.line);
    }
  }

  // LLM-tolerant warnings (masked so comments/strings never trigger false positives)
  const masked = entry.source.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) =>
    m.replace(/[^\n]/g, " "),
  );

  for (const rule of LLM_TYPE_ALIASES) {
    rule.pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.pattern.exec(masked)) !== null) {
      const pos = offsetToLineCol(entry.source, m.index);
      diagnostics.push({
        file: entry.path,
        line: pos.line,
        column: pos.column,
        severity: "warn",
        message: rule.message,
        quickFix: {
          title: `Thay bằng "${rule.replacement.trim()}"`,
          start: m.index,
          end: m.index + m[0].length,
          newText: rule.replacement,
        },
      });
    }
  }

  // Method aliasing: .push( / .append( -> .add(
  const methodAliasRe = /\.(push|append)\s*(?=\()/g;
  let mm: RegExpExecArray | null;
  while ((mm = methodAliasRe.exec(masked)) !== null) {
    const pos = offsetToLineCol(entry.source, mm.index);
    diagnostics.push({
      file: entry.path,
      line: pos.line,
      column: pos.column,
      severity: "warn",
      message: `Phương thức ".${mm[1]}()" trên Array nên đổi thành ".add()".`,
      quickFix: {
        title: 'Đổi thành ".add"',
        start: mm.index,
        end: mm.index + 1 + mm[1].length,
        newText: ".add",
      },
    });
  }

  // Import normalization: import crm.* -> @import("crm")
  const importRe = /^([ \t]*)import\s+([A-Za-z0-9_./-]+)(?:\.\*)?\s*;?[ \t]*$/gm;
  let im: RegExpExecArray | null;
  while ((im = importRe.exec(masked)) !== null) {
    const pos = offsetToLineCol(entry.source, im.index);
    const modName = im[2];
    const replacement = `${im[1]}@import("${modName}")`;
    diagnostics.push({
      file: entry.path,
      line: pos.line,
      column: pos.column,
      severity: "warn",
      message: `Nên dùng cú pháp chuẩn @import("${modName}").`,
      quickFix: {
        title: `Chuyển sang @import("${modName}")`,
        start: im.index,
        end: im.index + im[0].length,
        newText: replacement,
      },
    });
  }

  return diagnostics;
}
