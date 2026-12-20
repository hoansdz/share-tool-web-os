import { ALL_AUTOLANG_MODULES, buildAllModulesSourceText } from "@/runtime/worker/engine/autolang/framework/registry";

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

function splitParamsTopLevel(raw: string): string[] {
  const result: string[] = [];
  let depthAngle = 0;
  let depthParen = 0;
  let depthBracket = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let start = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inSingle || inDouble) {
      if (ch === "\\") escaped = true;
      else if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === "<") depthAngle += 1;
    else if (ch === ">") depthAngle = Math.max(0, depthAngle - 1);
    else if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1);
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "," && depthAngle === 0 && depthParen === 0 && depthBracket === 0) {
      const slice = raw.slice(start, i).trim();
      if (slice) result.push(slice);
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) result.push(tail);
  return result;
}

function parseParam(raw: string): ParamInfo {
  const cleaned = raw.replace(/^\s*(val|var)\s+/, "").trim();
  const eqIdx = findTopLevelChar(cleaned, "=");
  const left = (eqIdx >= 0 ? cleaned.slice(0, eqIdx) : cleaned).trim();
  const defaultValue = eqIdx >= 0 ? cleaned.slice(eqIdx + 1).trim() : undefined;
  const colonIdx = findTopLevelChar(left, ":");
  if (colonIdx < 0) {
    return { name: left, type: "Any", defaultValue };
  }
  return {
    name: left.slice(0, colonIdx).trim(),
    type: left.slice(colonIdx + 1).trim(),
    defaultValue,
  };
}

function findTopLevelChar(text: string, target: string): number {
  let depthAngle = 0;
  let depthParen = 0;
  let depthBracket = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "<") depthAngle += 1;
    else if (ch === ">") depthAngle = Math.max(0, depthAngle - 1);
    else if (ch === "(") depthParen += 1;
    else if (ch === ")") depthParen = Math.max(0, depthParen - 1);
    else if (ch === "[") depthBracket += 1;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === target && depthAngle === 0 && depthParen === 0 && depthBracket === 0) {
      return i;
    }
  }
  return -1;
}

function formatSignature(name: string, params: ParamInfo[], returnType: string, owner?: string): string {
  const paramStr = params
    .map((p) => `${p.name}: ${p.type}${p.defaultValue !== undefined ? ` = ${p.defaultValue}` : ""}`)
    .join(", ");
  const prefix = owner ? `${owner}.` : "";
  return `${prefix}${name}(${paramStr}): ${returnType}`;
}

function extractMatchingBlock(source: string, openBraceIndex: number): string {
  let depth = 0;
  for (let i = openBraceIndex; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBraceIndex + 1, i);
      }
    }
  }
  return source.slice(openBraceIndex + 1);
}

function parseParamsFromHeader(lineAfterName: string): { params: ParamInfo[]; rest: string } | null {
  const openIdx = lineAfterName.indexOf("(");
  if (openIdx < 0) return null;
  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < lineAfterName.length; i += 1) {
    const ch = lineAfterName[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx < 0) return null;
  const rawParams = lineAfterName.slice(openIdx + 1, closeIdx);
  const params = rawParams.trim() ? splitParamsTopLevel(rawParams).map(parseParam) : [];
  return { params, rest: lineAfterName.slice(closeIdx + 1) };
}

function parseSdkMetadataFromSource(source: string): SdkMetadata {
  const services = new Map<string, SdkServiceInfo>();
  const enums = new Map<string, SdkEnumInfo>();
  const dtos = new Map<string, SdkDtoInfo>();
  const widgets = new Map<string, CallableSignature>();
  const functions = new Map<string, CallableSignature>();

  // 1. Enums
  for (const match of source.matchAll(/^enum\s+([A-Za-z_]\w*)(?:\s*\([^)]*\))?\s*\{([^}]*)\}/gm)) {
    const name = match[1];
    const members = parseEnumMembers(match[2]);
    enums.set(name, { name, members });
  }

  // 2. DTO classes: class Name(val ...)
  for (const match of source.matchAll(/^class\s+([A-Z]\w*)\(([^)]*)\)\s*$/gm)) {
    const name = match[1];
    const fields = match[2].trim() ? splitParamsTopLevel(match[2]).map(parseParam) : [];
    dtos.set(name, {
      name,
      fields,
      signatureText: formatSignature(name, fields, name),
    });
  }

  // 3. Static services: class Os* { ... }
  for (const match of source.matchAll(/^class\s+(Os\w*)\s*\{/gm)) {
    const name = match[1];
    const openBrace = (match.index ?? 0) + match[0].length - 1;
    const body = extractMatchingBlock(source, openBrace);
    const methods: CallableSignature[] = [];
    for (const mMatch of body.matchAll(/static\s+fun\s+(\w+)/g)) {
      const methodName = mMatch[1];
      if (methodName.startsWith("__")) continue;
      const tail = body.slice((mMatch.index ?? 0) + mMatch[0].length);
      const parsed = parseParamsFromHeader(tail);
      if (!parsed) continue;
      const retMatch = parsed.rest.match(/^\s*:\s*([\w<>?\[\]]+)/);
      const returnType = retMatch ? retMatch[1] : "Void";
      if (methods.some((item) => item.name === methodName)) continue;
      methods.push({
        name: methodName,
        owner: name,
        params: parsed.params,
        returnType,
        signatureText: formatSignature(methodName, parsed.params, returnType, name),
        kind: "method",
        doc: SERVICE_DOCS[name],
      });
    }
    services.set(name, { name, methods });
  }

  // 4. Top-level widgets & helper functions
  for (const match of source.matchAll(/^(?:@native\([^)]*\)\s*\n)?fun\s+(\w+)/gm)) {
    const fnName = match[1];
    if (fnName.startsWith("__")) continue;
    const tail = source.slice((match.index ?? 0) + match[0].length);
    const parsed = parseParamsFromHeader(tail);
    if (!parsed) continue;
    const retMatch = parsed.rest.match(/^\s*:\s*([\w<>?\[\]]+)/);
    const returnType = retMatch ? retMatch[1] : "Void";
    const isWidget = /^[A-Z]/.test(fnName);
    const target = isWidget ? widgets : functions;
    if (target.has(fnName)) continue;
    target.set(fnName, {
      name: fnName,
      params: parsed.params,
      returnType,
      signatureText: formatSignature(fnName, parsed.params, returnType),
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

function parseEnumMembers(body: string): string[] {
  return body
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*/g, "")
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .map((s) => s.match(/^([A-Za-z_][A-Za-z0-9_]*)(?:\s*(?:=|\(|$))/)?.[1] ?? "")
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

function parseSymbolsInFile(path: string, content: string): ProjectSymbol[] {
  const symbols: ProjectSymbol[] = [];

  // Classes
  for (const match of content.matchAll(/\bclass\s+(\w+)/g)) {
    const name = match[1];
    const pos = offsetToLineCol(content, (match.index ?? 0) + match[0].indexOf(name));
    symbols.push({
      name,
      kind: "class",
      detail: `class ${name}`,
      path,
      line: pos.line,
      column: pos.column,
    });
  }

  // Functions
  for (const match of content.matchAll(/\bfun\s+(\w+)/g)) {
    const name = match[1];
    const nameIdx = (match.index ?? 0) + match[0].indexOf(name);
    const tail = content.slice(nameIdx + name.length);
    const parsed = parseParamsFromHeader(tail);
    const retMatch = parsed?.rest.match(/^\s*:\s*([\w<>?\[\]]+)/);
    const returnType = retMatch ? retMatch[1] : "Void";
    const params = parsed?.params ?? [];
    const signatureText = formatSignature(name, params, returnType);
    const pos = offsetToLineCol(content, nameIdx);
    symbols.push({
      name,
      kind: "function",
      detail: signatureText,
      path,
      line: pos.line,
      column: pos.column,
      callable: {
        name,
        params,
        returnType,
        signatureText,
        kind: "function",
      },
    });
  }

  // Variables / properties
  for (const match of content.matchAll(/\b(val|var)\s+(\w+)(?:\s*:\s*([\w<>?\[\]]+))?/g)) {
    const keyword = match[1];
    const name = match[2];
    const type = match[3] ?? "";
    const nameIdx = (match.index ?? 0) + match[0].indexOf(name);
    const pos = offsetToLineCol(content, nameIdx);
    symbols.push({
      name,
      kind: "variable",
      detail: type ? `${keyword} ${name}: ${type}` : `${keyword} ${name}`,
      path,
      line: pos.line,
      column: pos.column,
    });
  }

  // Enums
  for (const match of content.matchAll(/\benum\s+([A-Za-z_]\w*)(?:\s*\([^)]*\))?\s*\{([^}]*)\}/g)) {
    const name = match[1];
    const enumMembers = parseEnumMembers(match[2]);
    const pos = offsetToLineCol(content, (match.index ?? 0) + match[0].indexOf(name));
    symbols.push({
      name,
      kind: "enum",
      detail: enumMembers.length > 0 ? `enum ${name} { ${enumMembers.join(", ")} }` : `enum ${name}`,
      path,
      line: pos.line,
      column: pos.column,
      enumMembers,
    });
  }

  return symbols;
}

export function getCompletions(
  text: string,
  offset: number,
  projectFiles: Record<string, string> = {},
  currentPath = "main.atl",
): { items: CompletionItem[]; replaceStart: number; replaceEnd: number } {
  const sdk = getAutolangSdkMetadata();
  const safeOffset = Math.max(0, Math.min(offset, text.length));

  // `@import("...")` module completion from the shared Module Registry.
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
    return { items, replaceStart, replaceEnd: safeOffset };
  }

  // Member completion: OsFs. / Tone. / etc.
  const memberCtx = getMemberAccessContext(text, safeOffset);
  if (memberCtx) {
    const needle = memberCtx.prefix.toLowerCase();
    const items: CompletionItem[] = [];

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

export function getSignatureHelp(
  text: string,
  offset: number,
  projectFiles: Record<string, string> = {},
  currentPath = "main.atl",
): SignatureHelpInfo | null {
  const safe = Math.max(0, Math.min(offset, text.length));
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let commaCount = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = safe - 1; i >= 0; i -= 1) {
    const ch = text[i];
    const prev = text[i - 1];
    if (inSingle) {
      if (ch === "'" && prev !== "\\") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && prev !== "\\") inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === ")") depthParen += 1;
    else if (ch === "]") depthBracket += 1;
    else if (ch === "}") depthBrace += 1;
    else if (ch === "(") {
      if (depthParen > 0) {
        depthParen -= 1;
      } else {
        // Found enclosing call!
        let end = i;
        while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
        let start = end;
        while (start > 0 && /[A-Za-z0-9_.]/.test(text[start - 1])) start -= 1;
        const callee = text.slice(start, end);
        if (!callee) return null;

        const sdk = getAutolangSdkMetadata();
        let callable: CallableSignature | undefined;
        if (callee.includes(".")) {
          const [owner, member] = callee.split(".");
          callable = sdk.services.get(owner)?.methods.find((m) => m.name === member);
        } else {
          callable = sdk.widgets.get(callee) ?? sdk.functions.get(callee);
          if (!callable) {
            const dto = sdk.dtos.get(callee);
            if (dto) {
              callable = {
                name: dto.name,
                params: dto.fields,
                returnType: dto.name,
                signatureText: dto.signatureText,
                kind: "dto",
              };
            }
          }
          if (!callable) {
            const allFiles = { ...projectFiles, [currentPath]: text };
            for (const [p, c] of Object.entries(allFiles)) {
              const found = parseSymbolsInFile(p, c).find((s) => s.name === callee && s.callable);
              if (found?.callable) {
                callable = found.callable;
                break;
              }
            }
          }
        }

        if (!callable) return null;
        return {
          callable,
          activeParamIndex: Math.min(commaCount, Math.max(0, callable.params.length - 1)),
          label: callable.signatureText,
        };
      }
    } else if (ch === "[") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "{") depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === "," && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      commaCount += 1;
    }
  }
  return null;
}

export function getHoverInfo(
  text: string,
  offset: number,
  projectFiles: Record<string, string> = {},
  currentPath = "main.atl",
): HoverInfo | null {
  const token = getWordAtOffset(text, offset);
  if (!token) return null;
  const sdk = getAutolangSdkMetadata();

  // Check if preceded by Owner.
  if (token.start > 1 && text[token.start - 1] === ".") {
    let ownerStart = token.start - 1;
    while (ownerStart > 0 && /[A-Za-z0-9_]/.test(text[ownerStart - 1])) ownerStart -= 1;
    const owner = text.slice(ownerStart, token.start - 1);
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
  if (!token) return null;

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

export function findAllReferences(
  symbol: string,
  projectFiles: Record<string, string>,
): ReferenceLocation[] {
  if (!symbol || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(symbol)) return [];
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\b${escaped}\\b`, "g");
  const results: ReferenceLocation[] = [];

  for (const [path, content] of Object.entries(projectFiles)) {
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i];
      regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(lineText)) !== null) {
        results.push({
          path,
          line: i + 1,
          column: match.index + 1,
          length: symbol.length,
          lineText,
        });
      }
    }
  }
  return results;
}

export function renameSymbolAcrossFiles(
  symbol: string,
  newName: string,
  projectFiles: Record<string, string>,
): { updatedFiles: Record<string, string>; changeCount: number } {
  if (!symbol || !newName || symbol === newName) {
    return { updatedFiles: {}, changeCount: 0 };
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(symbol) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) {
    return { updatedFiles: {}, changeCount: 0 };
  }
  const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\b${escaped}\\b`, "g");
  const updatedFiles: Record<string, string> = {};
  let changeCount = 0;

  for (const [path, content] of Object.entries(projectFiles)) {
    let fileCount = 0;
    const next = content.replace(regex, () => {
      fileCount += 1;
      return newName;
    });
    if (fileCount > 0) {
      updatedFiles[path] = next;
      changeCount += fileCount;
    }
  }
  return { updatedFiles, changeCount };
}
