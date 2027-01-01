import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const appArg = args.find((arg) => !arg.startsWith("--")) ?? "";

const tempDir = mkdtempSync(join(tmpdir(), "webos-check-apps-"));
const outPath = join(tempDir, "report.json");
const vitestBin = resolve(process.cwd(), "node_modules/vitest/vitest.mjs");

try {
  const run = spawnSync(
    process.execPath,
    [vitestBin, "run", "src/app/api/autolang/compile-all/cli-runner.test.ts", "--reporter=dot"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: asJson ? "pipe" : "pipe",
      env: {
        ...process.env,
        WEBOS_CLI_CHECK_APPS: "1",
        WEBOS_CLI_CHECK_APP: appArg,
        WEBOS_CLI_CHECK_OUT: outPath,
      },
    },
  );

  let report;
  try {
    report = JSON.parse(readFileSync(outPath, "utf8"));
  } catch {
    const fallback = (run.stderr || run.stdout || "Không chạy được bộ kiểm tra biên dịch.").trim();
    console.error(fallback);
    process.exit(1);
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  }

  if (report.error && !Array.isArray(report.results)) {
    console.error(report.error);
    process.exit(1);
  }

  const results = Array.isArray(report.results) ? report.results : [];
  if (results.length === 0) {
    console.error(
      appArg
        ? `Không tìm thấy ứng dụng Autolang nào khớp "${appArg}".`
        : "Không tìm thấy ứng dụng Autolang nào để kiểm tra.",
    );
    process.exit(1);
  }

  for (const item of results) {
    const status = item.ok ? "OK" : "LOI";
    const meta = `${item.durationMs.toFixed(0)} ms, ${item.errorCount} loi, ${item.warningCount} canh bao`;
    console.log(`[${status}] ${item.appId} (${item.source}) - ${meta}`);
    for (const diag of item.diagnostics ?? []) {
      const loc = diag.file
        ? `${diag.file}${diag.line !== undefined ? `:${diag.line}` : ""}${diag.col !== undefined ? `:${diag.col}` : ""}`
        : item.entryFile;
      const code = diag.code ? `[${diag.code}] ` : "";
      console.log(`  - ${diag.severity}: ${loc} ${code}${diag.message}`);
    }
  }

  console.log(
    `Tong: ${report.total} app | Dat: ${report.passed} | Loi: ${report.failed} | Thoi gian: ${report.durationMs.toFixed(0)} ms`,
  );
  process.exit(report.ok ? 0 : 1);
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
