import type { OsFileSystem } from "@/lib/os-fs";
import { HOME, basename, dirname, displayPath, joinPath, normalizeFsPath } from "@/lib/path";
import { formatBytes } from "@/lib/format";

export type LineTone = "out" | "err" | "muted" | "accent" | "warn";

export interface TermLine {
  text: string;
  tone?: LineTone;
  color?: string;
  background?: string;
  partial?: boolean;
  progress?: boolean;
}

export interface CommandContext {
  fs: OsFileSystem;
  cwd: string;
  user: string;
  host: string;
  openEditor(path: string): void;
  launch(appId: string, filePath?: string): void | Promise<void>;
  listApps(): ReadonlyArray<{ id: string; label: string; kind: string }>;
  createApp?(slug: string, engine?: "quickjs" | "autolang", cli?: boolean): Promise<void>;
  switchUser?(userId: string): Promise<void>;
  syncCloud?(): Promise<{ pulled: number }>;
  history?: readonly string[];
  commands?: readonly AppCommand[];
}

export interface AppCommand {
  appId: string;
  name: string;
}

export interface CliRequest extends AppCommand {
  args: string[];
}

export interface CommandResult {
  cli?: CliRequest;
  lines: TermLine[];
  cwd?: string;
  clear?: boolean;
}

const COMMAND_HELP: ReadonlyArray<[string, string]> = [
  ["help", "Danh sách lệnh"],
  ["ls [-l] [-a] [path]", "Liệt kê thư mục"],
  ["cd [path]", "Đổi thư mục"],
  ["pwd", "In thư mục hiện tại"],
  ["cat <file...>", "In nội dung tệp"],
  ["echo <text> [> file]", "In hoặc ghi ra tệp"],
  ["mkdir [-p] <dir...>", "Tạo thư mục"],
  ["touch <file...>", "Tạo tệp rỗng"],
  ["rm [-r] <path...>", "Xoá tệp/thư mục"],
  ["mv <src> <dst>", "Di chuyển / đổi tên"],
  ["cp <src> <dst>", "Sao chép"],
  ["tree [path]", "Cây thư mục"],
  ["head / tail [-n N] <file>", "Đầu / cuối tệp"],
  ["wc [-l] <file>", "Đếm dòng / ký tự"],
  ["grep [-i] <pattern> <file...>", "Tìm trong tệp"],
  ["find [path] [-name <pattern>]", "Tìm tệp theo tên"],
  ["stat <path>", "Thông tin tệp"],
  ["open <file>", "Mở bằng Editor"],
  ["commands", "Lệnh ứng dụng và tên gọi đầy đủ"],
  ["apps", "Liệt kê ứng dụng"],
  ["launch <appId> [tệp]", "Mở ứng dụng (kèm tệp nếu có)"],
  ["create-app <slug> [quickjs|autolang] [cli]", "Tạo ứng dụng mới trong ~/Apps"],
  ["su <userId>", "Đổi tài khoản mẫu (usr_admin_01 | usr_editor_02 | usr_viewer_03)"],
  ["sync", "Đồng bộ bộ nhớ với Supabase users"],
  ["curl <url>", "Gọi HTTP thật (GET/POST, tuân thủ CORS)"],
  ["wget [-O file] <url>", "Tải URL thật về tệp"],
  ["date, whoami, uname, env, history, clear, neofetch", "Tiện ích hệ thống"],
];

/**
 * Split a command line into argv, honouring single and double quotes so file
 * names with spaces work the way a shell user expects.
 */
export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;
  let quoted = false;

  for (const char of input) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      quoted = true;
      continue;
    }
    if (char === " " || char === "\t") {
      if (current || quoted) {
        tokens.push(current);
        quoted = false;
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (current || quoted) tokens.push(current);
  return tokens;
}

/** Split argv into words, a redirection operator and a target. */
function splitRedirection(tokens: string[]): { argv: string[]; operator?: ">" | ">>"; target?: string } {
  const index = tokens.findIndex((token) => token === ">" || token === ">>");
  if (index < 0) return { argv: tokens };
  return {
    argv: tokens.slice(0, index),
    operator: tokens[index] as ">" | ">>",
    target: tokens[index + 1],
  };
}

function expandEnv(value: string, ctx: CommandContext): string {
  return value
    .replace(/\$HOME/g, HOME)
    .replace(/\$PWD/g, ctx.cwd)
    .replace(/\$USER/g, ctx.user);
}

function errorLine(text: string): TermLine {
  return { text, tone: "err" };
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value.padEnd(width, " ");
}

export async function runCommand(raw: string, ctx: CommandContext): Promise<CommandResult> {
  const trimmed = raw.trim();
  if (!trimmed) return { lines: [] };

  const tokens = tokenize(trimmed).map((token) => expandEnv(token, ctx));
  const command = tokens[0];
  if (!command) return { lines: [] };
  const args = tokens.slice(1);
  const resolve = (value: string) => normalizeFsPath(value, ctx.cwd);

  try {
    switch (command) {
      case "commands": {
        const entries = ctx.commands ?? [];
        if (!entries.length) return { lines: [{ text: "Chưa có ứng dụng đăng ký lệnh." }] };
        return { lines: entries.map(({ name, appId }) => ({
          text: pad(name, 20) + appId + ":" + name,
        })) };
      }

      case "help": {
        const lines: TermLine[] = [{ text: "Các lệnh hỗ trợ", tone: "accent" }];
        for (const [usage, description] of COMMAND_HELP) {
          lines.push({ text: `${pad(usage, 34)}${description}` });
        }
        lines.push({ text: "Dùng phím ↑/↓ để lịch sử, Tab để gợi ý.", tone: "muted" });
        return { lines };
      }

      case "clear":
        return { lines: [], clear: true };

      case "pwd":
        return { lines: [{ text: ctx.cwd }] };

      case "cd": {
        const target = resolve(args[0] ?? HOME);
        const stat = await ctx.fs.stat(target);
        if (!stat) return { lines: [errorLine(`cd: không tồn tại: ${args[0] ?? "~"}`)] };
        if (stat.kind !== "dir") return { lines: [errorLine(`cd: không phải thư mục: ${args[0]}`)] };
        return { lines: [], cwd: target };
      }

      case "ls": {
        const flags = args.filter((arg) => arg.startsWith("-")).join("");
        const paths = args.filter((arg) => !arg.startsWith("-"));
        const target = resolve(paths[0] ?? ".");
        const stat = await ctx.fs.stat(target);
        if (!stat) return { lines: [errorLine(`ls: không tìm thấy: ${paths[0] ?? target}`)] };
        if (stat.kind === "file") {
          return { lines: [{ text: `${formatBytes(stat.size).padStart(9)}  ${basename(target)}` }] };
        }
        const entries = (await ctx.fs.list(target)).filter((entry) => flags.includes("a") || !entry.name.startsWith("."));
        if (entries.length === 0) return { lines: [{ text: "(thư mục trống)", tone: "muted" }] };
        if (flags.includes("l")) {
          const lines: TermLine[] = [{ text: `total ${entries.length}`, tone: "muted" }];
          for (const entry of entries) {
            const when = entry.modifiedAt
              ? new Date(entry.modifiedAt).toLocaleString("vi-VN", {
                  day: "2-digit",
                  month: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "—";
            const size = entry.kind === "dir" ? "     <DIR>" : formatBytes(entry.size).padStart(10);
            lines.push({ text: `${entry.kind === "dir" ? "d" : "-"}rw-r--r-- ${size}  ${when}  ${entry.name}${entry.kind === "dir" ? "/" : ""}` });
          }
          return { lines };
        }
        const names = entries.map((entry) => `${entry.name}${entry.kind === "dir" ? "/" : ""}`);
        return {
          lines: names.length > 0 ? [{ text: names.join("   ") }, { text: `${entries.length} mục`, tone: "muted" }] : [],
        };
      }

      case "cat": {
        if (args.length === 0) return { lines: [errorLine("cat: thiếu tên tệp")] };
        const lines: TermLine[] = [];
        for (const arg of args) {
          const path = resolve(arg);
          const stat = await ctx.fs.stat(path);
          if (!stat) {
            lines.push(errorLine(`cat: không tìm thấy: ${arg}`));
            continue;
          }
          if (stat.kind === "dir") {
            lines.push(errorLine(`cat: ${arg} là thư mục`));
            continue;
          }
          const text = await ctx.fs.readText(path);
          lines.push({ text: text.length > 20_000 ? `${text.slice(0, 20_000)}\n… (đã cắt bớt)` : text });
        }
        return { lines };
      }

      case "echo": {
        const { argv, operator, target } = splitRedirection(tokens.slice(1));
        const text = argv.join(" ");
        if (!operator) return { lines: [{ text }] };
        if (!target) return { lines: [errorLine("echo: thiếu tệp đích sau >")] };
        const path = resolve(target);
        let payload = text;
        if (operator === ">>") {
          const stat = await ctx.fs.stat(path);
          if (stat?.kind === "file") payload = `${await ctx.fs.readText(path)}${await ctx.fs.readText(path) ? "\n" : ""}${text}`;
        }
        await ctx.fs.writeText(path, payload);
        return { lines: [] };
      }

      case "mkdir": {
        const flags = args.filter((arg) => arg.startsWith("-")).join("");
        const paths = args.filter((arg) => !arg.startsWith("-"));
        if (paths.length === 0) return { lines: [errorLine("mkdir: thiếu tên thư mục")] };
        const lines: TermLine[] = [];
        for (const arg of paths) {
          const path = resolve(arg);
          try {
            if (flags.includes("p")) {
              if (!(await ctx.fs.exists(path))) await ctx.fs.mkdir(path);
            } else {
              await ctx.fs.mkdir(path);
            }
          } catch (cause) {
            lines.push(errorLine(`mkdir: ${cause instanceof Error ? cause.message : String(cause)}`));
          }
        }
        return { lines };
      }

      case "touch": {
        if (args.length === 0) return { lines: [errorLine("touch: thiếu tên tệp")] };
        const lines: TermLine[] = [];
        for (const arg of args) {
          const path = resolve(arg);
          try {
            if (!(await ctx.fs.exists(path))) await ctx.fs.writeText(path, "");
          } catch (cause) {
            lines.push(errorLine(`touch: ${cause instanceof Error ? cause.message : String(cause)}`));
          }
        }
        return { lines };
      }

      case "rm": {
        const flags = args.filter((arg) => arg.startsWith("-")).join("");
        const paths = args.filter((arg) => !arg.startsWith("-"));
        if (paths.length === 0) return { lines: [errorLine("rm: thiếu đường dẫn")] };
        const lines: TermLine[] = [];
        for (const arg of paths) {
          try {
            await ctx.fs.remove(resolve(arg), { recursive: flags.includes("r") });
          } catch (cause) {
            lines.push(errorLine(`rm: ${cause instanceof Error ? cause.message : String(cause)}`));
          }
        }
        return { lines };
      }

      case "mv":
      case "cp": {
        if (args.length < 2) return { lines: [errorLine(`${command}: cần nguồn và đích`)] };
        const source = resolve(args[0]);
        let target = resolve(args[1]);
        const targetStat = await ctx.fs.stat(target);
        if (targetStat?.kind === "dir") target = joinPath(target, basename(source));
        try {
          if (command === "mv") await ctx.fs.move(source, target);
          else await ctx.fs.copy(source, target);
          return { lines: [] };
        } catch (cause) {
          return { lines: [errorLine(`${command}: ${cause instanceof Error ? cause.message : String(cause)}`)] };
        }
      }

      case "tree": {
        const target = resolve(args.find((arg) => !arg.startsWith("-")) ?? ".");
        const stat = await ctx.fs.stat(target);
        if (!stat) return { lines: [errorLine(`tree: không tìm thấy: ${target}`)] };
        if (stat.kind === "file") return { lines: [{ text: basename(target) }] };
        const lines: TermLine[] = [{ text: displayPath(target), tone: "accent" }];
        let budget = 300;
        const walk = async (dir: string, prefix: string): Promise<void> => {
          const entries = (await ctx.fs.list(dir)).filter((entry) => !entry.name.startsWith("."));
          for (let index = 0; index < entries.length; index += 1) {
            if (budget <= 0) return;
            const entry = entries[index];
            const last = index === entries.length - 1;
            lines.push({ text: `${prefix}${last ? "└── " : "├── "}${entry.name}${entry.kind === "dir" ? "/" : ""}` });
            budget -= 1;
            if (entry.kind === "dir") await walk(entry.path, `${prefix}${last ? "    " : "│   "}`);
          }
        };
        await walk(target, "");
        if (budget <= 0) lines.push({ text: "… cây quá lớn, đã cắt bớt", tone: "muted" });
        return { lines };
      }

      case "head":
      case "tail": {
        const flagIndex = args.findIndex((arg) => arg === "-n");
        const count = flagIndex >= 0 ? Number(args[flagIndex + 1]) || 10 : 10;
        const file = args.find((arg, index) => !arg.startsWith("-") && index !== flagIndex + 1);
        if (!file) return { lines: [errorLine(`${command}: thiếu tệp`)] };
        const path = resolve(file);
        if (!(await ctx.fs.exists(path))) return { lines: [errorLine(`${command}: không tìm thấy: ${file}`)] };
        const rows = (await ctx.fs.readText(path)).split("\n");
        const slice = command === "head" ? rows.slice(0, count) : rows.slice(-count);
        return { lines: [{ text: slice.join("\n") }] };
      }

      case "wc": {
        const file = args.find((arg) => !arg.startsWith("-"));
        if (!file) return { lines: [errorLine("wc: thiếu tệp")] };
        const path = resolve(file);
        if (!(await ctx.fs.exists(path))) return { lines: [errorLine(`wc: không tìm thấy: ${file}`)] };
        const text = await ctx.fs.readText(path);
        const lines = text ? text.split("\n").length : 0;
        return {
          lines: [
            {
              text: args.includes("-l")
                ? String(lines)
                : `${lines} dòng  ${text.length} ký tự  ${formatBytes(new TextEncoder().encode(text).byteLength)}  ${file}`,
            },
          ],
        };
      }

      case "grep": {
        const ignoreCase = args.includes("-i");
        const rest = args.filter((arg) => !arg.startsWith("-"));
        if (rest.length < 2) return { lines: [errorLine("grep: cần mẫu và tệp")] };
        const [pattern, ...files] = rest;
        let regex: RegExp;
        try {
          regex = new RegExp(pattern, ignoreCase ? "i" : "");
        } catch {
          return { lines: [errorLine(`grep: mẫu không hợp lệ: ${pattern}`)] };
        }
        const lines: TermLine[] = [];
        for (const file of files) {
          const path = resolve(file);
          if (!(await ctx.fs.exists(path))) {
            lines.push(errorLine(`grep: không tìm thấy: ${file}`));
            continue;
          }
          const rows = (await ctx.fs.readText(path)).split("\n");
          rows.forEach((row, index) => {
            if (regex.test(row)) lines.push({ text: `${file}:${index + 1}: ${row}` });
          });
        }
        return { lines: lines.length > 0 ? lines : [{ text: "(không khớp)", tone: "muted" }] };
      }

      case "find": {
        const nameIndex = args.findIndex((arg) => arg === "-name");
        const pattern = nameIndex >= 0 ? args[nameIndex + 1] ?? "*" : "*";
        const rootArg = args.find((arg, index) => !arg.startsWith("-") && index !== nameIndex + 1);
        const root = resolve(rootArg ?? ".");
        const regex = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");
        const lines: TermLine[] = [];
        const walk = async (dir: string): Promise<void> => {
          for (const entry of await ctx.fs.list(dir)) {
            if (lines.length > 200) return;
            if (regex.test(entry.name)) lines.push({ text: entry.path });
            if (entry.kind === "dir") await walk(entry.path);
          }
        };
        await walk(root);
        return { lines: lines.length > 0 ? lines : [{ text: "(không tìm thấy)", tone: "muted" }] };
      }

      case "stat": {
        if (!args[0]) return { lines: [errorLine("stat: thiếu đường dẫn")] };
        const path = resolve(args[0]);
        const stat = await ctx.fs.stat(path);
        if (!stat) return { lines: [errorLine(`stat: không tìm thấy: ${args[0]}`)] };
        return {
          lines: [
            { text: `Tệp: ${path}` },
            { text: `Loại: ${stat.kind === "dir" ? "thư mục" : "tệp văn bản"}` },
            { text: `Kích thước: ${formatBytes(stat.size)}` },
            { text: `Sửa đổi: ${stat.modifiedAt ? new Date(stat.modifiedAt).toLocaleString("vi-VN") : "—"}` },
          ],
        };
      }

      case "open":
      case "edit":
      case "code": {
        if (!args[0]) return { lines: [errorLine(`${command}: thiếu tệp`)] };
        const path = resolve(args[0]);
        if (!(await ctx.fs.exists(path))) await ctx.fs.writeText(path, "");
        ctx.openEditor(path);
        return { lines: [{ text: `Đã mở ${displayPath(path)} trong Editor`, tone: "muted" }] };
      }

      case "apps": {
        return {
          lines: ctx.listApps().map((app) => ({
            text: `${pad(app.id, 18)}${pad(app.label, 22)}${app.kind}`,
          })),
        };
      }

      case "launch": {
        if (!args[0]) return { lines: [errorLine("launch: thiếu appId")] };
        const app = ctx.listApps().find((item) => item.id === args[0]);
        if (!app) return { lines: [errorLine(`launch: không có app '${args[0]}' (thử 'apps')`)] };
        const targetFile = args[1] ? resolve(args[1]) : undefined;
        await ctx.launch(app.id, targetFile);
        return {
          lines: [
            {
              text: targetFile
                ? `Đang mở ${displayPath(targetFile)} bằng ${app.label}...`
                : `Đang mở ${app.label}...`,
              tone: "muted",
            },
          ],
        };
      }

      case "create-app": {
        if (!ctx.createApp) return { lines: [errorLine("create-app: chưa hỗ trợ trong chế độ này")] };
        const slug = args[0];
        if (!slug) return { lines: [errorLine("create-app: thiếu tên slug (ví dụ: create-app my-tool quickjs)")] };
        const engine = args[1] === "autolang" ? "autolang" : "quickjs";
        const cli = args[2] === "cli" || args[1] === "cli";
        if (cli && !/^[a-z][a-z0-9-]{1,31}$/.test(slug)) return { lines: [errorLine("Tên lệnh cần 2–32 ký tự, bắt đầu bằng chữ thường.")] };
        await ctx.createApp(slug, engine, cli);
        return {
          lines: [
            { text: `Đã tạo ứng dụng '${slug}' (${engine}) tại ~/Apps/${slug}`, tone: "accent" },
            { text: cli ? `Gõ '${slug}:${slug}' để thử lệnh.` : `Gõ 'launch ${slug}' để mở ngay.`, tone: "muted" },
          ],
        };
      }

      case "su": {
        if (!ctx.switchUser) return { lines: [errorLine("su: chưa hỗ trợ trong chế độ này")] };
        const targetUser = args[0];
        if (!targetUser) return { lines: [errorLine("su: thiếu mã tài khoản (ví dụ: su usr_viewer_03)")] };
        await ctx.switchUser(targetUser);
        return { lines: [{ text: `Đã chuyển tài khoản sang ${targetUser}`, tone: "accent" }] };
      }

      case "sync": {
        if (!ctx.syncCloud) return { lines: [errorLine("sync: chưa hỗ trợ trong chế độ này")] };
        const result = await ctx.syncCloud();
        return { lines: [{ text: `Đã đồng bộ với bucket users (tải về ${result.pulled} tệp).`, tone: "accent" }] };
      }

      case "date":
        return { lines: [{ text: new Date().toLocaleString("vi-VN", { dateStyle: "full", timeStyle: "medium" }) }] };
      case "whoami":
        return { lines: [{ text: ctx.user }] };
      case "hostname":
        return { lines: [{ text: ctx.host }] };
      case "uname":
        return {
          lines: [
            {
              text: args.includes("-a")
                ? "WebOS 1.0 web wasm autolang quickjs x86_64-browser"
                : "WebOS",
            },
          ],
        };
      case "env":
        return {
          lines: [
            { text: `USER=${ctx.user}` },
            { text: `HOSTNAME=${ctx.host}` },
            { text: `HOME=${HOME}` },
            { text: `PWD=${ctx.cwd}` },
            { text: "SHELL=/bin/atlsh" },
            { text: "LANG=vi_VN.UTF-8" },
          ],
        };
      case "neofetch":
        return {
          lines: [
            { text: "      ▄▄▄▄▄▄▄▄      " + `${ctx.user}@${ctx.host}`, tone: "accent" },
            { text: "    ▄████████▄    " + "------------------" },
            { text: "   ████████████   " + "OS: WebOS 1.0 (browser)" },
            { text: "  ██████████████  " + "Kernel: Wasm sandbox" },
            { text: "  ██████████████  " + "Shell: atlsh" },
            { text: "   ████████████   " + "Engines: Autolang, QuickJS" },
            { text: "    ▀████████▀    " + "UI: declarative JSON" },
            { text: "      ▀▀▀▀▀▀▀▀      " + `CWD: ${displayPath(ctx.cwd)}` },
          ],
        };

      case "history": {
        const entries = ctx.history ?? [];
        if (entries.length === 0) {
          return { lines: [{ text: "Chưa có lệnh nào trong lịch sử.", tone: "muted" }] };
        }
        return {
          lines: entries.map((entry, index) => ({
            text: `${String(index + 1).padStart(4)}  ${entry}`,
          })),
        };
      }

      case "curl": {
        const urlArg = args.find((arg) => /^https?:\/\//i.test(arg));
        if (!urlArg) return { lines: [errorLine("curl: cần URL http(s)")] };
        const methodIndex = args.findIndex((arg) => arg === "-X" || arg === "--request");
        const method = (methodIndex >= 0 ? args[methodIndex + 1] : args.includes("-d") || args.includes("--data") ? "POST" : "GET") ?? "GET";
        const headerArgs: string[] = [];
        args.forEach((arg, index) => {
          if ((arg === "-H" || arg === "--header") && args[index + 1]) headerArgs.push(args[index + 1]);
        });
        const dataIndex = args.findIndex((arg) => arg === "-d" || arg === "--data" || arg === "--json");
        const body = dataIndex >= 0 ? args[dataIndex + 1] : undefined;
        const headers: Record<string, string> = {};
        for (const header of headerArgs) {
          const [key, ...rest] = header.split(":");
          if (key && rest.length) headers[key.trim()] = rest.join(":").trim();
        }
        if (body && !headers["Content-Type"] && !headers["content-type"]) {
          headers["Content-Type"] = "application/json";
        }
        const started = performance.now();
        try {
          const response = await fetch(urlArg, {
            method: method.toUpperCase(),
            headers,
            body: method.toUpperCase() === "GET" || method.toUpperCase() === "HEAD" ? undefined : body,
          });
          const elapsed = Math.round(performance.now() - started);
          const text = await response.text();
          const lines: TermLine[] = [
            { text: `HTTP ${response.status} ${response.statusText} · ${elapsed} ms · ${formatBytes(new TextEncoder().encode(text).byteLength)}`, tone: response.ok ? "accent" : "warn" },
          ];
          response.headers.forEach((value, key) => {
            if (["content-type", "content-length", "cache-control", "server"].includes(key)) {
              lines.push({ text: `${key}: ${value}`, tone: "muted" });
            }
          });
          lines.push({ text: "" });
          lines.push({ text: text.length > 20_000 ? `${text.slice(0, 20_000)}\n… (đã cắt bớt)` : text });
          return { lines };
        } catch (cause) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          return {
            lines: [
              errorLine(`curl: ${detail}`),
              {
                text: "Gợi ý: trình duyệt chặn request khác origin nếu server không gửi CORS. Thử https://api.github.com hoặc một API có CORS.",
                tone: "muted",
              },
            ],
          };
        }
      }

      case "wget": {
        const urlArg = args.find((arg) => /^https?:\/\//i.test(arg));
        if (!urlArg) return { lines: [errorLine("wget: cần URL http(s)")] };
        const outputIndex = args.findIndex((arg) => arg === "-O" || arg === "--output-document");
        const explicitOutput = outputIndex >= 0 ? args[outputIndex + 1] : undefined;
        let filename = "index.html";
        try {
          const parsed = new URL(urlArg);
          filename = basename(parsed.pathname) || "index.html";
        } catch {
          return { lines: [errorLine(`wget: URL không hợp lệ: ${urlArg}`)] };
        }
        const target = resolve(explicitOutput ?? filename);
        const started = performance.now();
        try {
          const response = await fetch(urlArg);
          const elapsed = Math.round(performance.now() - started);
          if (!response.ok) {
            return {
              lines: [errorLine(`wget: HTTP ${response.status} ${response.statusText}`)],
            };
          }
          const text = await response.text();
          await ctx.fs.writeText(target, text);
          return {
            lines: [
              { text: `HTTP ${response.status} · ${elapsed} ms · ${formatBytes(new TextEncoder().encode(text).byteLength)}`, tone: "accent" },
              { text: `Đã lưu vào ${displayPath(target)}`, tone: "muted" },
            ],
          };
        } catch (cause) {
          const detail = cause instanceof Error ? cause.message : String(cause);
          return {
            lines: [
              errorLine(`wget: ${detail}`),
              {
                text: "Gợi ý: trình duyệt chặn request khác origin nếu server không gửi CORS. Thử https://api.github.com.",
                tone: "muted",
              },
            ],
          };
        }
      }

      default: {
        const matches = (ctx.commands ?? []).filter(({ name, appId }) => command === name || command === appId + ":" + name);
        if (matches.length === 1) return { lines: [], cli: { ...matches[0], args } };
        if (matches.length > 1) {
          return { lines: [errorLine("Trùng tên lệnh. Hãy chọn " + matches.map((m) => m.appId + ":" + m.name).join(", "))] };
        }
        const needle = command.toLowerCase();
        const suggestion = COMMAND_HELP.map(([usage]) => usage.split(" ")[0]).find(
          (name) => name.startsWith(needle.slice(0, 2)) || needle.startsWith(name.slice(0, 2)),
        );
        return {
          lines: [
            errorLine(`${command}: không tìm thấy lệnh`),
            { text: suggestion ? `Có phải bạn muốn: ${suggestion}? Gõ 'help' để xem.` : "Gõ 'help' để xem danh sách lệnh.", tone: "muted" },
          ],
        };
      }
    }
  } catch (cause) {
    return { lines: [errorLine(cause instanceof Error ? cause.message : String(cause))] };
  }
}

/** First-token completion plus path completion inside the current directory. */
export async function completeCommand(input: string, ctx: CommandContext): Promise<string | null> {
  const parts = input.split(" ");
  if (parts.length === 1) {
    const names = COMMAND_HELP.map(([usage]) => usage.split(" ")[0]);
    for (const { appId, name } of ctx.commands ?? []) names.push(name, appId + ":" + name);
    const match = names.find((name) => name.startsWith(parts[0]) && name !== parts[0]);
    return match ?? null;
  }
  const fragment = parts[parts.length - 1];
  const slash = fragment.lastIndexOf("/");
  const dirPart = slash >= 0 ? fragment.slice(0, slash) || "/" : "";
  const prefix = slash >= 0 ? fragment.slice(slash + 1) : fragment;
  try {
    const dir = normalizeFsPath(dirPart || ".", ctx.cwd);
    const entries = await ctx.fs.list(dir);
    const match = entries.find((entry) => entry.name.startsWith(prefix) && entry.name !== prefix);
    if (!match) return null;
    const suffix = match.kind === "dir" ? "/" : "";
    const base = slash >= 0 ? `${dirPart}/` : "";
    parts[parts.length - 1] = `${base}${match.name}${suffix}`;
    return parts.join(" ");
  } catch {
    return null;
  }
}

export { COMMAND_HELP };
