import { CUSTOM_APPS_DIR, listCustomApps, listInvalidApps, readProjectFiles } from "@/apps/custom-apps";
import { checkAutolangSyntaxAndTypes } from "@/apps/native/studio/autolang-check";
import { deployProjectSchedules } from "@/apps/native/studio/scheduler/deploy-service";
import { compactProjectFiles } from "@/apps/native/studio/studio-build";
import { downloadProjectBundle, serializeProjectBundle } from "@/apps/native/studio/studio-project-bundle";
import { formatBytes } from "@/lib/format";
import { osFs } from "@/lib/os-fs";
import { basename, dirname, displayPath, HOME, isInside, joinPath, normalizeFsPath } from "@/lib/path";
import { discoverScheduleProject } from "@/runtime/autolang/scheduler/manifest/discovery";
import { parseManifest } from "@/runtime/contracts/manifest";
import { openApp } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useShellStore } from "@/store/shell-store";

export interface LocalShellContext {
  cwd: string;
  history: string[];
  setCwd(next: string): void;
  clear(): void;
  openCloud(command?: string): void;
  openFile?(path: string): void;
}

export interface LocalCommandResult {
  output: string;
  error?: boolean;
}

export const LOCAL_COMMAND_NAMES = [
  "help",
  "clear",
  "pwd",
  "ls",
  "cd",
  "tree",
  "cat",
  "head",
  "tail",
  "touch",
  "mkdir",
  "rm",
  "cp",
  "mv",
  "stat",
  "wc",
  "find",
  "grep",
  "echo",
  "du",
  "date",
  "whoami",
  "uname",
  "env",
  "which",
  "history",
  "apps",
  "open",
  "sync",
  "atl",
  "terminal",
  "cloud",
] as const;

interface ShellToken {
  text: string;
  /** An unquoted `&&`, `||`, `;`, `|`, `&`, `>` or `>>`. */
  operator: boolean;
  /** Same as `text`, but unquoted `*` and `?` are ANY_TEXT and ANY_CHAR. */
  pattern: string;
  start: number;
  end: number;
}

const ANY_TEXT = "\u0001";
const ANY_CHAR = "\u0002";

/** Commands that take several files, so an unquoted `*` or `?` lists the matching names. */
const GLOB_COMMANDS: ReadonlySet<string> = new Set(["ls", "dir", "cat", "wc", "rm", "cp", "mv", "grep"]);

/** Splits a line into words and operators; quoted or escaped characters are always text. */
function lexCommand(input: string): ShellToken[] {
  const tokens: ShellToken[] = [];
  let current = "";
  let pattern = "";
  let start = -1;
  let quote: '"' | "'" | null = null;
  const begin = (at: number) => {
    if (start < 0) start = at;
  };
  const add = (ch: string, marker = ch) => {
    current += ch;
    pattern += marker;
  };
  const flush = (end: number) => {
    if (start >= 0) tokens.push({ text: current, operator: false, pattern, start, end });
    current = "";
    pattern = "";
    start = -1;
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && (input[i + 1] === '"' || input[i + 1] === "\\")) {
        add(input[i + 1]);
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        add(ch);
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      begin(i);
      continue;
    }
    if (ch === "\\" && i + 1 < input.length) {
      begin(i);
      add(input[i + 1]);
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      flush(i);
      continue;
    }
    const operator = /^(&&|\|\||>>|[;|>&])/.exec(input.slice(i, i + 2))?.[0];
    if (operator) {
      flush(i);
      tokens.push({ text: operator, operator: true, pattern: operator, start: i, end: i + operator.length });
      i += operator.length - 1;
      continue;
    }
    begin(i);
    add(ch, ch === "*" ? ANY_TEXT : ch === "?" ? ANY_CHAR : ch);
  }
  if (quote) throw new Error(`Thiếu dấu ${quote} đóng.`);
  flush(input.length);
  return tokens;
}

/** Splits a command line respecting single/double quotes and backslash escapes. */
export function tokenizeCommand(input: string): string[] {
  return lexCommand(input).map((token) => token.text);
}

interface ParsedCommand {
  words: Array<Pick<ShellToken, "text" | "pattern">>;
  redirect: { path: string; append: boolean } | null;
  /** Skip this command when the previous one failed (`&&`). */
  needsSuccess: boolean;
}

function parseCommandLine(line: string): ParsedCommand[] {
  const commands: ParsedCommand[] = [];
  let current: ParsedCommand = { words: [], redirect: null, needsSuccess: false };
  const tokens = lexCommand(line);
  for (let i = 0; i < tokens.length; i += 1) {
    const { text, pattern, operator } = tokens[i];
    if (!operator) {
      current.words.push({ text, pattern });
    } else if (text === ">" || text === ">>") {
      const target = tokens[i + 1];
      if (!target || target.operator || !target.text) throw new Error(`Thiếu tên tệp sau ${text}.`);
      if (current.redirect) throw new Error("Mỗi lệnh chỉ được chuyển kết quả vào một tệp.");
      current.redirect = { path: target.text, append: text === ">>" };
      i += 1;
    } else if (text === "&&" || text === ";") {
      if (current.words.length === 0) throw new Error(`Thiếu lệnh trước ${text}.`);
      commands.push(current);
      current = { words: [], redirect: null, needsSuccess: text === "&&" };
    } else {
      throw new Error(`Local Terminal chưa hỗ trợ ${text}. Đặt trong dấu nháy nếu là văn bản, hoặc dùng \`cloud\`.`);
    }
  }
  if (current.words.length > 0) commands.push(current);
  else if (current.redirect || current.needsSuccess) throw new Error("Thiếu lệnh.");
  return commands;
}

function resolveUserPath(cwd: string, raw: string | undefined): string {
  if (raw === undefined || raw === "~") return HOME;
  if (!raw) throw new Error("Đường dẫn trống.");
  if (raw.startsWith("~/")) raw = `${HOME}/${raw.slice(2)}`;
  const target = normalizeFsPath(raw, cwd);
  // Falling back to home here would run the command on the wrong folder.
  if (!isInside(target, HOME)) throw new Error(`Nằm ngoài thư mục ~: ${raw}`);
  return target;
}

/** Existing names for a word with an unquoted `*` or `?`; the word itself when nothing matches. */
async function expandWord(cwd: string, word: ParsedCommand["words"][number]): Promise<string[]> {
  if (word.text === word.pattern) return [word.text];
  const slash = word.pattern.lastIndexOf("/");
  const dirPattern = word.pattern.slice(0, slash + 1);
  const namePattern = word.pattern.slice(slash + 1);
  if (dirPattern.includes(ANY_TEXT) || dirPattern.includes(ANY_CHAR)) {
    throw new Error(`Chỉ dùng được * và ? ở phần tên cuối: ${word.text}`);
  }
  const source = namePattern
    .replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
    .replaceAll(ANY_TEXT, ".*")
    .replaceAll(ANY_CHAR, ".");
  const regex = new RegExp(`^${source}$`, "su");
  const dir = resolveUserPath(cwd, dirPattern || ".");
  if ((await osFs.stat(dir))?.kind !== "dir") return [word.text];
  const names = (await osFs.list(dir))
    .map((entry) => entry.name)
    .filter((name) => regex.test(name) && (!name.startsWith(".") || namePattern.startsWith(".")))
    .sort((a, b) => a.localeCompare(b));
  // `./` keeps a file named like an option from being read as one.
  return names.length > 0 ? names.map((name) => `${dirPattern || (name.startsWith("-") ? "./" : "")}${name}`) : [word.text];
}

async function expandArgs(cwd: string, cmd: string, words: ParsedCommand["words"]): Promise<string[]> {
  if (!GLOB_COMMANDS.has(cmd)) return words.map((word) => word.text);
  // The first plain word of grep is the text to look for.
  const literal = cmd === "grep" ? words.findIndex((word) => !word.text.startsWith("-")) : -1;
  const args: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    args.push(...(i === literal ? [words[i].text] : await expandWord(cwd, words[i])));
  }
  return args;
}

/** `cp` and `mv`: one source to a new name, or several into an existing folder. */
async function transfer(cmd: "cp" | "mv", args: string[], cwd: string): Promise<LocalCommandResult> {
  const paths = args.filter((a) => !a.startsWith("-"));
  if (paths.length < 2) {
    return { output: `Cách dùng: ${cmd}${cmd === "cp" ? " [-r]" : ""} <nguồn...> <đích>`, error: true };
  }
  const rawTarget = paths.pop()!;
  const target = resolveUserPath(cwd, rawTarget);
  if (paths.length > 1 && (await osFs.stat(target))?.kind !== "dir") {
    return { output: `${cmd}: đích phải là thư mục có sẵn khi có nhiều nguồn: ${rawTarget}`, error: true };
  }
  for (const raw of paths) {
    const source = resolveUserPath(cwd, raw);
    const destination = await resolveDestination(source, target);
    if (cmd === "cp") await osFs.copy(source, destination);
    else await osFs.move(source, destination);
  }
  return { output: "" };
}

/** Like the Unix tools: copying or moving onto a folder places the item inside it. */
async function resolveDestination(source: string, target: string): Promise<string> {
  const stat = await osFs.stat(target);
  return stat?.kind === "dir" && target !== source ? joinPath(target, basename(source)) : target;
}

/** Text lines without the empty one that follows a trailing newline. */
function textLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function nameMatcher(pattern: string): (name: string) => boolean {
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*+/g, ".*")
    .replace(/\?/g, ".");
  const regex = new RegExp(`^${source}$`, "i");
  return (name) => regex.test(name);
}

async function resolveProjectIdFromArg(cwd: string, arg?: string): Promise<string | null> {
  if (arg) {
    const trimmed = arg.trim();
    if (!trimmed.includes("/") && !trimmed.startsWith(".")) {
      const candidate = joinPath(CUSTOM_APPS_DIR, trimmed);
      if (await osFs.exists(joinPath(candidate, "manifest.json"))) return trimmed;
    }
    const targetDir = resolveUserPath(cwd, trimmed);
    if (targetDir.startsWith(`${CUSTOM_APPS_DIR}/`)) {
      const rel = targetDir.slice(CUSTOM_APPS_DIR.length + 1);
      const id = rel.split("/")[0];
      if (id && (await osFs.exists(joinPath(CUSTOM_APPS_DIR, `${id}/manifest.json`)))) return id;
    }
    return null;
  }
  if (cwd.startsWith(`${CUSTOM_APPS_DIR}/`)) {
    const rel = cwd.slice(CUSTOM_APPS_DIR.length + 1);
    const id = rel.split("/")[0];
    if (id && (await osFs.exists(joinPath(CUSTOM_APPS_DIR, `${id}/manifest.json`)))) return id;
  }
  return null;
}

function formatHelp(): string {
  return [
    "Local Terminal (chạy trực tiếp trên trình duyệt — không tốn tài nguyên Cloud)",
    "",
    "Tệp tin & thư mục:",
    "  pwd, ls [-l|-a], cd [dir], tree [dir], stat <path>, du [dir]",
    "  cat <file>, head [-n N] <file>, tail [-n N] <file>, wc <file>",
    "  touch <file>, mkdir [-p] <dir>, rm [-r|-f] <path>, cp [-r] <src...> <dst>, mv <src...> <dst>",
    "  find [dir] [từ-khóa | -name \"*.txt\"], grep [-i] <mẫu> <file...>, echo <text> [>|>> file]",
    "  Ký tự đại diện * và ? dùng được với ls, cat, wc, rm, cp, mv, grep",
    "  Nối lệnh: a && b (chạy b khi a thành công), a ; b (luôn chạy b)",
    "",
    "Autolang (atl):",
    "  atl list                 Liệt kê các dự án Autolang trong ~/Apps",
    "  atl check [appId|path]   Kiểm tra lỗi biên dịch toàn bộ dự án",
    "  atl build [appId|path] [--deploy]  Kiểm tra, nén gọn, xuất gói (thêm --deploy để đẩy schedule/)",
    "  atl bundle [appId|path]  Xuất gói dự án nguyên bản (không nén)",
    "  atl deploy [appId|path]  Triển khai các tác vụ schedule/ lên dịch vụ lập lịch",
    "  atl publish [appId|path] [--dry-run]  Kiểm thử, đóng gói và phát hành lên App Store",
    "  atl run [appId]          Mở và chạy ứng dụng",
    "  atl version              Xem thông tin Autolang CLI cục bộ",
    "",
    "Hệ thống & Cloud:",
    "  apps                     Liệt kê ứng dụng đã đăng ký",
    "  open <appId|path>        Mở ứng dụng hoặc tệp",
    "  sync                     Đồng bộ dữ liệu cũ từ đám mây và gộp dữ liệu cục bộ",
    "  terminal --cloud         Chuyển Terminal hiện tại sang chế độ Cloud",
    "  terminal --local         Chuyển về chế độ Local",
    "  terminal --status        Xem chế độ Terminal hiện tại",
    "  history, date, whoami, uname, env, which <cmd>, clear, help",
  ].join("\n");
}

async function runTree(dir: string, prefix = "", depth = 0, maxDepth = 4): Promise<string[]> {
  if (depth >= maxDepth) return [];
  const entries = await osFs.list(dir);
  const lines: string[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const last = i === entries.length - 1;
    lines.push(`${prefix}${last ? "└── " : "├── "}${entry.name}${entry.kind === "dir" ? "/" : ""}`);
    if (entry.kind === "dir") {
      lines.push(...(await runTree(entry.path, `${prefix}${last ? "    " : "│   "}`, depth + 1, maxDepth)));
    }
  }
  return lines;
}

async function runFind(dir: string, matches: (name: string, path: string) => boolean, out: string[]): Promise<void> {
  const entries = await osFs.list(dir);
  for (const entry of entries) {
    if (matches(entry.name, entry.path)) {
      out.push(displayPath(entry.path));
    }
    if (entry.kind === "dir") {
      await runFind(entry.path, matches, out);
    }
  }
}

async function runAtl(args: string[], ctx: LocalShellContext): Promise<LocalCommandResult> {
  const sub = args[0] ?? "help";

  if (sub === "help" || sub === "--help" || sub === "-h") {
    return {
      output: [
        "Cách dùng: atl <lệnh> [tùy chọn]",
        "  list                 Liệt kê dự án trong ~/Apps",
        "  check [appId|path]   Kiểm tra lỗi biên dịch",
        "  build [appId|path] [--deploy]  Kiểm tra, làm gọn, xuất gói (thêm --deploy để đẩy schedule/)",
        "  bundle [appId|path]  Xuất gói <appId>.webos-project.json nguyên bản",
        "  deploy [appId|path]  Triển khai schedule/ lên dịch vụ lập lịch",
        "  publish [appId|path] [--dry-run]  Kiểm thử, đóng gói sạch và phát hành lên App Store",
        "  run [appId]          Mở ứng dụng",
        "  version              Phiên bản công cụ atl",
      ].join("\n"),
    };
  }

  if (sub === "version" || sub === "--version" || sub === "-v") {
    return { output: "atl 1.0.0 (WebOS Local CLI · autolang-compiler)" };
  }

  if (sub === "list" || sub === "ls") {
    const customs = await listCustomApps().catch(() => []);
    const invalid = await listInvalidApps();
    if (customs.length + invalid.length === 0) return { output: "Chưa có dự án nào trong ~/Apps." };
    return {
      output: [
        ...customs.map((m) => `${m.id.padEnd(22)} v${m.version.padEnd(8)} [${m.engine}]  ${m.name}`),
        ...invalid.map(({ name, reason }) => `${name.padEnd(22)} [không dùng được]  ${reason}`),
      ].join("\n"),
    };
  }

  if (sub === "run") {
    const appId = (await resolveProjectIdFromArg(ctx.cwd, args[1])) ?? args[1];
    if (!appId) return { output: "Thiếu mã ứng dụng. Ví dụ: atl run uptime-monitor", error: true };
    await openApp(appId);
    return { output: `Đã mở ứng dụng: ${appId}` };
  }

  if (sub === "check" || sub === "build" || sub === "bundle" || sub === "deploy" || sub === "publish") {
    const rest = args.slice(1);
    const flags = new Set(rest.filter((a) => a.startsWith("-")));
    const positionals = rest.filter((a) => !a.startsWith("-"));
    const targetArg = positionals[0];
    const shouldDeployAfterBuild = sub === "build" && (flags.has("--deploy") || flags.has("-d"));
    const dryRun = sub === "publish" && flags.has("--dry-run");

    const appId = await resolveProjectIdFromArg(ctx.cwd, targetArg);
    if (!appId) {
      return {
        output: `Không tìm thấy dự án Autolang hợp lệ${targetArg ? `: ${targetArg}` : ""}. Dùng \`atl list\` để xem danh sách hoặc cd vào ~/Apps/<appId>.`,
        error: true,
      };
    }

    const files = await readProjectFiles(appId);
    const rawManifest = files["manifest.json"];
    if (!rawManifest) return { output: `Dự án ${appId} thiếu manifest.json.`, error: true };
    const manifest = parseManifest(JSON.parse(rawManifest), appId);

    if (sub === "publish") {
      const response = await fetch("/api/apps/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files, dryRun }),
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        stage?: string;
        error?: string;
        dryRun?: boolean;
        id?: string;
        version?: string;
        fileName?: string;
        sha256?: string;
        rawBytes?: number;
        compactBytes?: number;
        savedBytes?: number;
        excludedPaths?: string[];
        tests?: Array<{ file: string; name?: string; ok: boolean; error?: string; failedStep?: number }>;
        diagnostics?: Array<{ file?: string; line?: number; column?: number; severity?: string; message?: string }>;
        releasePath?: string;
      } | null;

      if (!response.ok || !payload?.ok) {
        const lines = [
          `Phát hành thất bại (${payload?.stage ?? `HTTP ${response.status}`}): ${payload?.error ?? "Không thể hoàn tất phát hành."}`,
        ];
        for (const t of payload?.tests ?? []) {
          lines.push(`  [${t.ok ? "ĐẠT" : "LỖI"}] ${t.name ?? t.file}${t.error ? ` — ${t.error}` : ""}`);
        }
        for (const d of payload?.diagnostics ?? []) {
          lines.push(`  [${d.severity ?? "error"}] ${d.file ?? ""}${d.line ? `:${d.line}:${d.column ?? 1}` : ""} ${d.message ?? ""}`);
        }
        return { output: lines.join("\n"), error: true };
      }

      const lines = [
        `${payload.dryRun ? "Kiểm duyệt phát hành đạt (dry-run)" : "Đã phát hành lên App Store"}: ${payload.id ?? appId} v${payload.version ?? manifest.version}`,
        `  Tệp xuất ra:  ${payload.fileName ?? `${appId}.webos-project.json`}`,
        `  Dung lượng:   ${formatBytes(payload.rawBytes ?? 0)} -> ${formatBytes(payload.compactBytes ?? 0)} (tiết kiệm ${payload.savedBytes ?? 0} B)`,
        `  Đã loại bỏ:   ${(payload.excludedPaths ?? []).length} tệp nội bộ/kiểm thử`,
        `  Mã băm:       ${payload.sha256 ?? ""}`,
      ];
      if ((payload.tests ?? []).length > 0) {
        lines.push(`  Kiểm thử:     ${payload.tests?.length ?? 0} kịch bản đạt`);
        for (const t of payload.tests ?? []) {
          lines.push(`    [ĐẠT] ${t.name ?? t.file}`);
        }
      } else {
        lines.push("  Kiểm thử:     Không khai báo manifest.tests");
      }
      if (payload.releasePath) {
        lines.push(`  Bản phát hành: ${payload.releasePath}`);
      }
      return { output: lines.join("\n") };
    }

    if (sub === "bundle") {
      const res = serializeProjectBundle({ manifest, files });
      if (!res.ok) return { output: res.error, error: true };
      if (typeof document !== "undefined") downloadProjectBundle(res.suggestedFileName, res.json);
      return { output: `Đã xuất gói nguyên bản: ${res.suggestedFileName}` };
    }

    if (sub === "deploy") {
      const res = await deployProjectSchedules({ projectId: appId, files });
      if (!res.ok) {
        const details = res.diagnostics.map((d) => `  [${d.severity}] ${d.file}:${d.line}:${d.column} ${d.message}`);
        return {
          output: [`Triển khai Schedule thất bại: ${res.error ?? "Có lỗi cấu hình."}`, ...details].join("\n"),
          error: true,
        };
      }
      return {
        output: `Đã triển khai Schedule cho ${appId} (v${res.version ?? "?"}, ${res.scheduleCount} tác vụ).`,
      };
    }

    const diagnostics = await checkAutolangSyntaxAndTypes({
      entryFile: manifest.entry,
      files,
    });
    const errors = diagnostics.filter((d) => d.severity === "error");
    const warnings = diagnostics.filter((d) => d.severity === "warn");

    if (sub === "check") {
      if (diagnostics.length === 0) {
        return { output: `OK: ${appId} không có lỗi hoặc cảnh báo.` };
      }
      const lines = diagnostics.map(
        (d) => `[${d.severity}] ${d.file}:${d.line}:${d.column} ${d.message}`,
      );
      return {
        output: [`Kết quả kiểm tra ${appId} (${errors.length} lỗi, ${warnings.length} cảnh báo):`, ...lines].join("\n"),
        error: errors.length > 0,
      };
    }

    // sub === "build"
    if (errors.length > 0) {
      const lines = errors.map((d) => `  [error] ${d.file}:${d.line}:${d.column} ${d.message}`);
      return {
        output: [`Build thất bại: ${appId} còn ${errors.length} lỗi cần sửa:`, ...lines].join("\n"),
        error: true,
      };
    }

    const compacted = compactProjectFiles(files);
    const bundled = serializeProjectBundle({ manifest, files: compacted.files });
    if (!bundled.ok) return { output: `Đóng gói thất bại: ${bundled.error}`, error: true };

    const outName = `${appId}.build.webos-project.json`;
    if (typeof document !== "undefined") downloadProjectBundle(outName, bundled.json);

    const lines = [
      `Build hoàn tất: ${appId}`,
      `  Gói xuất ra: ${outName}`,
      `  Dung lượng:  ${formatBytes(compacted.rawBytes)} -> ${formatBytes(compacted.compactBytes)} (tiết kiệm ${compacted.savedBytes} B)`,
      `  Cảnh báo:    ${warnings.length}`,
    ];

    if (shouldDeployAfterBuild) {
      const discovery = discoverScheduleProject(files);
      if (discovery.schedules.length === 0) {
        lines.push("  Schedule:    Không có tác vụ trong schedule/ (bỏ qua triển khai).");
      } else {
        const deployRes = await deployProjectSchedules({ projectId: appId, files });
        if (!deployRes.ok) {
          const details = deployRes.diagnostics.map((d) => `  [${d.severity}] ${d.file}:${d.line}:${d.column} ${d.message}`);
          lines.push(`  Triển khai Schedule thất bại: ${deployRes.error ?? "Có lỗi cấu hình."}`);
          lines.push(...details);
          return {
            output: lines.join("\n"),
            error: true,
          };
        }
        lines.push(`  Schedule:    Chạy thử đạt, đã triển khai v${deployRes.version ?? "?"} (${deployRes.scheduleCount} tác vụ).`);
      }
    } else {
      lines.push(
        `  Ghi chú:     Mã nguồn gốc trong ~/Apps/${appId} được giữ nguyên. Dùng \`atl build ${appId} --deploy\` hoặc \`atl deploy ${appId}\` nếu cần đẩy Schedule.`,
      );
    }

    return {
      output: lines.join("\n"),
    };
  }

  return { output: `Không nhận diện lệnh \`atl ${sub}\`. Dùng \`atl help\` để xem danh sách.`, error: true };
}

export async function executeLocalCommand(rawLine: string, ctx: LocalShellContext): Promise<LocalCommandResult> {
  const line = rawLine.trim();
  if (!line) return { output: "" };

  // Everything after `cloud` belongs to the Linux shell, pipes and `&&` included.
  const cloudCommand = /^cloud\s+(.+)$/s.exec(line)?.[1];
  if (cloudCommand) {
    ctx.openCloud(cloudCommand);
    return { output: "Đang chuyển Terminal sang chế độ Cloud..." };
  }

  let commands: ParsedCommand[];
  try {
    // The whole line is checked first, so a typo never leaves it half done.
    commands = parseCommandLine(line);
  } catch (cause) {
    return { output: cause instanceof Error ? cause.message : String(cause), error: true };
  }

  // `cd` must affect the commands after it, but the caller's context may be a snapshot.
  let cwd = ctx.cwd;
  const chained: LocalShellContext = {
    ...ctx,
    get cwd() {
      return cwd;
    },
    setCwd(next) {
      cwd = next;
      ctx.setCwd(next);
    },
  };
  const outputs: string[] = [];
  let failed = false;
  for (const command of commands) {
    if (command.needsSuccess && failed) continue;
    const result = await executeParsedCommand(command, chained);
    failed = Boolean(result.error);
    if (result.output) outputs.push(result.output);
  }
  return { output: outputs.join("\n"), error: failed };
}

async function executeParsedCommand(command: ParsedCommand, ctx: LocalShellContext): Promise<LocalCommandResult> {
  const { redirect } = command;
  const [first, ...words] = command.words;
  const cmd = first?.text ?? "";

  const finalize = async (result: LocalCommandResult): Promise<LocalCommandResult> => {
    if (!redirect || result.error) return result;
    const redirectTarget = { path: resolveUserPath(ctx.cwd, redirect.path), append: redirect.append };
    const prev = redirectTarget.append && (await osFs.exists(redirectTarget.path))
      ? await osFs.readText(redirectTarget.path)
      : "";
    const next = prev ? `${prev}${prev.endsWith("\n") ? "" : "\n"}${result.output}` : result.output;
    await osFs.writeText(redirectTarget.path, next);
    return { output: "" };
  };

  try {
    const args = await expandArgs(ctx.cwd, cmd, words);
    switch (cmd) {
      case "help":
        return await finalize({ output: formatHelp() });
      case "clear":
      case "cls":
        ctx.clear();
        return { output: "" };
      case "pwd":
        return await finalize({ output: displayPath(ctx.cwd) });
      case "whoami":
        return await finalize({ output: useAuthStore.getState().user.name || "local" });
      case "uname":
        return await finalize({ output: "WebOS LocalShell (browser)" });
      case "date":
        return await finalize({ output: new Date().toLocaleString("vi-VN") });
      case "history":
        return await finalize({
          output: ctx.history.map((item, i) => `${String(i + 1).padStart(4)}  ${item}`).join("\n"),
        });
      case "env": {
        const user = useAuthStore.getState().user;
        return await finalize({
          output: [
            `HOME=${displayPath(HOME)}`,
            `PWD=${displayPath(ctx.cwd)}`,
            `USER=${user.name}`,
            `SCOPE=${user.id}`,
            `SHELL=webos-local`,
          ].join("\n"),
        });
      }
      case "which": {
        const name = args[0];
        if (!name) return { output: "Cách dùng: which <lệnh>", error: true };
        return await finalize({
          output: (LOCAL_COMMAND_NAMES as readonly string[]).includes(name)
            ? `local-builtin:${name}`
            : `Không tìm thấy lệnh: ${name}`,
          error: !(LOCAL_COMMAND_NAMES as readonly string[]).includes(name),
        });
      }
      case "echo":
        return await finalize({ output: args.join(" ") });
      case "cd": {
        const target = resolveUserPath(ctx.cwd, args[0]);
        const stat = await osFs.stat(target);
        if (!stat || stat.kind !== "dir") {
          return { output: `cd: không tìm thấy thư mục: ${args[0] ?? "~"}`, error: true };
        }
        ctx.setCwd(target);
        return { output: "" };
      }
      case "ls":
      case "dir": {
        const flags = args.filter((a) => a.startsWith("-")).join("");
        const longFmt = flags.includes("l");
        const showAll = flags.includes("a");
        const paths = args.filter((a) => !a.startsWith("-"));
        if (paths.length === 0) paths.push(".");
        const files: string[] = [];
        const folders: string[] = [];
        for (const raw of paths) {
          const target = resolveUserPath(ctx.cwd, raw);
          const stat = await osFs.stat(target);
          if (!stat) return { output: `ls: không tìm thấy: ${raw}`, error: true };
          if (stat.kind === "file") {
            files.push(longFmt ? `${formatBytes(stat.size).padStart(9)}  ${basename(target)}` : basename(target));
            continue;
          }
          const entries = (await osFs.list(target)).filter((e) => showAll || !e.name.startsWith("."));
          const rows = entries.map((e) => {
            const name = e.kind === "dir" ? `${e.name}/` : e.name;
            if (!longFmt) return name;
            const size = (e.kind === "dir" ? "-" : formatBytes(e.size)).padStart(9);
            const when = e.modifiedAt ? new Date(e.modifiedAt).toLocaleDateString("vi-VN") : "—";
            return `${e.kind === "dir" ? "d" : "-"}  ${size}  ${when.padEnd(10)}  ${name}`;
          });
          const listing = rows.join(longFmt ? "\n" : "  ");
          folders.push(paths.length > 1 ? `${raw}:\n${listing}` : listing);
        }
        const fileRows = files.length > 0 ? [files.join(longFmt ? "\n" : "  ")] : [];
        return await finalize({ output: [...fileRows, ...folders].join("\n") });
      }
      case "tree": {
        const target = resolveUserPath(ctx.cwd, args[0] ?? ".");
        const stat = await osFs.stat(target);
        if (!stat || stat.kind !== "dir") return { output: `tree: không phải thư mục: ${args[0]}`, error: true };
        const lines = await runTree(target);
        return await finalize({ output: [displayPath(target), ...lines].join("\n") });
      }
      case "stat": {
        if (!args[0]) return { output: "Cách dùng: stat <đường-dẫn>", error: true };
        const target = resolveUserPath(ctx.cwd, args[0]);
        const stat = await osFs.stat(target);
        if (!stat) return { output: `stat: không tìm thấy: ${args[0]}`, error: true };
        return await finalize({
          output: [
            `Đường dẫn: ${displayPath(target)}`,
            `Loại:      ${stat.kind === "dir" ? "Thư mục" : "Tệp"}`,
            `Kích thước: ${formatBytes(stat.size)} (${stat.size} B)`,
            `Cập nhật:  ${stat.modifiedAt ? new Date(stat.modifiedAt).toLocaleString("vi-VN") : "—"}`,
          ].join("\n"),
        });
      }
      case "du": {
        const stats = await osFs.stats();
        return await finalize({
          output: `${formatBytes(stats.bytes)} (${stats.files} tệp, ${stats.dirs} thư mục)`,
        });
      }
      case "cat": {
        if (!args[0]) return { output: "Cách dùng: cat <tệp>", error: true };
        const texts: string[] = [];
        for (const arg of args) texts.push(await osFs.readText(resolveUserPath(ctx.cwd, arg)));
        return await finalize({
          output: texts.reduce((all, text) => (all && !all.endsWith("\n") ? `${all}\n${text}` : all + text)),
        });
      }
      case "head":
      case "tail": {
        let count = 10;
        let fileArg: string | undefined;
        for (let i = 0; i < args.length; i += 1) {
          if (args[i] === "-n" && args[i + 1]) {
            count = Math.max(1, Number.parseInt(args[i + 1], 10) || 10);
            i += 1;
          } else if (/^-(n?)\d+$/.test(args[i])) {
            count = Math.max(1, Number.parseInt(args[i].replace(/^-n?/, ""), 10));
          } else {
            fileArg = args[i];
          }
        }
        if (!fileArg) return { output: `Cách dùng: ${cmd} [-n N] <tệp>`, error: true };
        const lines = textLines(await osFs.readText(resolveUserPath(ctx.cwd, fileArg)));
        return await finalize({
          output: (cmd === "head" ? lines.slice(0, count) : lines.slice(-count)).join("\n"),
        });
      }
      case "wc": {
        if (!args[0]) return { output: "Cách dùng: wc <tệp>", error: true };
        const rows: string[] = [];
        for (const arg of args) {
          const target = resolveUserPath(ctx.cwd, arg);
          if (args.length > 1 && (await osFs.stat(target))?.kind === "dir") continue;
          const text = await osFs.readText(target);
          const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
          const bytes = new TextEncoder().encode(text).byteLength;
          rows.push(`${textLines(text).length} dòng  ${wordCount} từ  ${bytes} byte  ${arg}`);
        }
        return await finalize({ output: rows.join("\n") });
      }
      case "touch": {
        if (!args[0]) return { output: "Cách dùng: touch <tệp>", error: true };
        for (const arg of args) {
          const target = resolveUserPath(ctx.cwd, arg);
          if (!(await osFs.exists(target))) await osFs.writeText(target, "");
        }
        return { output: "" };
      }
      case "mkdir": {
        const targets = args.filter((a) => !a.startsWith("-"));
        if (targets.length === 0) return { output: "Cách dùng: mkdir [-p] <thư-mục>", error: true };
        for (const raw of targets) {
          const target = resolveUserPath(ctx.cwd, raw);
          if (!(await osFs.exists(target))) {
            await osFs.mkdir(target);
          }
        }
        return { output: "" };
      }
      case "rm": {
        const flags = args.filter((a) => a.startsWith("-")).join("");
        const targets = args.filter((a) => !a.startsWith("-"));
        if (targets.length === 0) return { output: "Cách dùng: rm [-r|-f] <đường-dẫn>", error: true };
        const recursive = /r/i.test(flags);
        if (recursive && words.some((word) => word.text !== word.pattern)) {
          // `rm -r *` in the wrong folder would wipe the whole account.
          const chosen = new Set(targets.map((raw) => resolveUserPath(ctx.cwd, raw)));
          const top = (await osFs.list(HOME)).filter((entry) => !entry.name.startsWith("."));
          if (top.length > 1 && top.every((entry) => chosen.has(entry.path))) {
            return { output: "rm: không xóa toàn bộ ~ bằng ký tự đại diện. Hãy ghi rõ từng thư mục.", error: true };
          }
        }
        for (const raw of targets) {
          const target = resolveUserPath(ctx.cwd, raw);
          if (target === HOME) return { output: "rm: không thể xóa thư mục gốc ~", error: true };
          if (!(await osFs.exists(target))) {
            if (!flags.includes("f")) return { output: `rm: không tìm thấy: ${raw}`, error: true };
            continue;
          }
          await osFs.remove(target, { recursive });
        }
        return { output: "" };
      }
      case "cp":
      case "mv":
        return await transfer(cmd, args, ctx.cwd);
      case "find": {
        const usage = { output: 'Cách dùng: find [thư-mục] [từ-khóa | -name "*.txt"]', error: true };
        const hasDir = args.length > 0 && !args[0].startsWith("-");
        const dir = hasDir ? resolveUserPath(ctx.cwd, args[0]) : ctx.cwd;
        const rest = hasDir ? args.slice(1) : args;
        let matches: (name: string, path: string) => boolean;
        if (rest[0]?.startsWith("-")) {
          if ((rest[0] !== "-name" && rest[0] !== "-iname") || rest.length !== 2) return usage;
          matches = nameMatcher(rest[1]);
        } else {
          if (rest.length > 1) return usage;
          const needle = (rest[0] ?? "").toLowerCase();
          matches = (name, path) => name.toLowerCase().includes(needle) || path.toLowerCase().includes(needle);
        }
        const found: string[] = [];
        await runFind(dir, matches, found);
        return await finalize({ output: found.join("\n") });
      }
      case "grep": {
        const flags = args.filter((a) => a.startsWith("-")).join("");
        const rest = args.filter((a) => !a.startsWith("-"));
        if (rest.length < 2) return { output: "Cách dùng: grep [-i] <mẫu> <tệp...>", error: true };
        const [pattern, ...fileArgs] = rest;
        const insensitive = flags.includes("i");
        const needle = insensitive ? pattern.toLowerCase() : pattern;
        const matches: string[] = [];
        for (const fileArg of fileArgs) {
          const target = resolveUserPath(ctx.cwd, fileArg);
          if (fileArgs.length > 1 && (await osFs.stat(target))?.kind === "dir") continue;
          const prefix = fileArgs.length > 1 ? `${fileArg}:` : "";
          textLines(await osFs.readText(target)).forEach((row, idx) => {
            if ((insensitive ? row.toLowerCase() : row).includes(needle)) matches.push(`${prefix}${idx + 1}: ${row}`);
          });
        }
        return await finalize({ output: matches.join("\n") });
      }
      case "apps": {
        const apps = Object.values(useShellStore.getState().apps);
        apps.sort((a, b) => a.id.localeCompare(b.id));
        return await finalize({
          output: apps.map((a) => `${a.id.padEnd(22)} [${a.engine.padEnd(8)}]  ${a.name}`).join("\n"),
        });
      }
      case "open": {
        const target = args[0];
        if (!target) return { output: "Cách dùng: open <appId|đường-dẫn>", error: true };
        const registered = useShellStore.getState().apps[target];
        if (registered) {
          await openApp(target);
          return await finalize({ output: `Đã mở ứng dụng: ${target}` });
        }
        const resolved = resolveUserPath(ctx.cwd, target);
        if (await osFs.exists(resolved)) {
          ctx.openFile?.(resolved);
          const stat = await osFs.stat(resolved);
          await openApp(stat?.kind === "dir" ? "files" : "editor", { filePath: resolved });
          return await finalize({ output: `Đã mở: ${displayPath(resolved)}` });
        }
        return { output: `Không tìm thấy ứng dụng hoặc đường dẫn: ${target}`, error: true };
      }
      case "sync": {
        const res = await osFs.syncAndMergeLocalWithSupabase();
        return await finalize({
          output: `Đã đồng bộ đám mây: tải về ${res.pulled} tệp, gộp ${res.merged} tệp cục bộ.`,
        });
      }
      case "atl":
        return await finalize(await runAtl(args, ctx));
      case "terminal": {
        const flag = args[0] ?? "--status";
        if (flag === "--cloud" || flag === "-c" || flag === "cloud") {
          ctx.openCloud();
          return { output: "Đang chuyển Terminal sang chế độ Cloud..." };
        }
        if (flag === "--local" || flag === "-l" || flag === "local") {
          return { output: "Terminal đang ở chế độ Local." };
        }
        if (flag === "--status" || flag === "status") {
          return { output: "Chế độ hiện tại: local (dùng `terminal --cloud` để chuyển sang Cloud)." };
        }
        return {
          output: "Cách dùng: terminal --cloud | --local | --status",
          error: true,
        };
      }
      case "cloud":
        ctx.openCloud(args.join(" ") || undefined);
        return { output: "Đang chuyển Terminal sang chế độ Cloud..." };
      default:
        return {
          output: `Không tìm thấy lệnh: ${cmd}. Gõ \`help\` để xem danh sách lệnh Local hoặc \`cloud\` để mở Cloud Terminal.`,
          error: true,
        };
    }
  } catch (cause) {
    return { output: cause instanceof Error ? cause.message : String(cause), error: true };
  }
}

/** The word being typed, with quotes and escapes resolved. */
function lastWord(input: string): { text: string; start: number; first: boolean } | null {
  // The word may still have an open quote.
  for (const closing of ["", '"', "'"]) {
    try {
      const tokens = lexCommand(input + closing);
      const last = tokens.at(-1);
      if (!last || last.operator || last.end < input.length) {
        return { text: "", start: input.length, first: tokens.length === 0 };
      }
      return { text: last.text, start: last.start, first: tokens.length === 1 };
    } catch {
      // Try the next quote.
    }
  }
  return null;
}

export async function autocompleteLocalInput(input: string, cwd: string): Promise<string | null> {
  const word = lastWord(input);
  if (!word) return null;
  if (word.first) {
    const prefix = word.text;
    const matches = LOCAL_COMMAND_NAMES.filter((name) => name.startsWith(prefix));
    return matches.length === 1 ? `${matches[0]} ` : null;
  }
  const last = word.text;
  const slashIdx = last.lastIndexOf("/");
  const dirPart = slashIdx >= 0 ? last.slice(0, slashIdx) || "/" : "";
  const namePrefix = slashIdx >= 0 ? last.slice(slashIdx + 1) : last;
  try {
    const searchDir = dirPart ? resolveUserPath(cwd, dirPart) : cwd;
    const entries = await osFs.list(searchDir);
    const matches = entries.filter((entry) => entry.name.startsWith(namePrefix));
    if (matches.length !== 1) return null;
    const match = matches[0];
    const completed = `${dirPart ? `${dirPart}${dirPart.endsWith("/") ? "" : "/"}` : ""}${match.name}${match.kind === "dir" ? "/" : ""}`;
    // Without escaping, `rm my file` would act on `my` and `file`.
    return input.slice(0, word.start) + completed.replace(/[\s"'\\&|;<>*?]/g, "\\$&");
  } catch {
    return null;
  }
}

export function normalizeLocalStartDir(path?: string): string {
  if (!path) return HOME;
  if (path === "~") return HOME;
  if (path.startsWith("~/")) return normalizeFsPath(`${HOME}/${path.slice(2)}`);
  if (path.startsWith("/home/webos")) {
    const rel = path.slice("/home/webos".length);
    return rel ? normalizeFsPath(`${HOME}${rel}`) : HOME;
  }
  const norm = normalizeFsPath(path);
  return isInside(norm, HOME) ? dirname(norm) === "/" ? HOME : norm : HOME;
}
