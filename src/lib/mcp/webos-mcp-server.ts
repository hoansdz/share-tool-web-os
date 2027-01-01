import { listBuiltInApps, nativeManifest } from "@/apps/registry";
import { editorAliases, editorAppId } from "@/lib/editor-links";
import { inspect, inspectorTools, testSteps } from "./inspector";
import { stepsSchema } from "./scenario";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, readdirSync, readFileSync, lstatSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { compileInWorker as checkAutolangSyntaxAndTypes, partialCheckInWorker, previewInWorker as runAppPreviewInternal } from "./worker-client";
import {
  buildProjectManifest,
  PROJECT_TEMPLATES,
  validateProjectFiles,
} from "@/apps/native/studio/templates";
import { foldSearchText } from "@/lib/search-text";
import { TERMINAL_OWNER_ID } from "@/lib/terminal-owner";
import { buildAllModulesSourceText } from "@/runtime/worker/engine/autolang/framework/registry";
import { parseManifest, stringifyManifest, type ToolManifest } from "@/runtime/contracts/manifest";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const SUPPORTED_MCP_PROTOCOLS = new Set(["2025-03-26", "2024-11-05"]);
const SERVER_INFO = {
  name: "webos-autolang-mcp",
  version: "1.0.0",
};

const MAX_PROJECT_FILES = 40;
const MAX_PROJECT_BYTES = 512 * 1024;
const RESERVED_APP_IDS = new Set([...listBuiltInApps().map(app => app.id),...editorAliases]);
const APP_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;

export interface WebosMcpOptions {
  publicAppsDir?: string;
  guidePath?: string;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface StoredAutolangApp {
  id: string;
  appId: string;
  name: string;
  source: "studio" | "public";
  manifest: ToolManifest;
  files: Record<string, string>;
}

export const MCP_RESOURCE_DEFS = [
  {
    uri: "webos://docs/autolang-guide",
    name: "WebOS Autolang Agent Guide",
    description:
      "Hướng dẫn đầy đủ cho Agent viết ứng dụng Autolang: dịch vụ tĩnh Os*, enum, Widget, quy tắc compiler 0.0.41 và quy trình kiểm thử.",
    mimeType: "text/markdown",
  },
  {
    uri: "webos://sdk/autolang-api",
    name: "WebOS Autolang SDK Declarations",
    description:
      "Khai báo chuẩn hiện hành của thư viện os_sdk (Os*, DTO, Enum) và app_framework (Application, Widget).",
    mimeType: "text/plain",
  },
] as const;

export const MCP_TOOL_DEFS = [
  {
    name: "get_autolang_guide",
    description:
      "Đọc tài liệu chuẩn AUTOLANG_AGENT_GUIDE.md để nắm rõ API tĩnh Os*, enum, Widget và các quy tắc compiler trước khi viết mã.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Từ khóa tùy chọn để lọc nhanh các mục liên quan trong hướng dẫn.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_autolang_apps",
    description:
      "Liệt kê các ứng dụng Autolang có sẵn trong App Studio và thư mục public/apps.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["all", "studio", "public"],
          description: "Lọc theo nguồn: all (mặc định), studio hoặc public.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_autolang_app",
    description: "Đọc manifest.json và toàn bộ các tệp .atl của một ứng dụng Autolang theo id.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Mã ứng dụng cần đọc (ví dụ notepad-pro, note, public/mock-api-tester).",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "compile_autolang",
    description:
      "Biên dịch kiểm tra cú pháp và kiểu Autolang. Hỗ trợ kiểm tra dự án gửi lên qua `files`, một `appId` có sẵn, hoặc toàn bộ ứng dụng nếu bỏ trống.",
    inputSchema: {
      type: "object",
      properties: {
        appId: { type: "string", description: "Mã ứng dụng tích hợp cần kiểm tra." },
        id: { type: "string", description: "Tên định danh tùy chọn cho mã gửi lên." },
        entryFile: { type: "string", description: "Tệp khởi chạy chính (mặc định main.atl)." },
        files: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Bản đồ đường dẫn tương đối -> nội dung mã nguồn .atl.",
        },
        partial: {
          type: "boolean",
          description:
            "Dùng với `files` khi tệp entry còn đang viết dở: khối chưa đóng được coi như đóng ở cuối, trả về khối còn mở và lỗi nào có thể tự hết khi viết tiếp (`provisional`). Bản hoàn chỉnh vẫn phải biên dịch lại không có `partial`.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "run_autolang_preview",
    description:
      "Biên dịch và chạy thử ứng dụng Autolang trong sandbox giả lập RAM, hỗ trợ mô phỏng sự kiện UI hoặc tham số CLI và trả về UI schema đã kiểm tra.",
    inputSchema: {
      type: "object",
      properties: {
        appId: { type: "string", description: "Chạy thử ứng dụng có sẵn nếu không truyền files." },
        entryFile: { type: "string", description: "Tệp khởi chạy (mặc định main.atl)." },
        files: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Bản đồ đường dẫn -> nội dung tệp .atl.",
        },
        mode: { type: "string", enum: ["gui", "cli", "hybrid"] },
        terminal: {
          type: "object",
          properties: { commands: { type: "array", items: { type: "string" } } },
        },
        args: {
          type: "array",
          items: { type: "string" },
          description: "Tham số dòng lệnh nếu chạy chế độ CLI.",
        },
        seedFiles: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Tệp giả lập có sẵn trong thư mục ~/ để ứng dụng đọc thử.",
        },
        events: {
          type: "array",
          description: "Chuỗi sự kiện người dùng cần gửi sau lượt dựng đầu tiên.",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["click", "change", "contextmenu"] },
              nodeId: { type: "string" },
              value: { type: "string" },
            },
            required: ["type", "nodeId"],
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_autolang_app",
    description:
      "Tạo mới (hoặc cập nhật khi overwrite=true) ứng dụng Autolang hoàn chỉnh vào public/apps/<id>/. Tự động biên dịch sạch và chạy thử thành công trước khi lưu xuống đĩa.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Slug ứng dụng (chữ thường, số, gạch nối, 2-40 ký tự, bắt đầu bằng chữ cái).",
        },
        name: { type: "string", description: "Tên hiển thị của ứng dụng." },
        version: { type: "string", minLength: 1, maxLength: 32 },
        description: { type: "string" },
        authorName: { type: "string" },
        icon: {
          type: "string",
          enum: ["notebook", "plug", "folder", "editor", "terminal", "store", "settings", "monitor"],
        },
        entryFile: { type: "string", description: "Mặc định main.atl." },
        mode: { type: "string", enum: ["gui", "cli", "hybrid"] },
        terminal: {
          type: "object",
          properties: { commands: { type: "array", items: { type: "string" } } },
        },
        supportsMobile: { type: "boolean" },
        fsPaths: { type: "array", items: { type: "string" } },
        netOrigins: { type: "array", items: { type: "string" } },
        ui: {
          type: "object",
          properties: {
            width: { type: "number" },
            height: { type: "number" },
            minWidth: { type: "number" },
            minHeight: { type: "number" },
          },
        },
        overwrite: { type: "boolean" },
        steps: testSteps,
        seedFiles: {type:"object",additionalProperties:{type:"string"}},
        launchPath: {type:"string"},
        expectedRevision: { type: "string", description: "Required for overwrite. Use revision from read_autolang_app." },
        files: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Bản đồ đường dẫn tệp .atl tương đối -> mã nguồn Autolang.",
        },
      },
      required: ["id", "name", "files"],
      additionalProperties: false,
    },
  },
  ...inspectorTools,
  {
    name:"list_app_registry",
    description:"List server-visible native apps, Studio templates, aliases and public packages, including QuickJS. Private installed files remain on the device.",
    inputSchema:{type:"object",properties:{},additionalProperties:false},
  },
  {
    name:"list_app_versions", description:"Current revision and saved revisions of a public MCP app.",
    inputSchema:{type:"object",properties:{id:{type:"string"}},required:["id"],additionalProperties:false},
  },
  {
    name:"rollback_app", description:"Restore a previously validated revision. Requires overwrite credentials.",
    inputSchema:{type:"object",properties:{id:{type:"string"},revision:{type:"string"},expectedRevision:{type:"string"}},
      required:["id","revision","expectedRevision"],additionalProperties:false},
  },
] as const;

function resolvePaths(options?: WebosMcpOptions) {
  return {
    publicAppsDir: options?.publicAppsDir ?? resolve(process.cwd(), "public/apps"),
    guidePath: options?.guidePath ?? resolve(process.cwd(), "AUTOLANG_AGENT_GUIDE.md"),
  };
}

function collectAtlRecursive(rootDir: string, currentDir: string, out: Record<string, string>) {
  for (const name of readdirSync(currentDir)) {
    const full = resolve(currentDir, name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) throw new Error("Unsupported link");
    if (stat.isDirectory()) {
      collectAtlRecursive(rootDir, full, out);
    } else if (name.toLowerCase().endsWith(".atl")) {
      const rel = relative(rootDir, full).replace(/\\/g, "/");
      out[rel] = readFileSync(full, "utf8");
    }
  }
}

function collectStoredApps(publicAppsDir: string): StoredAutolangApp[] {
  const out: StoredAutolangApp[] = [];

  for (const tpl of PROJECT_TEMPLATES) {
    if (tpl.engine !== "autolang") continue;
    const manifest = buildProjectManifest({
      id: tpl.id,
      name: tpl.name,
      authorName: tpl.author,
      engine: tpl.engine,
      entry: tpl.entry,
      description: tpl.description,
      mode: tpl.mode,
      fsPaths: tpl.fsPaths,
      multiInstance: tpl.multiInstance,
      supportsMobile: tpl.supportsMobile,
      ui: tpl.ui,
      fileAssociations: tpl.fileAssociations,
      terminal: tpl.terminal,
    });
    out.push({
      id: tpl.id,
      appId: tpl.id,
      name: tpl.name,
      source: "studio",
      manifest,
      files: { ...tpl.files },
    });
  }

  if (existsSync(publicAppsDir)) {
    for (const dirName of readdirSync(publicAppsDir).sort((a, b) => a.localeCompare(b))) {
      if (dirName.startsWith(".")) continue;
      const appDir = resolve(publicAppsDir, dirName);
      if (!lstatSync(appDir).isDirectory()) continue;
      const manifestPath = resolve(appDir, "manifest.json");
      if (!existsSync(manifestPath)) continue;
      try {
        const manifest = parseManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
        if (manifest.engine !== "autolang") continue;
        const files: Record<string, string> = {};
        collectAtlRecursive(appDir, appDir, files);
        out.push({
          id: `public/${dirName}`,
          appId: manifest.id,
          name: manifest.name,
          source: "public",
          manifest,
          files,
        });
      } catch {
        /* ignore broken package */
      }
    }
  }

  return out;
}

function sanitizeSourceFiles(
  rawFiles: unknown,
  entryFile: string,
  options?: { requireAtlOnly?: boolean },
): Record<string, string> {
  if (!rawFiles || typeof rawFiles !== "object" || Array.isArray(rawFiles)) {
    throw new Error("Trường files phải là đối tượng ánh xạ đường dẫn -> nội dung.");
  }

  const entries = Object.entries(rawFiles as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_PROJECT_FILES) {
    throw new Error(`Số lượng tệp phải nằm trong khoảng 1 đến ${MAX_PROJECT_FILES}.`);
  }

  const clean: Record<string, string> = {};
  let totalBytes = 0;

  for (const [rawPath, content] of entries) {
    const rel = rawPath.replace(/\\/g, "/").trim();
    if (!rel || rel.startsWith("/") || rel.includes("..") || rel.includes("\0")) {
      throw new Error(`Đường dẫn tệp không hợp lệ: "${rawPath}".`);
    }
    if (rel === "manifest.json") {
      throw new Error("Không truyền manifest.json trong files; hệ thống tự tạo và xác thực manifest.");
    }
    if (options?.requireAtlOnly && !rel.toLowerCase().endsWith(".atl")) {
      throw new Error(`Chỉ cho phép tệp .atl trong gói Autolang: "${rel}".`);
    }
    if (typeof content !== "string") {
      throw new Error(`Nội dung tệp "${rel}" phải là chuỗi.`);
    }
    totalBytes += Buffer.byteLength(content, "utf8");
    if (totalBytes > MAX_PROJECT_BYTES) {
      throw new Error("Tổng dung lượng mã nguồn vượt quá giới hạn 512 KB.");
    }
    if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.atl$/.test(rel) || rel.length > 256 ||
        Object.keys(clean).some(path => path.toLowerCase() === rel.toLowerCase())) {
      throw new Error(`Invalid or duplicate module path: ${rel}`);
    }
    clean[rel] = content;
  }

  if (!Object.hasOwn(clean, entryFile)) {
    throw new Error(`Không tìm thấy tệp khởi chạy "${entryFile}" trong files.`);
  }

  return clean;
}

function revision(manifest: ToolManifest, files: Record<string, string>) {
  return createHash("sha256").update(JSON.stringify([manifest, Object.entries(files).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0)] )).digest("hex");
}

/** Packages written by this server carry the owner id (older ones are recognised by their module list). */
function isMcpPackage(manifest: ToolManifest) {
  return manifest.author.id === TERMINAL_OWNER_ID || Boolean(manifest.modules);
}

function archiveDirectory(root:string, id:string) {
  const base = resolve(root) === resolve(process.cwd(),"public/apps")
    ? resolve(process.cwd(),".webos-data/mcp-history") : resolve(root,".history");
  return resolve(base,id);
}

function installPackage(appDir: string, manifest: string, files: Record<string, string>,
  overwrite: boolean, expected: unknown) {
  const root = dirname(appDir);
  mkdirSync(root, { recursive: true });
  const lock = resolve(root, `.${relative(root, appDir)}.lock`);
  mkdirSync(lock);
  try {
    const exists = existsSync(appDir);
    if (exists) {
      if (!overwrite || !expected || !lstatSync(appDir).isDirectory()) throw new Error("Expected existing app revision");
      const current: Record<string, string> = {};
      collectAtlRecursive(appDir, appDir, current);
      const old = parseManifest(JSON.parse(readFileSync(resolve(appDir, "manifest.json"), "utf8")));
      if (old.engine !== "autolang" || !isMcpPackage(old) || revision(old, current) !== expected)
        throw new Error("Unmanaged app or revision conflict. Read the app again.");
      const extra = readdirSync(appDir, { recursive: true, withFileTypes: true }).some(item =>
        !item.isDirectory() && item.name !== "manifest.json" && !item.name.endsWith(".atl"));
      if (extra) throw new Error("Refusing to replace a package with extra assets");
      if (old.id !== relative(root,appDir)) throw new Error("Manifest ID mismatch");
      const history = archiveDirectory(root,old.id);
      mkdirSync(history,{recursive:true});
      const snapshot = resolve(history,revision(old,current)+".json");
      if (!existsSync(snapshot)) {
        const temp = snapshot + ".tmp";
        writeFileSync(temp,JSON.stringify({manifest:old,files:current}),{mode:0o600});
        renameSync(temp,snapshot);
      }
    } else if (overwrite) throw new Error("App no longer exists");
    const stage = mkdtempSync(resolve(lock, "stage-"));
    writeFileSync(resolve(stage, "manifest.json"), manifest + "\n");
    for (const [path, content] of Object.entries(files)) {
      const dest = resolve(stage, path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, { flag: "wx" });
    }
    const backup = resolve(lock, "backup");
    if (exists) renameSync(appDir, backup);
    try {
      renameSync(stage, appDir);
    } catch (error) {
      if (exists) renameSync(backup, appDir);
      throw error;
    }
  } finally {
    // Preserve the backup if the filesystem failed during restoration.
    if (existsSync(appDir) || !existsSync(resolve(lock, "backup"))) rmSync(lock, { recursive: true, force: true });
  }
}

function formatToolResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  };
}

function readGuideText(guidePath: string, query?: string): string {
  const full = readFileSync(guidePath, "utf8");
  const cleanQuery = foldSearchText(query?.trim() ?? "");
  if (!cleanQuery) return full;

  const sections = full.split(/\n(?=##\s+)/);
  const matched = sections.filter((sec) => foldSearchText(sec).includes(cleanQuery));
  return matched.length > 0 ? matched.join("\n") : `> Không có mục nào khớp "${query?.trim()}". Dưới đây là toàn bộ tài liệu.\n\n${full}`;
}

async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
  options?: WebosMcpOptions,
) {
  const { publicAppsDir, guidePath } = resolvePaths(options);

  switch (name) {
    case "list_app_registry": {
      const apps: Array<Record<string, unknown>> = [];
      const add = (source:string, manifest:ToolManifest, files?:Record<string,string>) => {
        const id = manifest.id;
        apps.push({
          id, source, name:manifest.name, engine:manifest.engine, version:manifest.version,
          aliases:id === "editor" ? editorAliases : [],
          launchId:editorAppId(id), supportsMobile:manifest.supportsMobile ?? false,
          revision:files ? revision(manifest,files) : undefined,
        });
      };
      for (const item of listBuiltInApps()) add("native",nativeManifest(item));
      for (const template of PROJECT_TEMPLATES) {
        const manifest = buildProjectManifest({...template,authorName:template.author});
        add("studio",manifest,template.files);
      }
      if (existsSync(publicAppsDir)) {
        for (const dir of readdirSync(publicAppsDir,{withFileTypes:true})) {
          if (!dir.isDirectory() || !APP_ID_RE.test(dir.name)) continue;
          const root = resolve(publicAppsDir,dir.name);
          try {
            const manifest = parseManifest(JSON.parse(readFileSync(resolve(root,"manifest.json"),"utf8")));
            if (manifest.id !== dir.name) continue;
            const files:Record<string,string> = {};
            if (manifest.engine === "autolang") collectAtlRecursive(root,root,files);
            add("public",manifest,manifest.engine === "autolang" ? files : undefined);
          } catch { /* Ignore partial or invalid packages, like list_autolang_apps. */ }
        }
      }
      return formatToolResult({ok:true,apps});
    }
    case "list_app_versions":
    case "rollback_app": {
      const id = String(args.id ?? "");
      if (!APP_ID_RE.test(id) || RESERVED_APP_IDS.has(id)) return formatToolResult({ok:false,error:"Invalid app ID"},true);
      const current = collectStoredApps(publicAppsDir).find(item => item.id === "public/"+id);
      if (!current || !isMcpPackage(current.manifest) || current.appId !== id) return formatToolResult({ok:false,error:"Not an MCP package"},true);
      const currentRevision = revision(current.manifest,current.files);
      const history = archiveDirectory(publicAppsDir,id);
      const versions = (existsSync(history) ? readdirSync(history) : [])
        .filter(file => /^[0-9a-f]{64}\.json$/.test(file))
        .map(file => ({revision:file.slice(0,-5), savedAt:lstatSync(resolve(history,file)).mtime.toISOString()}))
        .sort((a,b) => b.savedAt.localeCompare(a.savedAt));
      if (name === "list_app_versions") return formatToolResult({ok:true,id,currentRevision,versions});
      if (args.expectedRevision !== currentRevision || !versions.some(item => item.revision === args.revision))
        return formatToolResult({ok:false,error:"Unknown revision or revision conflict"},true);
      const snapshot = JSON.parse(readFileSync(resolve(history,args.revision+".json"),"utf8"));
      const manifest = parseManifest(snapshot.manifest);
      const files = sanitizeSourceFiles(snapshot.files,manifest.entry,{requireAtlOnly:true});
      if (manifest.id !== id || manifest.engine !== "autolang" || revision(manifest,files) !== args.revision)
        return formatToolResult({ok:false,error:"Snapshot integrity check failed"},true);
      const run = await runAppPreviewInternal({manifest,files});
      if (!run.ok) return formatToolResult({ok:false,stage:run.stage,error:run.error},true);
      installPackage(resolve(publicAppsDir,id),JSON.stringify(manifest,null,2),files,true,currentRevision);
      return formatToolResult({ok:true,id,revision:args.revision,previousRevision:currentRevision});
    }
    case "get_autolang_guide": {
      const query = typeof args.query === "string" ? args.query : undefined;
      return formatToolResult({ ok: true, guide: readGuideText(guidePath, query) });
    }

    case "list_autolang_apps": {
      const srcFilter = typeof args.source === "string" ? args.source : "all";
      const all = collectStoredApps(publicAppsDir);
      const filtered = srcFilter === "all" ? all : all.filter((item) => item.source === srcFilter);
      return formatToolResult({
        ok: true,
        total: filtered.length,
        apps: filtered.map((item) => ({
          id: item.id,
          appId: item.appId,
          version: item.manifest.version,
          revision: revision(item.manifest,item.files),
          name: item.name,
          source: item.source,
          mode: item.manifest.mode ?? "gui",
          entryFile: item.manifest.entry,
          supportsMobile: Boolean(item.manifest.supportsMobile),
          shareUrl: `/share/${item.appId}`,
        })),
      });
    }

    case "read_autolang_app": {
      const targetId = typeof args.id === "string" ? args.id.trim() : "";
      if (!targetId) return formatToolResult({ ok: false, error: "Thiếu tham số id." }, true);
      const hit = collectStoredApps(publicAppsDir).find(
        (item) => item.id === targetId || item.appId === targetId,
      );
      if (!hit) {
        return formatToolResult({ ok: false, error: `Không tìm thấy ứng dụng "${targetId}".` }, true);
      }
      return formatToolResult({
        ok: true,
        id: hit.id,
        appId: hit.appId,
        name: hit.name,
        source: hit.source,
        entryFile: hit.manifest.entry,
        manifest: hit.manifest,
        files: hit.files,
        ...(hit.source === "public" ? { revision: revision(hit.manifest, hit.files) } : {}),
      });
    }

    case "compile_autolang": {
      if (args.files !== undefined) {
        const entryFile =
          typeof args.entryFile === "string" && args.entryFile.trim() ? args.entryFile.trim() : "main.atl";
        const files = sanitizeSourceFiles(args.files, entryFile, { requireAtlOnly: true });
        if (args.partial === true) {
          const result = await partialCheckInWorker({ entryFile, files });
          return formatToolResult({ entryFile, partial: true, ...result }, !result.ok);
        }
        const diagnostics = await checkAutolangSyntaxAndTypes({ entryFile, files });
        const errorCount = diagnostics.filter((d) => d.severity === "error").length;
        const warningCount = diagnostics.filter((d) => d.severity === "warn").length;
        const ok = errorCount === 0 && warningCount === 0;
        return formatToolResult({
          ok,
          id: typeof args.id === "string" && args.id.trim() ? args.id.trim() : "custom-check",
          entryFile,
          errorCount,
          warningCount,
          diagnostics,
        }, !ok);
      }

      const targetId = typeof args.appId === "string" ? args.appId.trim() : "";
      let apps = collectStoredApps(publicAppsDir);
      if (targetId) {
        apps = apps.filter((item) => item.id === targetId || item.appId === targetId);
        if (apps.length === 0) {
          return formatToolResult({ ok: false, error: `Không tìm thấy ứng dụng "${targetId}".` }, true);
        }
      }

      const results = [];
      for (const app of apps) {
        const diagnostics = await checkAutolangSyntaxAndTypes({
          entryFile: app.manifest.entry,
          files: app.files,
        });
        const errorCount = diagnostics.filter((d) => d.severity === "error").length;
        const warningCount = diagnostics.filter((d) => d.severity === "warn").length;
        results.push({
          id: app.id,
          ok: errorCount === 0 && warningCount === 0,
          errorCount,
          warningCount,
          diagnostics,
        });
      }
      const failed = results.filter((r) => !r.ok).length;
      return formatToolResult({
        ok: failed === 0,
        total: results.length,
        passed: results.length - failed,
        failed,
        results,
      }, failed > 0);
    }

    case "inspect_ui":
    case "interact_ui":
    case "assert_ui":
    case "get_runtime_logs":
    case "get_app_metrics":
    case "close_app": {
      const result = await inspect(name,args);
      return formatToolResult(result,!result.ok);
    }
    case "launch_app":
    case "run_app_tests":
    case "run_autolang_preview": {
      const argsList = Array.isArray(args.args)
        ? args.args.filter((x): x is string => typeof x === "string")
        : undefined;
      const seedFiles =
        args.seedFiles && typeof args.seedFiles === "object" && !Array.isArray(args.seedFiles)
          ? (args.seedFiles as Record<string, string>)
          : undefined;
      if (seedFiles && Object.values(seedFiles).some(value => typeof value !== "string"))
        return formatToolResult({ok:false,error:"seedFiles must map paths to text"},true);
      if (Array.isArray(args.events) && args.events.length > 50) throw new Error("Maximum 50 preview events");
      const events = Array.isArray(args.events)
        ? (args.events as Array<{ type: string; nodeId: string; value?: string }>)
        : undefined;

      let manifest: ToolManifest;
      let files: Record<string, string>;

      if (args.files !== undefined) {
        const entryFile =
          typeof args.entryFile === "string" && args.entryFile.trim() ? args.entryFile.trim() : "main.atl";
        files = sanitizeSourceFiles(args.files, entryFile, { requireAtlOnly: true });
        const mode = args.mode === "cli" || args.mode === "hybrid" || args.mode === "gui" ? args.mode : undefined;
        const terminal =
          args.terminal && typeof args.terminal === "object" && Array.isArray((args.terminal as { commands?: unknown }).commands)
            ? { commands: ((args.terminal as { commands: unknown[] }).commands).filter((x): x is string => typeof x === "string") }
            : undefined;
        manifest = parseManifest(
          buildProjectManifest({
            id: "mcp-preview",
            name: "MCP Preview",
            engine: "autolang",
            entry: entryFile,
            mode,
            terminal,
          }),
        );
      } else {
        const targetId = typeof args.appId === "string" ? args.appId.trim() : "";
        if (!targetId) {
          return formatToolResult({ ok: false, error: "Cần truyền files hoặc appId." }, true);
        }
        const hit = collectStoredApps(publicAppsDir).find(
          (item) => item.id === targetId || item.appId === targetId,
        );
        if (!hit) {
          return formatToolResult({ ok: false, error: `Không tìm thấy ứng dụng "${targetId}".` }, true);
        }
        manifest = hit.manifest;
        files = hit.files;
      }

      if (name !== "run_autolang_preview") {
        const result = await inspect(name,args,{
          manifest, files, seedFiles: seedFiles ?? {},
          launchPath: typeof args.launchPath === "string" ? args.launchPath : undefined,
        });
        return formatToolResult(result,!result.ok);
      }
      const preview = await runAppPreviewInternal({ manifest, files, args: argsList, seedFiles, events });
      return formatToolResult(preview, !preview.ok);
    }

    case "create_autolang_app": {
      const id = typeof args.id === "string" ? args.id.trim() : "";
      const name = typeof args.name === "string" ? args.name.trim() : "";
      if (!APP_ID_RE.test(id)) {
        return formatToolResult(
          { ok: false, error: "id phải dài 2-40 ký tự, bắt đầu bằng chữ thường và chỉ gồm a-z, 0-9, '-'." },
          true,
        );
      }
      if (RESERVED_APP_IDS.has(id) || PROJECT_TEMPLATES.some(t => t.id === id)) {
        return formatToolResult({ ok: false, error: `id "${id}" trùng với ứng dụng hệ thống.` }, true);
      }
      if (!name) {
        return formatToolResult({ ok: false, error: "Thiếu tên ứng dụng (name)." }, true);
      }

      const entryFile =
        typeof args.entryFile === "string" && args.entryFile.trim() ? args.entryFile.trim() : "main.atl";
      const cleanFiles = sanitizeSourceFiles(args.files, entryFile, { requireAtlOnly: true });

      const appDir = resolve(publicAppsDir, id);
      const normalizedRoot = resolve(publicAppsDir) + sep;
      if (!appDir.startsWith(normalizedRoot)) {
        return formatToolResult({ ok: false, error: "Đường dẫn đích không hợp lệ." }, true);
      }
      const overwrite = args.overwrite === true;
      if (overwrite && (!existsSync(appDir) || !args.expectedRevision)) {
        return formatToolResult({ ok: false, error: "Read the existing app and supply expectedRevision." }, true);
      }
      if (existsSync(appDir) && !overwrite) {
        return formatToolResult(
          { ok: false, error: `Ứng dụng "${id}" đã tồn tại. Truyền overwrite: true để cập nhật.` },
          true,
        );
      }

      const mode = args.mode === "cli" || args.mode === "hybrid" || args.mode === "gui" ? args.mode : undefined;
      const terminal =
        args.terminal && typeof args.terminal === "object" && Array.isArray((args.terminal as { commands?: unknown }).commands)
          ? { commands: ((args.terminal as { commands: unknown[] }).commands).filter((x): x is string => typeof x === "string") }
          : undefined;
      const uiRaw = args.ui as Partial<ToolManifest["ui"]> | undefined;
      const ui =
        uiRaw && typeof uiRaw === "object"
          ? {
              width: typeof uiRaw.width === "number" ? uiRaw.width : 680,
              height: typeof uiRaw.height === "number" ? uiRaw.height : 560,
              minWidth: typeof uiRaw.minWidth === "number" ? uiRaw.minWidth : 360,
              minHeight: typeof uiRaw.minHeight === "number" ? uiRaw.minHeight : 300,
            }
          : undefined;

      const builtManifest = buildProjectManifest({
        id,
        name,
        version: typeof args.version === "string" ? args.version : undefined,
        authorName: typeof args.authorName === "string" ? args.authorName : "MCP Agent",
        description: typeof args.description === "string" ? args.description : undefined,
        engine: "autolang",
        entry: entryFile,
        mode,
        terminal,
        supportsMobile: typeof args.supportsMobile === "boolean" ? args.supportsMobile : true,
        fsPaths: Array.isArray(args.fsPaths)
          ? args.fsPaths.filter((x): x is string => typeof x === "string")
          : undefined,
        netOrigins: Array.isArray(args.netOrigins)
          ? args.netOrigins.filter((x): x is string => typeof x === "string")
          : undefined,
        ui,
      });

      const manifest = parseManifest({
        ...builtManifest,
        author: { ...builtManifest.author, id: TERMINAL_OWNER_ID },
        ...(typeof args.icon === "string" && args.icon.trim() ? { icon: args.icon.trim() } : {}),
      });

      const manifestText = stringifyManifest(manifest);
      const staticIssues = validateProjectFiles({ "manifest.json": manifestText, ...cleanFiles });
      const staticErrors = staticIssues.filter((d) => d.severity === "error");
      if (staticErrors.length > 0) {
        return formatToolResult(
          { ok: false, stage: "manifest", diagnostics: staticErrors },
          true,
        );
      }

      const compileDiagnostics = await checkAutolangSyntaxAndTypes({ entryFile, files: cleanFiles });
      const compileErrors = compileDiagnostics.filter((d) => d.severity === "error" || d.severity === "warn");
      if (compileErrors.length > 0) {
        return formatToolResult(
          {
            ok: false,
            stage: "compile",
            errorCount: compileDiagnostics.filter((d) => d.severity === "error").length,
            warningCount: compileDiagnostics.filter((d) => d.severity === "warn").length,
            diagnostics: compileDiagnostics,
          },
          true,
        );
      }

      const preview = await runAppPreviewInternal({ manifest, files: cleanFiles });
      if (!preview.ok) {
        return formatToolResult(
          { ok: false, stage: preview.stage, error: preview.error },
          true,
        );
      }

      let testTrace: unknown;
      if (args.steps !== undefined) {
        const test = await inspect("run_app_tests", args, {
          manifest, files:cleanFiles, seedFiles:(args.seedFiles ?? {}) as Record<string,string>,
          launchPath:typeof args.launchPath === "string" ? args.launchPath : undefined,
        });
        if (!test.ok) return formatToolResult({...test, stage:"test"}, true);
        testTrace = test.trace;
      }

      let declaredTests: string[] = manifest.tests ? [...manifest.tests] : [];
      if (declaredTests.length === 0 && cleanFiles["manifest.json"]) {
        try {
          const parsedExtraManifest = parseManifest(JSON.parse(cleanFiles["manifest.json"]));
          if (parsedExtraManifest.tests) declaredTests = [...parsedExtraManifest.tests];
        } catch {
          /* ignore invalid extra manifest */
        }
      }
      if (declaredTests.length > 0) {
        const declaredResults = [];
        for (const testPath of declaredTests) {
          const rawTest = cleanFiles[testPath];
          if (rawTest === undefined) {
            declaredResults.push({ file: testPath, ok: false, error: `Không tìm thấy tệp kiểm thử "${testPath}".` });
            continue;
          }
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(rawTest);
          } catch {
            declaredResults.push({ file: testPath, ok: false, error: `Tệp kiểm thử "${testPath}" không phải JSON hợp lệ.` });
            continue;
          }
          const testRecord = parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)
            ? (parsedJson as { name?: unknown; launchPath?: unknown; seedFiles?: unknown; steps?: unknown })
            : null;
          const parsedSteps = stepsSchema.safeParse(testRecord?.steps);
          if (!parsedSteps.success) {
            declaredResults.push({ file: testPath, ok: false, error: `Cấu trúc kiểm thử không hợp lệ trong "${testPath}".` });
            continue;
          }
          const hasAssert = parsedSteps.data.some((s) => s.action === "assert_ui" || s.action === "assert_file");
          if (!hasAssert) {
            declaredResults.push({ file: testPath, ok: false, error: `Tệp kiểm thử "${testPath}" phải có ít nhất một assert_ui hoặc assert_file.` });
            continue;
          }
          const seedFiles =
            testRecord?.seedFiles && typeof testRecord.seedFiles === "object" && !Array.isArray(testRecord.seedFiles)
              ? (testRecord.seedFiles as Record<string, string>)
              : {};
          const testRes = await inspect("run_app_tests", { steps: parsedSteps.data }, {
            manifest,
            files: cleanFiles,
            seedFiles,
            launchPath: typeof testRecord?.launchPath === "string" ? testRecord.launchPath : undefined,
          });
          declaredResults.push({
            file: testPath,
            name: typeof testRecord?.name === "string" ? testRecord.name : testPath,
            ok: Boolean(testRes.ok),
            ...(testRes.error ? { error: String(testRes.error) } : {}),
            ...(typeof testRes.failedStep === "number" ? { failedStep: testRes.failedStep } : {}),
          });
        }
        if (declaredResults.some((item) => !item.ok)) {
          return formatToolResult(
            {
              ok: false,
              stage: "test",
              error: "Kiểm thử khai báo trong manifest.tests thất bại.",
              tests: declaredResults,
            },
            true,
          );
        }
      }

      installPackage(appDir, manifestText, cleanFiles, overwrite, args.expectedRevision);
      const filesWritten = ["manifest.json", ...Object.keys(cleanFiles)];

      return formatToolResult({
        ok: true,
        id,
        name: manifest.name,
        directory: `public/apps/${id}`,
        shareUrl: `/share/${id}`,
        filesWritten,
        testTrace,
        revision: revision(manifest, cleanFiles),
        previewUiRootType: preview.ui?.root.type ?? null,
      });
    }

    default:
      throw Object.assign(new Error(`Không hỗ trợ công cụ "${name}".`), { rpcCode: -32601 });
  }
}

export async function handleWebosMcpRequest(
  rawRequest: unknown,
  options?: WebosMcpOptions,
): Promise<JsonRpcResponse | null> {
  if (!rawRequest || typeof rawRequest !== "object" || Array.isArray(rawRequest)) {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
  }

  const req = rawRequest as Partial<JsonRpcRequest>;
  const id = req.id ?? null;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string" || !req.method) {
    return { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request" } };
  }

  if (req.method === "notifications/initialized" || req.id === undefined) {
    return null;
  }

  const params = req.params && typeof req.params === "object" && !Array.isArray(req.params) ? req.params : {};

  try {
    switch (req.method) {
      case "initialize": {
        const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
        const negotiated = SUPPORTED_MCP_PROTOCOLS.has(requested) ? requested : MCP_PROTOCOL_VERSION;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: negotiated,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: SERVER_INFO,
          },
        };
      }

      case "ping":
        return { jsonrpc: "2.0", id, result: {} };

      case "resources/list":
        return { jsonrpc: "2.0", id, result: { resources: MCP_RESOURCE_DEFS } };

      case "resources/read": {
        const uri = typeof params.uri === "string" ? params.uri : "";
        const { guidePath } = resolvePaths(options);
        if (uri === "webos://docs/autolang-guide") {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: "text/markdown",
                  text: readGuideText(guidePath),
                },
              ],
            },
          };
        }
        if (uri === "webos://sdk/autolang-api") {
          return {
            jsonrpc: "2.0",
            id,
            result: {
              contents: [
                {
                  uri,
                  mimeType: "text/plain",
                  text: buildAllModulesSourceText(),
                },
              ],
            },
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Không tìm thấy resource "${uri}".` },
        };
      }

      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: MCP_TOOL_DEFS } };

      case "tools/call": {
        const toolName = typeof params.name === "string" ? params.name : "";
        const toolArgs =
          params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        if (!toolName) {
          return { jsonrpc: "2.0", id, error: { code: -32602, message: "Thiếu tên công cụ." } };
        }
        const result = await handleToolCall(toolName, toolArgs, options);
        return { jsonrpc: "2.0", id, result };
      }

      default:
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Không hỗ trợ phương thức "${req.method}".` },
        };
    }
  } catch (error) {
    const rpcCode =
      error && typeof error === "object" && "rpcCode" in error && typeof (error as { rpcCode?: unknown }).rpcCode === "number"
        ? (error as { rpcCode: number }).rpcCode
        : -32000;
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: rpcCode,
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export function getWebosMcpDiscoveryInfo() {
  return {
    ...SERVER_INFO,
    protocolVersion: MCP_PROTOCOL_VERSION,
    endpoint: "/api/mcp",
    tools: MCP_TOOL_DEFS.map((t) => t.name),
    resources: MCP_RESOURCE_DEFS.map((r) => r.uri),
  };
}
