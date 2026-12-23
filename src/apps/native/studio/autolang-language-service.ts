import { ALL_AUTOLANG_MODULES, buildAllModulesSourceText } from "@/runtime/worker/engine/autolang/framework/registry";
import { AUTOLANG_RESERVED_WORDS } from "@/runtime/autolang/scheduler/schema/parser";
import { maskAutolangSource } from "./autolang-source-mask";

export type SymbolKind =
  | "service"
  | "method"
  | "widget"
  | "function"
  | "class"
  | "dto"
  | "enum"
  | "enum-member"
  | "variable"
  | "property"
  | "parameter"
  | "keyword";

export interface ParamInfo {
  name: string;
  type: string;
  defaultValue?: string;
}

export interface CallableSignature {
  name: string;
  owner?: string;
  params: ParamInfo[];
  returnType: string;
  signatureText: string;
  kind: "method" | "widget" | "function" | "dto";
  doc?: string;
}

export interface CompletionItem {
  label: string;
  insertText: string;
  kind: SymbolKind;
  detail: string;
  documentation?: string;
  sortKey?: string;
}

export interface SignatureHelpInfo {
  callable: CallableSignature;
  activeParamIndex: number;
  label: string;
}

export interface HoverInfo {
  symbol: string;
  kind: SymbolKind;
  signature: string;
  documentation?: string;
}

export interface DefinitionLocation {
  path: string;
  line: number;
  column: number;
  length: number;
  symbol: string;
  kind: SymbolKind;
}

export interface ReferenceLocation {
  path: string;
  line: number;
  column: number;
  length: number;
  lineText: string;
}

export interface SdkServiceInfo {
  name: string;
  methods: CallableSignature[];
}

export interface SdkEnumInfo {
  name: string;
  members: string[];
}

export interface SdkDtoInfo {
  name: string;
  fields: ParamInfo[];
  signatureText: string;
}

export interface SdkMetadata {
  services: Map<string, SdkServiceInfo>;
  enums: Map<string, SdkEnumInfo>;
  dtos: Map<string, SdkDtoInfo>;
  widgets: Map<string, CallableSignature>;
  functions: Map<string, CallableSignature>;
}

const AUTOLANG_KEYWORDS: readonly string[] = [
  "class",
  "extends",
  "constructor",
  "super",
  "fun",
  "val",
  "var",
  "return",
  "if",
  "else",
  "when",
  "while",
  "for",
  "in",
  "try",
  "catch",
  "throw",
  "true",
  "false",
  "null",
  "this",
  "enum",
  "typealias",
  "static",
  "Application",
  "TerminalApplication",
  "Widget",
  "String",
  "Int",
  "Double",
  "Bool",
  "Void",
  "Array",
  "@override",
  "@import",
];

const SERVICE_DOCS: Record<string, string> = {
  Os: "Thông báo hệ thống và ghi nhật ký.",
  OsUi: "Điều khiển giao diện, thông báo ngắn và đọc sự kiện tương tác.",
  OsWindow: "Cập nhật tiêu đề cửa sổ và trạng thái chưa lưu.",
  OsDialog: "Hộp thoại chọn tệp, chọn thư mục và xác nhận dùng chung.",
  OsState: "Lưu trạng thái tạm theo phiên chạy của ứng dụng.",
  OsData: "Kho tệp riêng của ứng dụng (không cần quyền truy cập tệp).",
  OsFs: "Thao tác tệp và thư mục trong ~/ theo quyền đã khai báo.",
  OsSearch: "Tìm kiếm tệp và nội dung trong ~/ theo quyền đọc.",
  OsEditor: "Định dạng và tô sáng cú pháp mã nguồn.",
  OsPath: "Ghép, tách và chuẩn hóa đường dẫn tệp.",
  OsText: "Thống kê, tìm đếm, thay thế và tách dòng văn bản.",
  OsFormat: "Định dạng mã nguồn và JSON an toàn.",
  OsTime: "Làm việc với thời gian và ngày giờ địa phương.",
  OsSchedule: "Lên lịch nhắc việc định kỳ hoặc tác vụ nền.",
  OsDb: "Kho lưu trữ bản ghi JSON riêng theo nhóm.",
  OsNet: "Gọi mạng tới các tên miền đã cấp phép trong manifest.",
  OsEnv: "Đọc hồ sơ môi trường ảo.",
  OsApp: "Khởi chạy ứng dụng hoặc mở tệp bằng ứng dụng phù hợp.",
  OsAuth: "Đọc định danh người dùng và kiểm tra quyền hạn.",
  OsClipboard: "Đọc và ghi bộ nhớ tạm.",
};

/**
 * Offsets in `code` (masked, see `maskAutolangSource`) where one of `targets`
 * appears outside every bracket pair.
 */
function topLevelOffsets(code: string, targets: string): number[] {
  const found: number[] = [];
  let depth = 0;
  let angle = 0;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (depth === 0 && angle === 0 && targets.includes(ch)) found.push(i);
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "<") angle += 1;
    // `->` and `=>` are arrows, not the end of a type argument list.
    else if (ch === ">" && code[i - 1] !== "-" && code[i - 1] !== "=") angle = Math.max(0, angle - 1);
  }
  return found;
}

/** `code` is the masked form of `text`; both cover one parameter. */
function parseParam(code: string, text: string): ParamInfo | null {
  const skip = /^\s*(?:(?:private|protected|public|val|var)\s+)*/.exec(code)![0].length;
  const eqIdx = topLevelOffsets(code, "=").find((i) => i >= skip) ?? -1;
  const left = code.slice(skip, eqIdx >= 0 ? eqIdx : undefined);
  // Comments are blank in `code`; string text has to come from `text`.
  const defaultValue = eqIdx >= 0 ? text.slice(eqIdx + 1).trim() : undefined;
  const colonIdx = topLevelOffsets(left, ":")[0] ?? -1;
  const name = (colonIdx < 0 ? left : left.slice(0, colonIdx)).trim();
  if (!name) return null;
  const type = colonIdx < 0 ? "Any" : left.slice(colonIdx + 1).trim().replace(/\s+/g, " ");
  return { name, type, defaultValue };
}

function formatSignature(name: string, params: ParamInfo[], returnType: string, owner?: string): string {
  const paramStr = params
    .map((p) => `${p.name}: ${p.type}${p.defaultValue !== undefined ? ` = ${p.defaultValue}` : ""}`)
    .join(", ");
  const prefix = owner ? `${owner}.` : "";
  return `${prefix}${name}(${paramStr}): ${returnType}`;
}

/** Offset just past the bracket that closes the one at `openIndex`, or -1. */
function findBlockEnd(code: string, openIndex: number): number {
  const open = code[openIndex];
  const close = open === "(" ? ")" : "}";
  let depth = 0;
  for (let i = openIndex; i < code.length; i += 1) {
    if (code[i] === open) depth += 1;
    else if (code[i] === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Read `(params): Type` right after a declared name. */
function parseHeader(
  code: string,
  text: string,
  nameEnd: number,
): { params: ParamInfo[]; returnType: string; end: number } | null {
  const lead = /^\s*(?:<[^>(]*>\s*)?\(/.exec(code.slice(nameEnd, nameEnd + 200));
  if (!lead) return null;
  const open = nameEnd + lead[0].length - 1;
  const end = findBlockEnd(code, open);
  if (end < 0) return null;
  const innerCode = code.slice(open + 1, end - 1);
  const innerText = text.slice(open + 1, end - 1);
  const params: ParamInfo[] = [];
  let start = 0;
  for (const stop of [...topLevelOffsets(innerCode, ","), innerCode.length]) {
    const param = parseParam(innerCode.slice(start, stop), innerText.slice(start, stop));
    if (param) params.push(param);
    start = stop + 1;
  }
  const returnType = /^\s*:\s*([\w<>?[\]]+)/.exec(code.slice(end, end + 200))?.[1] ?? "Void";
  return { params, returnType, end };
}

function parseSdkMetadataFromSource(source: string): SdkMetadata {
  const { code } = maskAutolangSource(source);
  const services = new Map<string, SdkServiceInfo>();
  const enums = new Map<string, SdkEnumInfo>();
  const dtos = new Map<string, SdkDtoInfo>();
  const widgets = new Map<string, CallableSignature>();
  const functions = new Map<string, CallableSignature>();

  // 1. Enums
  for (const match of code.matchAll(/^enum\s+([A-Za-z_]\w*)(?:\s*\([^)]*\))?\s*\{([^}]*)\}/gm)) {
    const name = match[1];
    const members = parseEnumMembers(match[2]);
    enums.set(name, { name, members });
  }

  // 2. DTO classes: class Name(val ...)
  for (const match of code.matchAll(/^class\s+([A-Z]\w*)(?=\()/gm)) {
    const name = match[1];
    const header = parseHeader(code, source, match.index + match[0].length);
    if (!header || !/^[ \t\r]*(?:\n|$)/.test(code.slice(header.end))) continue;
    dtos.set(name, {
      name,
      fields: header.params,
      signatureText: formatSignature(name, header.params, name),
    });
  }

  // 3. Static services: class Os* { ... }
  for (const match of code.matchAll(/^class\s+(Os\w*)\s*\{/gm)) {
    const name = match[1];
    const openBrace = match.index + match[0].length - 1;
    const bodyEnd = findBlockEnd(code, openBrace);
    const methods: CallableSignature[] = [];
    for (const mMatch of code.slice(openBrace, bodyEnd < 0 ? undefined : bodyEnd).matchAll(/static\s+fun\s+(\w+)/g)) {
      const methodName = mMatch[1];
      if (methodName.startsWith("__")) continue;
      const header = parseHeader(code, source, openBrace + mMatch.index + mMatch[0].length);
      if (!header) continue;
      if (methods.some((item) => item.name === methodName)) continue;
      methods.push({
        name: methodName,
        owner: name,
        params: header.params,
        returnType: header.returnType,
        signatureText: formatSignature(methodName, header.params, header.returnType, name),
        kind: "method",
        doc: SERVICE_DOCS[name],
      });
    }
    services.set(name, { name, methods });
  }

  // 4. Top-level widgets & helper functions
  for (const match of code.matchAll(/^(?:@native\([^)]*\)\s*\n)?fun\s+(\w+)/gm)) {
    const fnName = match[1];
    if (fnName.startsWith("__")) continue;
    const header = parseHeader(code, source, match.index + match[0].length);
    if (!header) continue;
    const isWidget = /^[A-Z]/.test(fnName);
    const target = isWidget ? widgets : functions;
    if (target.has(fnName)) continue;
    target.set(fnName, {
      name: fnName,
      params: header.params,
      returnType: header.returnType,
      signatureText: formatSignature(fnName, header.params, header.returnType),
      kind: isWidget ? "widget" : "function",
    });
  }

  return { services, enums, dtos, widgets, functions };
}

let cachedSdk: SdkMetadata | null = null;

export function getAutolangSdkMetadata(): SdkMetadata {
  if (!cachedSdk) {
    cachedSdk = parseSdkMetadataFromSource(buildAllModulesSourceText());
  }
  return cachedSdk;
}

function isIdentChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9_@]/.test(ch);
}

export function getWordAtOffset(text: string, offset: number): { word: string; start: number; end: number } | null {
  const safe = Math.max(0, Math.min(offset, text.length));
  let start = safe;
  while (start > 0 && isIdentChar(text[start - 1])) start -= 1;
  let end = safe;
  while (end < text.length && isIdentChar(text[end])) end += 1;
  if (start === end) return null;
  return { word: text.slice(start, end), start, end };
}

export function getMemberAccessContext(
  text: string,
  offset: number,
): { owner: string; prefix: string; replaceStart: number } | null {
  const safe = Math.max(0, Math.min(offset, text.length));
  let i = safe;
  while (i > 0 && /[A-Za-z0-9_]/.test(text[i - 1])) i -= 1;
  const prefix = text.slice(i, safe);
  if (i > 0 && text[i - 1] === ".") {
    let ownerEnd = i - 1;
    let ownerStart = ownerEnd;
    while (ownerStart > 0 && /[A-Za-z0-9_]/.test(text[ownerStart - 1])) ownerStart -= 1;
    const owner = text.slice(ownerStart, ownerEnd);
    if (owner) {
      return { owner, prefix, replaceStart: i };
    }
  }
  return null;
}

interface ProjectSymbol {
  name: string;
  kind: SymbolKind;
  detail: string;
  path: string;
  line: number;
  column: number;
  callable?: CallableSignature;
  enumMembers?: string[];
}

/** `body` is masked code, so commas and names inside strings cannot appear. */
function parseEnumMembers(body: string): string[] {
  let flat = body;
  while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, " ");
  return flat
    .split(";")[0]
    .split(/[,\n]+/)
    .map((s) => /^\s*([A-Za-z_]\w*)\s*(?:=|$)/.exec(s)?.[1] ?? "")
    .filter(Boolean);
}

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastBreak = i;
    }
  }
  return { line, column: offset - lastBreak };
}

const symbolCache = new Map<string, { content: string; symbols: ProjectSymbol[] }>();

/** Every keystroke asks for the symbols of all files, and only one of them changed. */
function parseSymbolsInFile(path: string, content: string): ProjectSymbol[] {
  const cached = symbolCache.get(path);
  if (cached && cached.content === content) return cached.symbols;
  const symbols = scanSymbols(path, content);
  if (symbolCache.size >= 300) symbolCache.clear();
  symbolCache.set(path, { content, symbols });
  return symbols;
}

function scanSymbols(path: string, content: string): ProjectSymbol[] {
  const symbols: ProjectSymbol[] = [];
  const { code } = maskAutolangSource(content);

  const add = (
    nameStart: number,
    symbol: Pick<ProjectSymbol, "name" | "kind" | "detail" | "callable" | "enumMembers">,
  ) => {
    const pos = offsetToLineCol(content, nameStart);
    symbols.push({ ...symbol, path, line: pos.line, column: pos.column });
  };

  // Classes
  for (const match of code.matchAll(/(\bclass\s+)(\w+)/g)) {
    const name = match[2];
    const nameStart = match.index + match[1].length;
    const header = parseHeader(code, content, nameStart + name.length);
    add(nameStart, {
      name,
      kind: "class",
      detail: `class ${name}`,
      callable: header
        ? {
            name,
            params: header.params,
            returnType: name,
            signatureText: formatSignature(name, header.params, name),
            kind: "dto",
          }
        : undefined,
    });
  }

  // Functions
  for (const match of code.matchAll(/(\bfun\s+)(\w+)/g)) {
    const name = match[2];
    const nameStart = match.index + match[1].length;
    const header = parseHeader(code, content, nameStart + name.length);
    const params = header?.params ?? [];
    const returnType = header?.returnType ?? "Void";
    const signatureText = formatSignature(name, params, returnType);
    add(nameStart, {
      name,
      kind: "function",
      detail: signatureText,
      callable: { name, params, returnType, signatureText, kind: "function" },
    });
  }

  // Variables / properties
  for (const match of code.matchAll(/(\b(val|var)\s+)(\w+)(?:\s*:\s*([\w<>?[\]]+))?/g)) {
    const [, lead, keyword, name, type] = match;
    add(match.index + lead.length, {
      name,
      kind: "variable",
      detail: type ? `${keyword} ${name}: ${type}` : `${keyword} ${name}`,
    });
  }

  // Enums
  for (const match of code.matchAll(/(\benum\s+)([A-Za-z_]\w*)(?:\s*\([^)]*\))?\s*\{([^}]*)\}/g)) {
    const name = match[2];
    const enumMembers = parseEnumMembers(match[3]);
    add(match.index + match[1].length, {
      name,
      kind: "enum",
      detail: enumMembers.length > 0 ? `enum ${name} { ${enumMembers.join(", ")} }` : `enum ${name}`,
      enumMembers,
    });
  }

  return symbols;
}

interface ClassBlock {
  name: string;
  parent?: string;
  params: ParamInfo[];
  bodyStart: number;
  bodyEnd: number;
}

function findClassBlocks(code: string, text: string): ClassBlock[] {
  const blocks: ClassBlock[] = [];
  for (const match of code.matchAll(/\bclass\s+(\w+)/g)) {
    const nameEnd = match.index + match[0].length;
    const header = parseHeader(code, text, nameEnd);
    const rest = header ? header.end : nameEnd;
    const tail = /^\s*(?:extends\s+(\w+)[^{\n]*)?\{/.exec(code.slice(rest, rest + 400));
    if (!tail) continue;
    const open = rest + tail[0].length - 1;
    const end = findBlockEnd(code, open);
    blocks.push({
      name: match[1],
      parent: tail[1],
      params: header?.params ?? [],
      bodyStart: open + 1,
      bodyEnd: end < 0 ? code.length : end - 1,
    });
  }
  return blocks;
}

/** Members declared directly in a class body, not the locals of its methods. */
function classMembers(block: ClassBlock, code: string, text: string): CompletionItem[] {
  const items: CompletionItem[] = block.params.map((p) => ({
    label: p.name,
    insertText: p.name,
    kind: "property",
    detail: `${p.name}: ${p.type}`,
    documentation: block.name,
  }));
  let flat = "";
  let depth = 0;
  for (const ch of code.slice(block.bodyStart, block.bodyEnd).split("")) {
    if (ch === "}" || ch === ")") depth = Math.max(0, depth - 1);
    flat += depth === 0 || ch === "\n" ? ch : " ";
    if (ch === "{" || ch === "(") depth += 1;
  }
  for (const match of flat.matchAll(/(\bstatic\s+)?\b(fun|val|var)\s+(\w+)(?:\s*:\s*([\w<>?[\]]+))?/g)) {
    const [whole, isStatic, keyword, name, type] = match;
    if (isStatic || name.startsWith("__")) continue;
    if (keyword === "fun") {
      const header = parseHeader(code, text, block.bodyStart + match.index + whole.length);
      const params = header?.params ?? [];
      items.push({
        label: name,
        insertText: params.length > 0 ? `${name}(` : `${name}()`,
        kind: "method",
        detail: formatSignature(name, params, header?.returnType ?? "Void"),
        documentation: block.name,
      });
    } else {
      items.push({
        label: name,
        insertText: name,
        kind: "property",
        detail: type ? `${name}: ${type}` : name,
        documentation: block.name,
      });
    }
  }
  return items;
}

let sdkClassSource: { code: string; text: string; blocks: ClassBlock[] } | null = null;

function getThisMembers(text: string, offset: number, files: Record<string, string>): CompletionItem[] {
  const { code } = maskAutolangSource(text);
  const own = findClassBlocks(code, text);
  let block = own.filter((b) => offset >= b.bodyStart && offset <= b.bodyEnd).at(-1);
  let source = { code, text };
  const items = new Map<string, CompletionItem>();
  const visited = new Set<string>();
  while (block && !visited.has(block.name)) {
    visited.add(block.name);
    for (const item of classMembers(block, source.code, source.text)) {
      if (!items.has(item.label)) items.set(item.label, item);
    }
    const parent: string | undefined = block.parent;
    block = undefined;
    if (!parent) break;
    for (const content of [text, ...Object.values(files)]) {
      if (!content.includes(`class ${parent}`)) continue;
      const masked = maskAutolangSource(content).code;
      block = findClassBlocks(masked, content).find((b) => b.name === parent);
      if (block) {
        source = { code: masked, text: content };
        break;
      }
    }
    if (!block) {
      if (!sdkClassSource) {
        const sdkText = buildAllModulesSourceText();
        const sdkCode = maskAutolangSource(sdkText).code;
        sdkClassSource = { code: sdkCode, text: sdkText, blocks: findClassBlocks(sdkCode, sdkText) };
      }
      block = sdkClassSource.blocks.find((b) => b.name === parent);
      source = sdkClassSource;
    }
  }
  return [...items.values()];
}

function projectRootOf(path: string, files: Record<string, string>): string {
  const inApps = /^(?:.*\/)?Apps\/[^/]+\//.exec(path);
  if (inApps) return inApps[0];
  const manifest = Object.keys(files).find(
    (p) => p.endsWith("/manifest.json") && path.startsWith(p.slice(0, -"manifest.json".length)),
  );
  return manifest ? manifest.slice(0, -"manifest.json".length) : "";
}

/** Project files that `@import("...")` can name, keyed by module id. */
function projectModules(files: Record<string, string>, currentPath: string): Map<string, string> {
  const root = projectRootOf(currentPath, files);
  const modules = new Map<string, string>();
  for (const path of Object.keys(files)) {
    if (path === currentPath || !path.startsWith(root) || !path.toLowerCase().endsWith(".atl")) continue;
    modules.set(path.slice(root.length, -".atl".length), path);
  }
  return modules;
}

/** False while typing a comment or string text, where code suggestions only get in the way. */
export function canCompleteAt(text: string, offset: number): boolean {
  const before = text.slice(0, Math.max(0, offset));
  if (/@import\(\s*"[^"\n]*$/.test(before)) return !/^\s*\/\//.test(before.slice(before.lastIndexOf("\n") + 1));
  return maskAutolangSource(before).endsIn === "code";
}

/** Text to insert for an item, without repeating the `(` or `.` that already follows. */
export function completionInsertText(insertText: string, source: string, replaceEnd: number): string {
  const next = source[replaceEnd];
  if (next === "(") return insertText.replace(/\(\)?$/, "");
  if (next === ".") return insertText.replace(/\.$/, "");
  return insertText;
}

export function getCompletions(
  text: string,
  offset: number,
  projectFiles: Record<string, string> = {},
  currentPath = "main.atl",
): { items: CompletionItem[]; replaceStart: number; replaceEnd: number } {
  const sdk = getAutolangSdkMetadata();
  const safeOffset = Math.max(0, Math.min(offset, text.length));

  if (!canCompleteAt(text, safeOffset)) {
    return { items: [], replaceStart: safeOffset, replaceEnd: safeOffset };
  }

  // `@import("...")` module completion from the project and the shared Module Registry.
  const lineStart = text.lastIndexOf("\n", Math.max(0, safeOffset - 1)) + 1;
  const beforeCursor = text.slice(lineStart, safeOffset);
  const importMatch = /@import\(\s*"([^"]*)$/.exec(beforeCursor);
  if (importMatch) {
    const prefix = importMatch[1].toLowerCase();
    const replaceStart = safeOffset - importMatch[1].length;
    const items: CompletionItem[] = ALL_AUTOLANG_MODULES
      .filter((mod) => !mod.autoImport && (!prefix || mod.id.toLowerCase().startsWith(prefix)))
      .map((mod) => ({
        label: mod.id,
        insertText: mod.id,
        kind: "keyword",
        detail: `${mod.category.toUpperCase()} module`,
        documentation: mod.description,
      }));
    const own: CompletionItem[] = [...projectModules(projectFiles, currentPath)]
      .filter(([id]) => !prefix || id.toLowerCase().startsWith(prefix))
      .map(([id, path]) => ({
        label: id,
        insertText: id,
        kind: "keyword",
        detail: "Tệp trong dự án",
        documentation: path,
      }));
    items.unshift(...own);
    return { items, replaceStart, replaceEnd: safeOffset };
  }

  // Member completion: OsFs. / Tone. / etc.
  const memberCtx = getMemberAccessContext(text, safeOffset);
  if (memberCtx) {
    const needle = memberCtx.prefix.toLowerCase();
    const items: CompletionItem[] = [];

    if (memberCtx.owner === "this") {
      const members = getThisMembers(text, safeOffset, projectFiles).filter(
        (item) => !needle || item.label.toLowerCase().startsWith(needle),
      );
      return { items: members, replaceStart: memberCtx.replaceStart, replaceEnd: safeOffset };
    }

    const service = sdk.services.get(memberCtx.owner);
    if (service) {
      for (const method of service.methods) {
        if (!needle || method.name.toLowerCase().startsWith(needle)) {
          items.push({
            label: method.name,
            insertText: method.params.length > 0 ? `${method.name}(` : `${method.name}()`,
            kind: "method",
            detail: method.signatureText,
            documentation: method.doc,
          });
        }
      }
      return { items, replaceStart: memberCtx.replaceStart, replaceEnd: safeOffset };
    }

    const enumInfo = sdk.enums.get(memberCtx.owner);
    if (enumInfo) {
      for (const member of enumInfo.members) {
        if (!needle || member.toLowerCase().startsWith(needle)) {
          items.push({
            label: member,
            insertText: member,
            kind: "enum-member",
            detail: `${enumInfo.name}.${member}`,
          });
        }
      }
      return { items, replaceStart: memberCtx.replaceStart, replaceEnd: safeOffset };
    }

    const allFiles: Record<string, string> = { ...projectFiles, [currentPath]: text };
    for (const [path, content] of Object.entries(allFiles)) {
      const projectEnum = parseSymbolsInFile(path, content).find(
        (sym) => sym.kind === "enum" && sym.name === memberCtx.owner && sym.enumMembers,
      );
      if (projectEnum?.enumMembers) {
        for (const member of projectEnum.enumMembers) {
          if (!needle || member.toLowerCase().startsWith(needle)) {
            items.push({
              label: member,
              insertText: member,
              kind: "enum-member",
              detail: `${projectEnum.name}.${member}`,
              documentation: path === currentPath ? "Trong tệp hiện tại" : `Từ ${path}`,
            });
          }
        }
        return { items, replaceStart: memberCtx.replaceStart, replaceEnd: safeOffset };
      }
    }

    return { items: [], replaceStart: memberCtx.replaceStart, replaceEnd: safeOffset };
  }

  // Word completion
  let start = safeOffset;
  while (start > 0 && isIdentChar(text[start - 1])) start -= 1;
  const prefix = text.slice(start, safeOffset);
  const needle = prefix.toLowerCase();
  const items: CompletionItem[] = [];
  const seen = new Set<string>();

  const push = (item: CompletionItem) => {
    const key = `${item.kind}:${item.label}`;
    if (seen.has(key)) return;
    if (needle && !item.label.toLowerCase().startsWith(needle)) return;
    seen.add(key);
    items.push(item);
  };

  // Current file + project symbols first
  const allFiles: Record<string, string> = { ...projectFiles, [currentPath]: text };
  for (const [path, content] of Object.entries(allFiles)) {
    for (const sym of parseSymbolsInFile(path, content)) {
      push({
        label: sym.name,
        insertText: sym.kind === "function" ? `${sym.name}(` : sym.kind === "enum" ? `${sym.name}.` : sym.name,
        kind: sym.kind,
        detail: sym.detail,
        documentation: path === currentPath ? "Trong tệp hiện tại" : `Từ ${path}`,
      });
    }
  }

  // SDK Services
  for (const svc of sdk.services.values()) {
    push({
      label: svc.name,
      insertText: `${svc.name}.`,
      kind: "service",
      detail: `Dịch vụ tĩnh ${svc.name}`,
      documentation: SERVICE_DOCS[svc.name],
    });
  }

  // SDK Enums
  for (const en of sdk.enums.values()) {
    push({
      label: en.name,
      insertText: `${en.name}.`,
      kind: "enum",
      detail: `enum ${en.name} { ${en.members.join(", ")} }`,
    });
  }

  // SDK DTOs
  for (const dto of sdk.dtos.values()) {
    push({
      label: dto.name,
      insertText: dto.name,
      kind: "dto",
      detail: dto.signatureText,
    });
  }

  // SDK Widgets
  for (const widget of sdk.widgets.values()) {
    push({
      label: widget.name,
      insertText: widget.params.length > 0 ? `${widget.name}(` : `${widget.name}()`,
      kind: "widget",
      detail: widget.signatureText,
    });
  }

  // SDK helper functions
  for (const fn of sdk.functions.values()) {
    push({
      label: fn.name,
      insertText: fn.params.length > 0 ? `${fn.name}(` : `${fn.name}()`,
      kind: "function",
      detail: fn.signatureText,
    });
  }

  // Language keywords
  for (const kw of AUTOLANG_KEYWORDS) {
    push({
      label: kw,
      insertText: kw,
      kind: "keyword",
      detail: "Từ khóa Autolang",
    });
  }

  items.sort((a, b) => {
    const aExact = a.label.toLowerCase() === needle ? 0 : 1;
    const bExact = b.label.toLowerCase() === needle ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const aPrefix = a.label.startsWith(prefix) ? 0 : 1;
    const bPrefix = b.label.startsWith(prefix) ? 0 : 1;
    if (aPrefix !== bPrefix) return aPrefix - bPrefix;
    return a.label.localeCompare(b.label);
  });

  return { items: items.slice(0, 40), replaceStart: start, replaceEnd: safeOffset };
}

function resolveCallable(
  callee: string,
  text: string,
  projectFiles: Record<string, string>,
  currentPath: string,
): CallableSignature | undefined {
  const sdk = getAutolangSdkMetadata();
  if (callee.includes(".")) {
    const [owner, member] = callee.split(".");
    return sdk.services.get(owner)?.methods.find((m) => m.name === member);
  }
  const builtin = sdk.widgets.get(callee) ?? sdk.functions.get(callee);
  if (builtin) return builtin;
  const dto = sdk.dtos.get(callee);
  if (dto) {
    return {
      name: dto.name,
      params: dto.fields,
      returnType: dto.name,
      signatureText: dto.signatureText,
      kind: "dto",
    };
  }
  for (const [p, c] of Object.entries({ ...projectFiles, [currentPath]: text })) {
    const found = parseSymbolsInFile(p, c).find((s) => s.name === callee && s.callable);
    if (found?.callable) return found.callable;
  }
  return undefined;
}

export function getSignatureHelp(
  text: string,
  offset: number,
  projectFiles: Record<string, string> = {},
  currentPath = "main.atl",
): SignatureHelpInfo | null {
  const safe = Math.max(0, Math.min(offset, text.length));
  const { code } = maskAutolangSource(text.slice(0, safe));
  const open: { ch: string; at: number; commas: number; argStart: number }[] = [];
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === "(" || ch === "[" || ch === "{") open.push({ ch, at: i, commas: 0, argStart: i + 1 });
    else if (ch === ")" || ch === "]" || ch === "}") open.pop();
    else if (ch === "," && open.length > 0) {
      const top = open[open.length - 1];
      top.commas += 1;
      top.argStart = i + 1;
    }
  }

  for (let level = open.length - 1; level >= 0; level -= 1) {
    const frame = open[level];
    // The body of a lambda is code of its own, not an argument being typed.
    if (frame.ch === "{") return null;
    if (frame.ch === "[") continue;
    const before = code.slice(0, frame.at).trimEnd();
    const callee = /[A-Za-z0-9_.]+$/.exec(before)?.[0] ?? "";
    // Plain grouping parentheses: the call is further out.
    if (!callee) continue;
    if (/\b(?:fun|class|enum)\s+$/.test(before.slice(0, -callee.length))) return null;
    const callable = resolveCallable(callee, text, projectFiles, currentPath);
    if (!callable) return null;
    const named = /^\s*([A-Za-z_]\w*)\s*=(?![=>])/.exec(code.slice(frame.argStart))?.[1];
    const namedIndex = named ? callable.params.findIndex((p) => p.name === named) : -1;
    return {
      callable,
      activeParamIndex:
        namedIndex >= 0 ? namedIndex : Math.min(frame.commas, Math.max(0, callable.params.length - 1)),
      label: callable.signatureText,
    };
  }
  return null;
}

/** Name before the dot, when the word at `wordStart` is a member of something. */
function memberOwner(text: string, wordStart: number): string {
  if (text[wordStart - 1] !== ".") return "";
  return /[A-Za-z0-9_]+$/.exec(text.slice(0, wordStart - 1))?.[0] ?? "";
}

function isCodeWord(text: string, start: number): boolean {
  return /\S/.test(maskAutolangSource(text.slice(0, start + 1)).code[start] ?? "");
}

export function getHoverInfo(
  text: string,
  offset: number,
  projectFiles: Record<string, string> = {},
  currentPath = "main.atl",
): HoverInfo | null {
  const token = getWordAtOffset(text, offset);
  if (!token || !isCodeWord(text, token.start)) return null;
  const sdk = getAutolangSdkMetadata();

  const owner = memberOwner(text, token.start);
  if (owner) {
    const service = sdk.services.get(owner);
    if (service) {
      const method = service.methods.find((m) => m.name === token.word);
      if (method) {
        return {
          symbol: `${owner}.${method.name}`,
          kind: "method",
          signature: method.signatureText,
          documentation: method.doc,
        };
      }
    }
    const enumInfo = sdk.enums.get(owner);
    if (enumInfo && enumInfo.members.includes(token.word)) {
      return {
        symbol: `${owner}.${token.word}`,
        kind: "enum-member",
        signature: `${owner}.${token.word}: ${owner}`,
      };
    }
    // A member the SDK does not have is not some other symbol with the same name.
    if (service || enumInfo) return null;
  }

  const service = sdk.services.get(token.word);
  if (service) {
    return {
      symbol: service.name,
      kind: "service",
      signature: `class ${service.name} (${service.methods.length} phương thức)`,
      documentation: SERVICE_DOCS[service.name],
    };
  }

  const enumInfo = sdk.enums.get(token.word);
  if (enumInfo) {
    return {
      symbol: enumInfo.name,
      kind: "enum",
      signature: `enum ${enumInfo.name} { ${enumInfo.members.join(", ")} }`,
    };
  }

  const dto = sdk.dtos.get(token.word);
  if (dto) {
    return {
      symbol: dto.name,
      kind: "dto",
      signature: dto.signatureText,
    };
  }

  const widget = sdk.widgets.get(token.word);
  if (widget) {
    return {
      symbol: widget.name,
      kind: "widget",
      signature: widget.signatureText,
      documentation: "Thành phần giao diện chuẩn của Autolang",
    };
  }

  const fn = sdk.functions.get(token.word);
  if (fn) {
    return {
      symbol: fn.name,
      kind: "function",
      signature: fn.signatureText,
    };
  }

  // Project symbol hover
  const allFiles = { ...projectFiles, [currentPath]: text };
  for (const [path, content] of Object.entries(allFiles)) {
    const sym = parseSymbolsInFile(path, content).find((s) => s.name === token.word);
    if (sym) {
      return {
        symbol: sym.name,
        kind: sym.kind,
        signature: sym.detail,
        documentation: path === currentPath ? `Khai báo tại dòng ${sym.line}` : `Khai báo tại ${path}:${sym.line}`,
      };
    }
  }

  return null;
}

export function findDefinition(
  text: string,
  offset: number,
  projectFiles: Record<string, string> = {},
  currentPath = "main.atl",
): DefinitionLocation | null {
  const token = getWordAtOffset(text, offset);
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  const lineEnd = text.indexOf("\n", offset);
  const importId = /^\s*@import\(\s*"([^"]+)"/.exec(text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd))?.[1];
  if (importId) {
    const path = projectModules(projectFiles, currentPath).get(importId.replace(/\.atl$/, ""));
    return path ? { path, line: 1, column: 1, length: 0, symbol: importId, kind: "keyword" } : null;
  }
  if (!token || !isCodeWord(text, token.start)) return null;
  const owner = memberOwner(text, token.start);
  const sdk = getAutolangSdkMetadata();
  if (owner && (sdk.services.has(owner) || sdk.enums.has(owner))) return null;

  // Prefer current file first
  const localHit = parseSymbolsInFile(currentPath, text).find((s) => s.name === token.word);
  if (localHit) {
    return {
      path: currentPath,
      line: localHit.line,
      column: localHit.column,
      length: token.word.length,
      symbol: localHit.name,
      kind: localHit.kind,
    };
  }

  for (const [path, content] of Object.entries(projectFiles)) {
    if (path === currentPath) continue;
    const hit = parseSymbolsInFile(path, content).find((s) => s.name === token.word);
    if (hit) {
      return {
        path,
        line: hit.line,
        column: hit.column,
        length: token.word.length,
        symbol: hit.name,
        kind: hit.kind,
      };
    }
  }

  return null;
}

/** Start offsets of `symbol` as an identifier, outside comments and string text. */
function identifierOffsets(symbol: string, content: string): number[] {
  if (!content.includes(symbol)) return [];
  const { code } = maskAutolangSource(content);
  return [...code.matchAll(new RegExp(`\\b${symbol}\\b`, "g"))].map((match) => match.index);
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Vietnamese reason why `name` cannot be used as an identifier, or null. */
export function identifierProblem(name: string): string | null {
  if (!IDENTIFIER.test(name)) return "Tên chỉ gồm chữ cái không dấu, chữ số và dấu gạch dưới, không bắt đầu bằng chữ số.";
  if (AUTOLANG_RESERVED_WORDS.has(name) || AUTOLANG_KEYWORDS.includes(name)) {
    return `"${name}" là từ khóa hoặc kiểu có sẵn của Autolang.`;
  }
  return null;
}

export function findAllReferences(
  symbol: string,
  projectFiles: Record<string, string>,
): ReferenceLocation[] {
  if (!IDENTIFIER.test(symbol)) return [];
  const results: ReferenceLocation[] = [];
  for (const [path, content] of Object.entries(projectFiles)) {
    const offsets = identifierOffsets(symbol, content);
    if (offsets.length === 0) continue;
    const lines = content.split("\n");
    for (const offset of offsets) {
      const { line, column } = offsetToLineCol(content, offset);
      results.push({ path, line, column, length: symbol.length, lineText: lines[line - 1] });
    }
  }
  return results;
}

export function renameSymbolAcrossFiles(
  symbol: string,
  newName: string,
  projectFiles: Record<string, string>,
): { updatedFiles: Record<string, string>; changeCount: number; reason?: string } {
  const refuse = (reason: string) => ({ updatedFiles: {}, changeCount: 0, reason });
  if (!IDENTIFIER.test(symbol) || symbol === newName) return refuse("Tên mới phải khác tên cũ.");
  const problem = identifierProblem(newName);
  if (problem) return refuse(problem);
  // This rename goes by text, so two symbols with one name could never be told apart again.
  const clash = Object.keys(projectFiles).find((path) => identifierOffsets(newName, projectFiles[path]).length > 0);
  if (clash) return refuse(`Tên "${newName}" đã được dùng trong ${clash}.`);

  const updatedFiles: Record<string, string> = {};
  let changeCount = 0;
  for (const [path, content] of Object.entries(projectFiles)) {
    const offsets = identifierOffsets(symbol, content);
    if (offsets.length === 0) continue;
    let next = "";
    let last = 0;
    for (const offset of offsets) {
      next += content.slice(last, offset) + newName;
      last = offset + symbol.length;
    }
    updatedFiles[path] = next + content.slice(last);
    changeCount += offsets.length;
  }
  if (changeCount === 0) return refuse(`Không tìm thấy "${symbol}" trong dự án.`);
  return { updatedFiles, changeCount };
}
