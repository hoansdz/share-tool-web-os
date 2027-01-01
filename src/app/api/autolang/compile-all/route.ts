import { timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import {
  checkAutolangSyntaxAndTypesWithMetrics,
  type AutolangCheckResult,
} from "@/apps/native/studio/autolang-check";
import { AUTOLANG_DOC_SECTIONS } from "@/apps/native/studio/autolang-docs";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";
import { buildTerminalAutolangApp } from "@/apps/native/terminal/examples";
import { HELLO_SAMPLE_ATL } from "@/lib/os-fs";
import { parseManifest, stringifyManifest } from "@/runtime/contracts/manifest";
import { sortAutolangModules } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { createClient } from "@/utils/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_POST_FILES = 40;
const MAX_POST_TOTAL_BYTES = 512 * 1024;
const MAX_CONCURRENT_COMPILES = 2;

let activeCompiles = 0;

function safeTokenEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function authorizeCompile(request: Request): Promise<Response | null> {
  const header = request.headers.get("authorization") ?? "";
  const envToken = process.env.AUTOLANG_COMPILE_TOKEN?.trim() ?? "";
  if (envToken && header.startsWith("Bearer ")) {
    const provided = header.slice("Bearer ".length).trim();
    if (safeTokenEqual(envToken, provided)) {
      return null;
    }
  }

  const client = await createClient();
  if (client) {
    const { data, error } = await client.auth.getUser();
    if (!error && data.user) {
      const configuredOwner =
        process.env.SCHEDULER_OWNER_ID?.trim() || process.env.TERMINAL_OWNER_ID?.trim() || "";
      if (!configuredOwner || data.user.id === configuredOwner) {
        return null;
      }
    }
  }

  return Response.json(
    { ok: false, error: "Yêu cầu xác thực để biên dịch Autolang." },
    { status: 401 },
  );
}

async function compileWithConcurrencyLimit(targets: AutolangTarget[]): Promise<Response> {
  if (activeCompiles >= MAX_CONCURRENT_COMPILES) {
    return Response.json(
      { ok: false, error: "Hệ thống đang bận biên dịch. Vui lòng thử lại sau." },
      { status: 429 },
    );
  }
  activeCompiles += 1;
  try {
    const report = await compileTargets(targets);
    return Response.json(report, { status: report.ok ? 200 : 422 });
  } finally {
    activeCompiles -= 1;
  }
}

interface AutolangTarget {
  id: string;
  appId: string;
  name: string;
  source: "studio" | "public" | "sample" | "docs" | "custom";
  entryFile: string;
  files: Record<string, string>;
}

export interface AutolangCompileItemResult {
  id: string;
  appId: string;
  name: string;
  source: "studio" | "public" | "sample" | "docs" | "custom";
  entryFile: string;
  ok: boolean;
  errorCount: number;
  warningCount: number;
  durationMs: number;
  reusedCompiler?: boolean;
  diagnostics: AutolangCheckResult["diagnostics"];
}

function collectAtlFilesRecursive(rootDir: string, currentDir: string, out: Record<string, string>) {
  for (const name of readdirSync(currentDir)) {
    const full = resolve(currentDir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectAtlFilesRecursive(rootDir, full, out);
    } else if (name.toLowerCase().endsWith(".atl") || name.toLowerCase().endsWith(".manifest.json")) {
      const rel = relative(rootDir, full).replace(/\\/g, "/");
      out[rel] = readFileSync(full, "utf8");
    }
  }
}

function collectBuiltInAutolangApps(): AutolangTarget[] {
  const targets: AutolangTarget[] = [];

  for (const tpl of PROJECT_TEMPLATES) {
    if (tpl.engine !== "autolang") continue;
    const manifest = buildProjectManifest({
      id: tpl.id,
      name: tpl.name,
      authorName: tpl.author,
      engine: tpl.engine,
      entry: tpl.entry,
      mode: tpl.mode,
      fsPaths: tpl.fsPaths,
      multiInstance: tpl.multiInstance,
      supportsMobile: tpl.supportsMobile,
      ui: tpl.ui,
      fileAssociations: tpl.fileAssociations,
      terminal: tpl.terminal,
    });
    targets.push({
      id: tpl.id,
      appId: tpl.id,
      name: tpl.name,
      source: "studio",
      entryFile: manifest.entry,
      files: {
        "manifest.json": stringifyManifest(manifest),
        ...tpl.files,
      },
    });
  }

  const publicAppsDir = resolve(process.cwd(), "public/apps");
  if (existsSync(publicAppsDir)) {
    for (const dirName of readdirSync(publicAppsDir).sort((a, b) => a.localeCompare(b))) {
      const appDir = resolve(publicAppsDir, dirName);
      if (!statSync(appDir).isDirectory()) continue;
      const manifestPath = resolve(appDir, "manifest.json");
      if (!existsSync(manifestPath)) continue;
      const manifest = parseManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
      if (manifest.engine !== "autolang") continue;

      const files: Record<string, string> = {};
      collectAtlFilesRecursive(appDir, appDir, files);
      targets.push({
        id: `public/${dirName}`,
        appId: manifest.id,
        name: manifest.name,
        source: "public",
        entryFile: manifest.entry,
        files,
      });
    }
  }

  targets.push({
    id: "sample/hello.atl",
    appId: "sample-hello",
    name: "Mẫu Projects/hello.atl",
    source: "sample",
    entryFile: "main.atl",
    files: { "main.atl": HELLO_SAMPLE_ATL },
  });

  targets.push({
    id: "terminal/create-app",
    appId: "terminal-create-app",
    name: "Mẫu Terminal create-app",
    source: "sample",
    entryFile: "main.atl",
    files: { "main.atl": buildTerminalAutolangApp("demo-app") },
  });

  let docIdx = 0;
  for (const section of AUTOLANG_DOC_SECTIONS) {
    for (const block of section.blocks) {
      if (block.kind !== "code" || block.language !== "autolang") continue;
      if (!/\bclass\s+\w+\s+extends\s+Application\b/.test(block.code)) continue;
      docIdx += 1;
      targets.push({
        id: `docs/${section.id}-${docIdx}`,
        appId: `docs-${section.id}-${docIdx}`,
        name: `Tài liệu: ${section.title}`,
        source: "docs",
        entryFile: "main.atl",
        files: { "main.atl": block.code },
      });
    }
  }

  return targets;
}

function moduleGroupKey(target: AutolangTarget): string {
  const modules = sortAutolangModules(target.files, target.entryFile);
  if (modules.length === 0) return "";
  return modules.map((m) => `${m.name}:${m.source.length}`).join("|");
}

async function compileTargets(targets: AutolangTarget[]) {
  const startedAll = performance.now();
  const indexed = targets.map((target, index) => ({
    target,
    index,
    groupKey: moduleGroupKey(target),
  }));

  // Group single-file and matching-module targets together so ACompiler instances
  // are reused maximally while preserving original result ordering.
  indexed.sort((a, b) => a.groupKey.localeCompare(b.groupKey) || a.index - b.index);

  const results = new Array<AutolangCompileItemResult>(targets.length);
  let compilerReuses = 0;
  let compilerSetups = 0;

  for (const item of indexed) {
    const { target, index } = item;
    const started = performance.now();
    const checked = await checkAutolangSyntaxAndTypesWithMetrics({
      entryFile: target.entryFile,
      files: target.files,
    });
    const diagnostics = checked.diagnostics;
    const errorCount = diagnostics.filter((d) => d.severity === "error").length;
    const warningCount = diagnostics.filter((d) => d.severity === "warn").length;
    if (checked.metrics.reusedCompiler) compilerReuses += 1;
    else compilerSetups += 1;

    results[index] = {
      id: target.id,
      appId: target.appId,
      name: target.name,
      source: target.source,
      entryFile: target.entryFile,
      ok: errorCount === 0 && warningCount === 0,
      errorCount,
      warningCount,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      reusedCompiler: checked.metrics.reusedCompiler,
      diagnostics,
    };
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const ok = failed === 0;

  return {
    ok,
    total: results.length,
    passed,
    failed,
    compilerReuses,
    compilerSetups,
    durationMs: Math.round((performance.now() - startedAll) * 100) / 100,
    results,
  };
}

/**
 * Compile all built-in Studio templates and public Autolang bundles (or a single
 * `?app=<id>` target) using the embedded Autolang type/syntax checker.
 */
export async function GET(request: Request): Promise<Response> {
  const denied = await authorizeCompile(request);
  if (denied) return denied;

  const filter = new URL(request.url).searchParams.get("app")?.trim() ?? "";
  let targets = collectBuiltInAutolangApps();

  if (filter) {
    targets = targets.filter((t) => t.id === filter || t.appId === filter);
    if (targets.length === 0) {
      return Response.json(
        { ok: false, error: `Không tìm thấy ứng dụng Autolang "${filter}".` },
        { status: 404 },
      );
    }
  }

  return compileWithConcurrencyLimit(targets);
}

/**
 * Compile either a custom submitted Autolang project `{ id?, entryFile, files }`
 * or all built-in Autolang apps when no `files` map is provided.
 */
export async function POST(request: Request): Promise<Response> {
  const denied = await authorizeCompile(request);
  if (denied) return denied;

  const rawBody = await request.text();
  if (!rawBody.trim()) {
    return compileWithConcurrencyLimit(collectBuiltInAutolangApps());
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return Response.json({ ok: false, error: "Nội dung JSON không hợp lệ." }, { status: 400 });
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return Response.json({ ok: false, error: "Dữ liệu yêu cầu phải là đối tượng JSON." }, { status: 400 });
  }

  const rec = parsed as Record<string, unknown>;
  if (rec.files === undefined) {
    return compileWithConcurrencyLimit(collectBuiltInAutolangApps());
  }

  if (typeof rec.files !== "object" || rec.files === null || Array.isArray(rec.files)) {
    return Response.json({ ok: false, error: "Trường files phải là danh sách tệp dạng object." }, { status: 400 });
  }

  const rawFiles = rec.files as Record<string, unknown>;
  const entries = Object.entries(rawFiles);
  if (entries.length === 0 || entries.length > MAX_POST_FILES) {
    return Response.json(
      { ok: false, error: `Số lượng tệp phải từ 1 đến ${MAX_POST_FILES}.` },
      { status: 400 },
    );
  }

  const files: Record<string, string> = {};
  let totalBytes = 0;
  for (const [path, content] of entries) {
    if (!path || path.includes("..") || typeof content !== "string") {
      return Response.json({ ok: false, error: `Tệp không hợp lệ: "${path}".` }, { status: 400 });
    }
    totalBytes += Buffer.byteLength(content, "utf8");
    if (totalBytes > MAX_POST_TOTAL_BYTES) {
      return Response.json(
        { ok: false, error: "Tổng dung lượng mã nguồn vượt quá giới hạn 512 KB." },
        { status: 400 },
      );
    }
    files[path] = content;
  }

  const entryFile = typeof rec.entryFile === "string" && rec.entryFile.trim() ? rec.entryFile.trim() : "main.atl";
  if (files[entryFile] === undefined) {
    return Response.json(
      { ok: false, error: `Không tìm thấy tệp khởi chạy "${entryFile}" trong files.` },
      { status: 400 },
    );
  }

  const customId = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "custom-check";
  return compileWithConcurrencyLimit([
    {
      id: customId,
      appId: customId,
      name: customId,
      source: "custom",
      entryFile,
      files,
    },
  ]);
}
