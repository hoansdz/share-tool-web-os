import { timingSafeEqual } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { relative, resolve, sep } from "node:path";
import { z } from "zod";
import { buildStoreArtifact, isExcludedStorePath } from "@/apps/native/studio/studio-build";
import { validateBundleRelPath } from "@/apps/native/studio/studio-project-bundle";
import { validateProjectFiles } from "@/apps/native/studio/templates";
import { inspect } from "@/lib/mcp/inspector";
import { stepsSchema } from "@/lib/mcp/scenario";
import { compileInWorker, previewInWorker } from "@/lib/mcp/worker-client";
import {
  isSafeVersion,
  readStoreIndex,
  releaseExists,
  StoreReleaseConflictError,
  StoreReleaseInvalidPathError,
  writeReleaseBundle,
  writeStoreIndex,
} from "@/lib/store-release-storage";
import { parseManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import { createClient } from "@/utils/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_PROJECT_FILES = 64;
const MAX_PROJECT_BYTES = 2 * 1024 * 1024;
const ALLOWED_EXT_RE = /\.(atl|js|json)$/i;
const SKIP_DIRS = new Set(["node_modules", ".git"]);

const publishRequestSchema = z
  .object({
    path: z.string().min(1).max(256).optional(),
    files: z.record(z.string(), z.string()).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Boolean(v.path) !== Boolean(v.files), {
    message: "Cần truyền đúng một trong hai trường: path hoặc files.",
  });

const testFileSchema = z
  .object({
    name: z.string().min(1).max(128).optional(),
    launchPath: z.string().min(1).max(256).optional(),
    seedFiles: z.record(z.string(), z.string()).optional(),
    steps: stepsSchema,
  })
  .strict();

interface TestRunSummary {
  file: string;
  name: string;
  ok: boolean;
  error?: string;
  failedStep?: number;
  traceCount?: number;
}

function safeTokenEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

async function authorizePublish(
  request: Request,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const expectedToken = (process.env.WEBOS_PUBLISH_TOKEN ?? "").trim();
  const authHeader = request.headers.get("authorization") ?? "";
  if (expectedToken && safeTokenEqual(authHeader, `Bearer ${expectedToken}`)) {
    return { ok: true };
  }

  // Only check Supabase cookie session when Bearer token was not accepted.
  const hasCookie = Boolean(request.headers.get("cookie"));
  if (!hasCookie) {
    return { ok: false, status: 401, error: "Bạn cần đăng nhập hoặc cung cấp mã xác thực hợp lệ để phát hành." };
  }

  try {
    const client = await createClient();
    if (!client) {
      return { ok: false, status: 401, error: "Không thể xác thực phiên người dùng." };
    }
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) {
      return { ok: false, status: 401, error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." };
    }
    const requiredOwner =
      (process.env.SCHEDULER_OWNER_ID ?? "").trim() ||
      (process.env.TERMINAL_OWNER_ID ?? "").trim();
    if (requiredOwner && data.user.id !== requiredOwner) {
      return { ok: false, status: 401, error: "Tài khoản này không có quyền phát hành ứng dụng." };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 401, error: "Không thể xác thực yêu cầu phát hành." };
  }
}

async function readBodyLimited(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  let size = 0;
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return text + decoder.decode();
    size += chunk.value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
}

function resolvePublishRoot(): string {
  return resolve(process.env.WEBOS_PUBLISH_ROOT || resolve(process.cwd(), "public/apps"));
}

function loadProjectFromPath(rawPath: string): { ok: true; files: Record<string, string> } | { ok: false; error: string } {
  const cleaned = rawPath.replace(/\\/g, "/").trim();
  if (!cleaned || cleaned.includes("\0") || cleaned.startsWith("/") || /^[a-zA-Z]:/.test(cleaned)) {
    return { ok: false, error: "Đường dẫn dự án không hợp lệ (không được là đường dẫn tuyệt đối)." };
  }
  const segments = cleaned.split("/");
  if (segments.some((seg) => !seg || seg === ".." || seg === ".")) {
    return { ok: false, error: "Đường dẫn dự án không hợp lệ (không được chứa '..' hoặc '.')." };
  }

  const root = resolvePublishRoot();
  if (!existsSync(root)) {
    return { ok: false, error: "Thư mục gốc dự án phát hành không tồn tại." };
  }

  const realRoot = realpathSync(root);
  const candidate = resolve(root, cleaned);
  if (!candidate.startsWith(realRoot + sep) && !candidate.startsWith(root + sep)) {
    return { ok: false, error: "Đường dẫn dự án nằm ngoài phạm vi cho phép." };
  }
  if (!existsSync(candidate)) {
    return { ok: false, error: `Không tìm thấy thư mục dự án: ${cleaned}` };
  }

  const realCandidate = realpathSync(candidate);
  if (!realCandidate.startsWith(realRoot + sep)) {
    return { ok: false, error: "Đường dẫn dự án (liên kết mềm) nằm ngoài phạm vi cho phép." };
  }
  if (!lstatSync(realCandidate).isDirectory()) {
    return { ok: false, error: "Đường dẫn phát hành phải trỏ tới một thư mục." };
  }
  if (!existsSync(resolve(realCandidate, "manifest.json"))) {
    return { ok: false, error: "Thiếu tệp manifest.json trong thư mục dự án." };
  }

  const files: Record<string, string> = {};
  let totalBytes = 0;

  const walk = (dir: string): string | null => {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry)) continue;
      if (entry.toLowerCase().endsWith(".webos-project.json")) continue;

      const full = resolve(dir, entry);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        const realTarget = realpathSync(full);
        if (!realTarget.startsWith(realRoot + sep)) {
          return `Liên kết mềm vượt ngoài phạm vi cho phép: ${entry}`;
        }
        continue;
      }
      if (stat.isDirectory()) {
        const err = walk(full);
        if (err) return err;
        continue;
      }
      if (!ALLOWED_EXT_RE.test(entry)) continue;
      if (Object.keys(files).length >= MAX_PROJECT_FILES) {
        return `Dự án vượt quá giới hạn ${MAX_PROJECT_FILES} tệp.`;
      }
      const content = readFileSync(full, "utf8");
      totalBytes += Buffer.byteLength(content, "utf8");
      if (totalBytes > MAX_PROJECT_BYTES) {
        return "Tổng dung lượng dự án vượt quá giới hạn 2 MB.";
      }
      const rel = relative(realCandidate, full).replace(/\\/g, "/");
      files[rel] = content;
    }
    return null;
  };

  const walkErr = walk(realCandidate);
  if (walkErr) return { ok: false, error: walkErr };
  if (!files["manifest.json"]) {
    return { ok: false, error: "Thiếu tệp manifest.json trong dự án." };
  }
  return { ok: true, files };
}

function validateUploadedFiles(rawFiles: Record<string, string>): { ok: true; files: Record<string, string> } | { ok: false; error: string } {
  const entries = Object.entries(rawFiles);
  if (entries.length === 0 || entries.length > MAX_PROJECT_FILES) {
    return { ok: false, error: `Số lượng tệp phải nằm trong khoảng 1 đến ${MAX_PROJECT_FILES}.` };
  }
  const files: Record<string, string> = {};
  let totalBytes = 0;
  for (const [rawPath, content] of entries) {
    const rel = validateBundleRelPath(rawPath);
    if (!rel) {
      return { ok: false, error: `Đường dẫn tệp không hợp lệ: "${rawPath}".` };
    }
    if (typeof content !== "string") {
      return { ok: false, error: `Nội dung tệp "${rel}" phải là chuỗi văn bản.` };
    }
    totalBytes += Buffer.byteLength(content, "utf8");
    if (totalBytes > MAX_PROJECT_BYTES) {
      return { ok: false, error: "Tổng dung lượng dự án vượt quá giới hạn 2 MB." };
    }
    files[rel] = content;
  }
  if (!files["manifest.json"]) {
    return { ok: false, error: "Thiếu tệp manifest.json trong dự án." };
  }
  return { ok: true, files };
}

function collectClientSourceFiles(
  manifest: ToolManifest,
  files: Record<string, string>,
  options?: { atlOnly?: boolean },
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [relPath, content] of Object.entries(files)) {
    if (isExcludedStorePath(relPath, manifest.tests)) continue;
    if (options?.atlOnly && !relPath.toLowerCase().endsWith(".atl")) continue;
    out[relPath] = content;
  }
  return out;
}

export async function GET(request: Request): Promise<Response> {
  const auth = await authorizePublish(request);
  if (!auth.ok) {
    return Response.json({ ok: false, error: auth.error }, { status: auth.status });
  }
  const index = await readStoreIndex();
  return Response.json({ ok: true, apps: index.apps });
}

export async function POST(request: Request): Promise<Response> {
  const auth = await authorizePublish(request);
  if (!auth.ok) {
    return Response.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const rawBody = await readBodyLimited(request);
  if (rawBody === null) {
    return Response.json({ ok: false, error: "Dung lượng yêu cầu vượt quá giới hạn 2 MB." }, { status: 413 });
  }

  let bodyJson: unknown;
  try {
    bodyJson = JSON.parse(rawBody);
  } catch {
    return Response.json({ ok: false, error: "Nội dung yêu cầu không phải JSON hợp lệ." }, { status: 400 });
  }

  const parsedBody = publishRequestSchema.safeParse(bodyJson);
  if (!parsedBody.success) {
    return Response.json(
      { ok: false, error: parsedBody.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  const dryRun = parsedBody.data.dryRun === true;
  const loaded = parsedBody.data.path
    ? loadProjectFromPath(parsedBody.data.path)
    : validateUploadedFiles(parsedBody.data.files ?? {});
  if (!loaded.ok) {
    return Response.json({ ok: false, stage: "manifest", error: loaded.error }, { status: 422 });
  }

  const files = loaded.files;

  // Stage 1: Strict manifest validation
  let manifest: ToolManifest;
  try {
    manifest = parseManifest(JSON.parse(files["manifest.json"]), "manifest.json");
  } catch (cause) {
    return Response.json(
      { ok: false, stage: "manifest", error: cause instanceof Error ? cause.message : String(cause) },
      { status: 422 },
    );
  }
  if (manifest.engine === "native") {
    return Response.json(
      { ok: false, stage: "manifest", error: "Không hỗ trợ phát hành ứng dụng engine native." },
      { status: 422 },
    );
  }
  if (!isSafeVersion(manifest.version)) {
    return Response.json(
      { ok: false, stage: "manifest", error: "Phiên bản (version) chỉ được chứa chữ cái, số, dấu chấm, gạch nối và gạch dưới." },
      { status: 422 },
    );
  }
  if (!Object.hasOwn(files, manifest.entry)) {
    return Response.json(
      { ok: false, stage: "manifest", error: `Không tìm thấy tệp khởi chạy '${manifest.entry}'.` },
      { status: 422 },
    );
  }

  // Stage 2: Static validation
  const staticIssues = validateProjectFiles(files);
  const staticErrors = staticIssues.filter((d) => d.severity === "error");
  if (staticErrors.length > 0) {
    return Response.json(
      {
        ok: false,
        stage: "manifest",
        error: "Kiểm tra tĩnh dự án thất bại.",
        diagnostics: staticErrors,
      },
      { status: 422 },
    );
  }

  const clientAtlFiles = collectClientSourceFiles(manifest, files, { atlOnly: true });
  const testFiles = collectClientSourceFiles(manifest, files);

  // Stage 3: Compile check (Autolang requires 0 errors AND 0 warnings)
  if (manifest.engine === "autolang") {
    const compileDiagnostics = await compileInWorker({
      entryFile: manifest.entry,
      files: clientAtlFiles,
    });
    const errorCount = compileDiagnostics.filter((d) => d.severity === "error").length;
    const warningCount = compileDiagnostics.filter((d) => d.severity === "warn").length;
    if (errorCount > 0 || warningCount > 0) {
      return Response.json(
        {
          ok: false,
          stage: "compile",
          error: `Biên dịch không đạt (${errorCount} lỗi, ${warningCount} cảnh báo).`,
          errorCount,
          warningCount,
          diagnostics: compileDiagnostics,
        },
        { status: 422 },
      );
    }

    // Stage 4: Preview render check (GUI Autolang apps)
    if (manifest.mode !== "cli") {
      const preview = await previewInWorker({ manifest, files: clientAtlFiles });
      if (!preview.ok) {
        return Response.json(
          {
            ok: false,
            stage: "preview",
            error: preview.error ?? "Chạy thử giao diện thất bại.",
          },
          { status: 422 },
        );
      }
    }
  }

  // Stage 5: Execute all declared manifest.tests
  const testResults: TestRunSummary[] = [];
  for (const testPath of manifest.tests ?? []) {
    const rawTest = files[testPath];
    if (rawTest === undefined) {
      testResults.push({
        file: testPath,
        name: testPath,
        ok: false,
        error: `Không tìm thấy tệp kiểm thử "${testPath}".`,
      });
      continue;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawTest);
    } catch {
      testResults.push({
        file: testPath,
        name: testPath,
        ok: false,
        error: `Tệp kiểm thử "${testPath}" không phải JSON hợp lệ.`,
      });
      continue;
    }

    const parsedTest = testFileSchema.safeParse(parsedJson);
    if (!parsedTest.success) {
      testResults.push({
        file: testPath,
        name: testPath,
        ok: false,
        error: `Cấu trúc kiểm thử không hợp lệ: ${parsedTest.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; ")}`,
      });
      continue;
    }

    const testDef = parsedTest.data;
    const hasAssertion = testDef.steps.some(
      (step) => step.action === "assert_ui" || step.action === "assert_file",
    );
    if (!hasAssertion) {
      testResults.push({
        file: testPath,
        name: testDef.name ?? testPath,
        ok: false,
        error: "Tệp kiểm thử phải có ít nhất một bước assert_ui hoặc assert_file.",
      });
      continue;
    }

    const testRes = await inspect(
      "run_app_tests",
      { steps: testDef.steps },
      {
        manifest,
        files: testFiles,
        seedFiles: testDef.seedFiles ?? {},
        launchPath: testDef.launchPath,
      },
    );

    testResults.push({
      file: testPath,
      name: testDef.name ?? testPath,
      ok: Boolean(testRes.ok),
      ...(testRes.error ? { error: String(testRes.error) } : {}),
      ...(typeof testRes.failedStep === "number" ? { failedStep: testRes.failedStep } : {}),
      ...(Array.isArray(testRes.trace) ? { traceCount: testRes.trace.length } : {}),
    });
  }

  if (testResults.some((item) => !item.ok)) {
    return Response.json(
      {
        ok: false,
        stage: "test",
        error: "Kiểm thử thất bại, không thể phát hành lên App Store.",
        tests: testResults,
      },
      { status: 422 },
    );
  }

  // Stage 6: Build clean single-file store artifact
  const artifact = await buildStoreArtifact({ manifest, files });
  if (!artifact.ok) {
    return Response.json(
      { ok: false, stage: "build", error: artifact.error },
      { status: 422 },
    );
  }

  // Stage 7: Immutable release persistence (unless dryRun)
  if (dryRun) {
    return Response.json(
      {
        ok: true,
        dryRun: true,
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        fileName: artifact.fileName,
        sha256: artifact.sha256,
        rawBytes: artifact.rawBytes,
        compactBytes: artifact.compactBytes,
        savedBytes: artifact.savedBytes,
        excludedPaths: artifact.excludedPaths,
        tests: testResults,
      },
      { status: 200 },
    );
  }

  let saved: { backend: "supabase" | "local"; releasePath: string };
  try {
    if (await releaseExists(manifest.id, manifest.version, artifact.fileName)) {
      return Response.json(
        {
          ok: false,
          stage: "publish",
          error: "Phiên bản này đã được phát hành trên App Store và không thể sửa trực tiếp. Hãy tăng version trong manifest.json.",
        },
        { status: 409 },
      );
    }

    saved = await writeReleaseBundle(manifest.id, manifest.version, artifact.fileName, artifact.json);
  } catch (cause) {
    if (cause instanceof StoreReleaseConflictError) {
      return Response.json(
        {
          ok: false,
          stage: "publish",
          error: cause.message,
        },
        { status: 409 },
      );
    }
    if (cause instanceof StoreReleaseInvalidPathError) {
      return Response.json(
        { ok: false, stage: "publish", error: "Đường dẫn phát hành không hợp lệ." },
        { status: 422 },
      );
    }
    throw cause;
  }

  const publishedAt = new Date().toISOString();
  const index = await readStoreIndex();
  const existing = index.apps[manifest.id];
  const versions = existing?.versions ? [...existing.versions] : [];
  if (!versions.includes(manifest.version)) versions.push(manifest.version);

  index.apps[manifest.id] = {
    id: manifest.id,
    name: manifest.name,
    latestVersion: manifest.version,
    sha256: artifact.sha256,
    publishedAt,
    fileName: artifact.fileName,
    rawBytes: artifact.rawBytes,
    compactBytes: artifact.compactBytes,
    savedBytes: artifact.savedBytes,
    excludedPaths: artifact.excludedPaths,
    testsPassed: testResults.length,
    versions,
    supportsMobile: manifest.supportsMobile === true,
  };

  await writeStoreIndex(index);

  return Response.json(
    {
      ok: true,
      dryRun: false,
      backend: saved.backend,
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      fileName: artifact.fileName,
      sha256: artifact.sha256,
      rawBytes: artifact.rawBytes,
      compactBytes: artifact.compactBytes,
      savedBytes: artifact.savedBytes,
      excludedPaths: artifact.excludedPaths,
      tests: testResults,
      publishedAt,
      releasePath: saved.releasePath,
    },
    { status: 201 },
  );
}
