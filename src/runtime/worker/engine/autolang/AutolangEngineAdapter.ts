import type { ACompiler, AException } from "autolang-compiler";
import type { RunResult, RuntimeContext, RuntimeEngine } from "../../../contracts/engine";
import type { ToolEvent } from "../../../contracts/ui";
import { NETWORK_WAIT_MAX_MS } from "../../../contracts/messages";
import { createOsSdkMethods } from "../../../api/os-sdk";
import { WidgetHandlePool } from "../../../api/widget-handles";
import { registerAutolangModules, validateModuleImports } from "./framework/resolver";
import { discoverScheduleProject } from "../../../autolang/scheduler/manifest/discovery";
import { generateClientSdk } from "../../../autolang/scheduler/codegen";
import { createSchedulerNativeBindings } from "../../../autolang/scheduler/transport/native-bindings";
import {
  formatStructuredDiagnosticMessage,
  isLimitTerminationReason,
  readExecutionReport,
  readStructuredDiagnostics,
  resolveAutolangWasmConfig,
  takeCompilerOutput,
} from "./compiler-compat";

/**
 * One ACompiler instance per tool worker. WASM is bundled inside
 * autolang-compiler, so the import stays dynamic and off the shell's critical
 * path. Built-in file/http libraries are never loaded: the only capabilities
 * are the os_sdk native functions registered below.
 */
export class AutolangEngineAdapter implements RuntimeEngine {
  private compiler: ACompiler | null = null;
  private readonly diagnostics: string[] = [];
  private readonly ctx: RuntimeContext;
  private readonly widgetPool = new WidgetHandlePool();
  /** The entry has `__os_handle()`, so events go to the kept program instead of a new run. */
  private keepAlive = false;

  constructor(ctx: RuntimeContext) {
    this.ctx = ctx;
  }

  async init(): Promise<RunResult> {
    const started = performance.now();
    try {
      const { ACompiler: ACompilerClass } = await import("autolang-compiler");
      const compiler = await ACompilerClass.create({
        ...resolveAutolangWasmConfig(),
        limits: {
          maxOpcodeCount: this.ctx.manifest.limits.maxOpcodeCount,
          maxMemoryBytes: this.ctx.manifest.limits.maxMemoryBytes,
          enableGC: true,
        },
        libraries: {
          file: { enabled: false },
          http: { enabled: false },
        },
      });

      compiler.setLimitOpcodeCount(this.ctx.manifest.limits.maxOpcodeCount);
      compiler.setMaxManagedMemory(this.ctx.manifest.limits.maxMemoryBytes);
      compiler.setExecutionTimeoutMs(this.ctx.manifest.limits.timeoutMs);
      compiler.setOnError((message: string) => this.diagnostics.push(message));
      compiler.setOnWarning(null);
      const rawModules = this.ctx.modules ?? {};
      const clientModules: Record<string, string> = {};
      for (const [relPath, src] of Object.entries(rawModules)) {
        const norm = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
        if (norm.startsWith("schedule/")) continue;
        if (!norm.toLowerCase().endsWith(".atl")) continue;
        clientModules[norm] = src;
      }

      const importErr = validateModuleImports([
        this.ctx.source,
        ...Object.values(clientModules),
      ]);
      if (importErr) {
        compiler.dispose();
        return {
          ok: false,
          error: { kind: "compile", message: importErr },
          durationMs: performance.now() - started,
          memoryBytes: 0,
        };
      }

      registerAutolangModules(compiler, createOsSdkMethods(this.ctx.host, this.widgetPool));

      const projectFiles: Record<string, string> = {
        ...rawModules,
        [this.ctx.manifest.entry]: this.ctx.source,
      };
      const scheduleDiscovery = discoverScheduleProject(projectFiles);
      const hasSchedules = scheduleDiscovery.schedules.length > 0;
      if (hasSchedules || this.ctx.manifest.permissions.cloud || this.ctx.manifest.permissions.ai) {
        // The VM clock also runs while a request blocks. The shell watchdog tells the two apart.
        compiler.setExecutionTimeoutMs(this.ctx.manifest.limits.timeoutMs + NETWORK_WAIT_MAX_MS);
      }

      if (hasSchedules) {
        const clientSchedulerSdk = generateClientSdk(scheduleDiscovery.schedules);
        compiler.registerBuiltInLibrary("__scheduler_client_sdk", clientSchedulerSdk.source, {
          autoImport: true,
        }, createSchedulerNativeBindings(this.ctx.host.scheduler));
      }

      for (const { name, source } of sortAutolangModules(clientModules, this.ctx.manifest.entry)) {
        compiler.registerBuiltInLibrary(name, source, { autoImport: false });
      }

      const entrySource = prepareAutolangEntrySource(
        this.ctx.source,
        !!this.ctx.host.terminal,
        !!this.ctx.manifest.keepAlive,
      );
      this.keepAlive = entrySource.includes(`fun ${HANDLE_EVENT}()`);
      compiler.setKeepAliveAfterRun(this.keepAlive);
      const compiled = await compiler.compile(this.ctx.manifest.entry, entrySource);
      if (!compiled || compiler.hasCompilerError()) {
        const v40Errors = readStructuredDiagnostics(compiler)?.filter((d) => d.severity === "error") ?? [];
        const structuredErrors =
          v40Errors.length > 0
            ? v40Errors.map((d) => ({
                code: d.code,
                file: d.file ?? "",
                line: d.range?.start.line ?? 0,
                col: d.range?.start.column ?? 0,
                message: formatStructuredDiagnosticMessage(d, explainAutolangMessage),
              }))
            : (typeof compiler.getErrors === "function" ? compiler.getErrors() : []).map((d) => ({
                ...d,
                message: explainAutolangMessage(d.message),
              }));
        const firstErr = structuredErrors[0];
        const detail =
          structuredErrors.length > 0
            ? structuredErrors
                .map((d) => `${d.file || this.ctx.manifest.entry}:${d.line}:${d.col}: ${d.code ? `[${d.code}] ` : ""}${d.message}`)
                .join("\n")
                .slice(0, 4000)
            : this.diagnostics.join("\n").slice(0, 4000);
        compiler.dispose();
        return {
          ok: false,
          error: {
            kind: "compile",
            message: detail || "Compilation failed",
            ...(firstErr?.code ? { code: firstErr.code } : {}),
            ...(firstErr?.file ? { file: firstErr.file } : {}),
            ...(firstErr?.line ? { line: firstErr.line } : {}),
            ...(firstErr?.col ? { col: firstErr.col } : {}),
          },
          durationMs: performance.now() - started,
          memoryBytes: 0,
        };
      }

      this.compiler = compiler;
      // Compilation is done; the shell triggers the first run explicitly so it
      // can arm the watchdog around it (a hung run must be terminated from the
      // main thread, not from inside the blocked worker).
      return {
        ok: true,
        durationMs: performance.now() - started,
        memoryBytes: compiler.getCurrentManagedMemory(),
      };
    } catch (error) {
      return {
        ok: false,
        error: { kind: "internal", message: String(error) },
        durationMs: performance.now() - started,
        memoryBytes: 0,
      };
    }
  }

  async run(): Promise<RunResult> {
    return this.execute((compiler) => compiler.run());
  }

  private async execute(start: (compiler: ACompiler) => Promise<boolean>): Promise<RunResult> {
    const compiler = this.compiler;
    if (!compiler) {
      return {
        ok: false,
        error: { kind: "internal", message: "engine is not initialised" },
        durationMs: 0,
        memoryBytes: 0,
      };
    }

    const started = performance.now();
    // Kept callbacks may still read the widgets of the last drawing; __os_bind_start() resets them.
    if (!this.keepAlive) this.widgetPool.reset();
    let failed = true;
    try {
      compiler.clearOutput();
      let thrown: AException | null = null;
      const ok = await start(compiler).catch((error: unknown) => {
        thrown = programException(error);
        if (!thrown) throw error;
        return false;
      });
      const output = takeCompilerOutput(compiler);
      if (output.length > 0) {
        this.ctx.host.log(output.slice(0, 4000));
      }
      const report = readExecutionReport(compiler);

      let error: RunResult["error"];
      if (!ok || compiler.hasException()) {
        const exc = thrown ?? compiler.getException();
        // The runner appended to the entry file is not code the author can open.
        const entryLines = this.ctx.source.split("\n").length;
        const stackTrace = (Array.isArray(exc?.stackTrace) ? exc.stackTrace : []).filter(
          (frame) => !(frame.file === this.ctx.manifest.entry && (frame.line ?? 0) > entryLines),
        );
        const message = exc?.message ?? report?.errorMessage ?? "Runtime execution failed";
        const code = exc?.code ?? report?.errorCode;
        const kind: NonNullable<RunResult["error"]>["kind"] = isLimitTerminationReason(
          report?.terminationReason,
        )
          ? "limit"
          : "runtime";
        error = {
          kind,
          message,
          ...(code ? { code } : {}),
          ...(exc?.file ? { file: exc.file } : {}),
          ...(exc?.line ? { line: exc.line } : {}),
          ...(exc?.col ? { col: exc.col } : {}),
          ...(exc
            ? {
                exception: {
                  message,
                  ...(code ? { code } : {}),
                  ...(exc.type ? { type: exc.type } : {}),
                  ...(exc.file ? { file: exc.file } : {}),
                  ...(exc.line !== undefined ? { line: exc.line } : {}),
                  ...(exc.col !== undefined ? { col: exc.col } : {}),
                  ...(stackTrace.length > 0
                    ? {
                        stackTrace: stackTrace.map((frame) => ({
                          functionName: frame.functionName,
                          ...(frame.file ? { file: frame.file } : {}),
                          ...(frame.line !== undefined ? { line: frame.line } : {}),
                          ...(frame.col !== undefined ? { col: frame.col } : {}),
                          ...(frame.native !== undefined ? { native: frame.native } : {}),
                        })),
                      }
                    : {}),
                },
              }
            : {}),
        };
      }

      failed = !ok || !!error;
      return {
        ok: !failed,
        error,
        durationMs: performance.now() - started,
        memoryBytes: compiler.getCurrentManagedMemory(),
        ...(report ? { report } : {}),
      };
    } catch (error) {
      return {
        ok: false,
        error: { kind: "runtime", message: String(error) },
        durationMs: performance.now() - started,
        memoryBytes: compiler.getCurrentManagedMemory(),
      };
    } finally {
      if (!this.keepAlive) this.widgetPool.reset();
      // A callback that stopped halfway may leave fields half changed. The next event starts a new
      // run from the last saved `rememberSaveable` values, as in an app without keepAlive.
      else if (compiler.isProgramAlive() && (failed || this.isMemoryHigh(compiler))) compiler.releaseProgram();
    }
  }

  /**
   * The memory limit covers everything since the program started, and compiler 0.0.39 never frees
   * the old value when an object field is assigned again. Start over before that ends in an error.
   */
  private isMemoryHigh(compiler: ACompiler): boolean {
    const high = this.ctx.manifest.limits.maxMemoryBytes / 2;
    if (compiler.getCurrentManagedMemory() <= high) return false;
    compiler.collectGarbage();
    return compiler.getCurrentManagedMemory() > high;
  }

  async dispatchEvent(event: ToolEvent): Promise<RunResult> {
    this.ctx.setEvent(event);
    try {
      if (this.keepAlive && this.compiler?.isProgramAlive()) {
        return await this.execute(async (compiler) => {
          await compiler.callFunction(HANDLE_EVENT);
          return true;
        });
      }
      return await this.run();
    } finally {
      this.ctx.setEvent(null);
    }
  }

  destroy(): void {
    this.widgetPool.reset();
    this.compiler?.dispose();
    this.compiler = null;
  }
}

const HANDLE_EVENT = "__os_handle";

/** The exception a script threw during `callFunction`; null for any other error. */
function programException(error: unknown): AException | null {
  return error instanceof Error && error.name === "AutolangProgramError" && "info" in error
    ? (error.info as AException)
    : null;
}

const APP_SUBCLASS_RE = /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\s+extends\s+Application\b/g;

function detectAutolangAppClass(source: string): string | null {
  APP_SUBCLASS_RE.lastIndex = 0;
  const matches: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = APP_SUBCLASS_RE.exec(source)) !== null) {
    matches.push(match[1]);
  }
  if (matches.length === 0) return null;
  return matches.includes("App") ? "App" : matches[matches.length - 1];
}

/**
 * `rememberSaveable` is expanded before compiling, so any call left over was written in a
 * place or form that cannot be saved. The compiler only knows it as a missing function.
 */
export function explainAutolangMessage(message: string): string {
  if (!/Cannot find function name 'rememberSaveable'/.test(message)) return message;
  return "rememberSaveable phải nằm trên một dòng, là trường var của lớp ứng dụng trong tệp chính, "
    + 'ví dụ: var count: Int = rememberSaveable("count", 0). Mỗi khóa chỉ dùng một lần, dài 1–59 ký tự gồm '
    + "chữ không dấu, số hoặc . _ : -. Kiểu hỗ trợ: Int, String, Boolean, Double, String[], Int[], lớp dữ liệu và Array<Lớp>.";
}

// Expand opt-in fields only at the top level of the bootstrapped Application.
// Mask strings and comments before tracking braces so examples remain inert.
// `persist: false` leaves only the default values, for the class of a hybrid app that does not run.
function saveableFields(source: string, className: string, base = "Application", persist = true) {
  const masked = source.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (part) => part.replace(/[^\n]/g, " "));
  const start = masked.search(new RegExp("\\bclass\\s+" + className + "\\s+extends\\s+" + base + "\\b"));
  if (start < 0) return { body: source, helpers: "", restores: "", saves: "" };
  const open = masked.indexOf("{", start);
  const saves: string[] = [];
  const helpers: string[] = [];
  const restores: string[] = [];
  const keys = new Set<string>();
  let needsStdJson = false;
  let depth = 1;
  let cursor = open + 1;
  const field = /^([ \t]*)var\s+(\w+)(?:\s*:\s*(Int|String|Boolean|Bool|Double|String\[\]|Int\[\]|Array<[A-Za-z_][A-Za-z0-9_]*>|[A-Z][A-Za-z0-9_]*))?\s*=\s*rememberSaveable\s*\(\s*"([\w.:-]{1,59})"\s*,\s*(.+?)\s*\)\s*;?\s*(?:\/\/.*)?$/;
  const lines = source.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const pos = offset;
    offset += lines[i].length + 1;
    if (pos <= open || !depth) continue;
    while (cursor < pos && depth) {
      const ch = masked[cursor++];
      if (ch === "{") depth++;
      if (ch === "}") depth--;
    }
    if (depth !== 1 || !masked.slice(pos, offset).includes("rememberSaveable")) continue;
    const match = field.exec(lines[i]);
    // Left as written, so the compiler reports the line (see explainAutolangMessage).
    if (!match || (persist && keys.has(match[4]))) continue;
    const [, indent, name, explicit, key, rawValue] = match;
    const value = rawValue.trim();
    if (!persist) {
      lines[i] = `${indent}var ${name}${explicit ? `: ${explicit}` : ""} = ${value}`;
      continue;
    }
    keys.add(key);

    const inferred =
      value.startsWith('"')
        ? "String"
        : /^(true|false)$/.test(value)
          ? "Boolean"
          : /^-?\d+\.\d+$/.test(value)
            ? "Double"
            : /^\[/.test(value)
              ? /^\[\s*"/.test(value)
                ? "String[]"
                : "Int[]"
              : "Int";
    const type = explicit ?? inferred;

    if (type === "Int" || type === "String" || type === "Boolean" || type === "Bool" || type === "Double") {
      const suffix = type === "Bool" ? "boolean" : type.toLowerCase();
      lines[i] = `${indent}var ${name}: ${type} = __os_restore_${suffix}("${key}", ${value})`;
      saves.push(`__os_save_${suffix}("${key}", __os_app.${name})`);
    } else if (type === "String[]") {
      lines[i] = `${indent}var ${name}: String[] = __os_oop_restore_string_array("${key}", ${value})`;
      saves.push(`__os_oop_save_string_array("${key}", __os_app.${name})`);
    } else if (type === "Int[]") {
      lines[i] = `${indent}var ${name}: Int[] = __os_oop_restore_int_array("${key}", ${value})`;
      saves.push(`__os_oop_save_int_array("${key}", __os_app.${name})`);
    } else {
      needsStdJson = true;
      const arrayMatch = /^Array<([A-Za-z_][A-Za-z0-9_]*)>$/.exec(type);
      const decodeCall = arrayMatch
        ? `Json.decodeArrayFromString<${arrayMatch[1]}>(__raw_${name})`
        : `Json.decodeFromString<${type}>(__raw_${name})`;
      lines[i] = `${indent}var ${name}: ${type} = ${value}`;
      restores.push(
        `val __raw_${name}: String = __os_oop_restore_json("${key}", "")\n` +
          `if (__raw_${name} != "") {\n` +
          `    try {\n` +
          `        __os_app.${name} = ${decodeCall}\n` +
          `    } catch (e) {\n` +
          `    }\n` +
          `}`,
      );
      saves.push(
        `val __save_${name}: String = Json.encodeToString(__os_app.${name})\n` +
          `__os_oop_save_json("${key}", __save_${name})`,
      );
    }
  }
  let body = lines.join("\n");
  if (needsStdJson && !/^\s*@import\(\s*"std\/json"\s*\)/m.test(body)) {
    // Same line as the first one, so reported line numbers still match the file.
    body = `@import("std/json") ${body}`;
  }
  return { body, helpers: helpers.join("\n"), restores: restores.join("\n"), saves: saves.join("\n") };
}

/**
 * When `main.atl` defines a `class <Name> extends Application` without manual
 * top-level bootstrapping, append the hidden Application lifecycle runner
 * (`onCreate`, `onOpenFile`, `onFocus`, `onBlur`, `onFileChanged`, `onClose`,
 * `onResize`, `onEvent`, `onBuild(): Widget` + two-pass widget callback dispatch).
 *
 * With `keepAlive` the same steps live in `__os_handle()`, which the adapter calls for every event
 * after the first run; the callback comes from the last drawing, so `onBuild` runs once per event.
 */
export function prepareAutolangEntrySource(source: string, terminal = false, keepAlive = false): string {
  const cli = /\bclass\s+([A-Za-z_]\w*)\s+extends\s+TerminalApplication\b/.exec(source);
  if (terminal || (cli && !detectAutolangAppClass(source))) {
    if (!cli) throw new Error("Missing TerminalApplication");
    const gui = detectAutolangAppClass(source);
    const runnable = gui ? saveableFields(source, gui, "Application", false).body : source;
    const { body, helpers, restores, saves } = saveableFields(runnable, cli[1], "TerminalApplication");
    return `${body}
${helpers}
val __os_app = ${cli[1]}()
${restores}
val __ev = OsUi.event()
if (!__ev.hasEvent) {
    __os_app.onStart()
} else if (__ev.nodeId == "interrupt") {
    __os_app.onInterrupt()
} else {
    __os_app.onInput(__ev.value + "")
}
${saves}`;
  }
  const className = detectAutolangAppClass(source);
  if (!className) return source;

  const explicitInitRe = new RegExp(`\\b${className}\\s*\\(`);
  const explicitRenderRe = /(?:^|\n)\s*Render\s*\(/;
  if (explicitInitRe.test(source) || explicitRenderRe.test(source)) {
    return source;
  }

  const { body, helpers, restores, saves } = source.includes("rememberSaveable")
    ? saveableFields(cli ? saveableFields(source, cli[1], "TerminalApplication", false).body : source, className) : { body: source, helpers: "", restores: "", saves: "" };
  const start = `${body}
${helpers}
val __os_app = ${className}()
${restores}`;
  // Events that call a method of the app; everything else goes to `onEvent` and the widgets.
  const isAppEvent = `__evtType == "focus" || __evtType == "blur" || __evtType == "openfile" || __evtType == "filechanged" || __evtType == "timer" || __evtType == "shortcut" || __evtType == "themechanged" || __evtType == "appresult" || __evtType == "dialogresult" || __evtType == "asyncresult"`;
  const appEvent = `if (__evtType == "focus") {
            __os_app.onFocus()
        } else if (__evtType == "blur") {
            __os_app.onBlur()
        } else if (__evtType == "openfile") {
            __os_app.onOpenFile(__ev.value + "")
        } else if (__evtType == "filechanged") {
            __os_app.onFileChanged(__ev.value + "")
        } else if (__evtType == "timer") {
            __os_app.onTimer(__ev.nodeId + "")
        } else if (__evtType == "shortcut") {
            __os_app.onShortcut(__ev.nodeId + "")
        } else if (__evtType == "themechanged") {
            __os_app.onThemeChanged()
        } else if (__evtType == "appresult") {
            __os_app.onAppResult(__ev.nodeId + "", __ev.value + "")
        } else if (__evtType == "asyncresult") {
            __os_app.onAsyncResult(__ev.nodeId + "", OsAsync.__current())
        } else {
            __os_app.onDialogResult(__ev.nodeId + "", __ev.value + "")
        }`;
  if (keepAlive) {
    return `${start}
fun __os_draw() {
    __os_bind_start()
    val __root = __os_app.onBuild()
    __os_dispatch_active = 0
    Render(__root)
}
fun ${HANDLE_EVENT}() {
    val __ev = OsUi.event()
    val __evtType = __ev.type + ""
    // A new run always draws: only a drawing clears the error of the event before it.
    val __os_can_skip = __os_bound
    __os_skip_render = false
    if (__evtType == "close") {
        __os_app.onClose()
    } else {
        if (${isAppEvent}) {
        ${appEvent}
        } else {
            if (__evtType == "resize") {
                val __vp = OsUi.viewport()
                __os_app.onResize(__vp.width, __vp.height)
            }
            __os_app.onEvent(__evtType, __ev.nodeId + "", __ev.value + "")
            if (!__os_bound) {
                // First event of a new run: draw once only to collect the callbacks.
                __os_bind_start()
                __os_app.onBuild()
            }
            __os_fire(__evtType, __ev.nodeId)
        }
        if (!__os_can_skip || !__os_skip_render) { __os_draw() }
    }
    ${saves}
}
fun __os_open() {
    __os_app.onCreate()
    __os_draw()
    ${saves}
}
if (OsUi.event().hasEvent) { ${HANDLE_EVENT}() } else { __os_open() }
`;
  }
  return `${start}
val __ev = OsUi.event()
if (__ev.hasEvent) {
    val __evtType = __ev.type + ""
    if (__evtType == "close") {
        __os_app.onClose()
    } else if (${isAppEvent}) {
        ${appEvent}
        __os_widget_seq = 0
        __os_dispatch_active = 0
        Render(__os_app.onBuild())
    } else {
        if (__evtType == "resize") {
            val __vp = OsUi.viewport()
            __os_app.onResize(__vp.width, __vp.height)
        }
        __os_app.onEvent(__evtType, __ev.nodeId + "", __ev.value + "")
        __os_widget_seq = 0
        __os_dispatch_active = 1
        __os_event_handled = 0
        OsUi.__setSkipAlloc(0)
        val __pass1 = __os_app.onBuild()
        if (__os_event_handled == 1) {
            __os_widget_seq = 0
            __os_dispatch_active = 0
            OsUi.__setSkipAlloc(0)
            Render(__os_app.onBuild())
        } else {
            OsUi.__setSkipAlloc(0)
            Render(__pass1)
        }
    }
} else {
    __os_app.onCreate()
    __os_widget_seq = 0
    __os_dispatch_active = 0
    Render(__os_app.onBuild())
}
${saves}
`;
}

const IMPORT_RE = /@import\(\s*"([^"]+)"\s*\)/g;

/** Topologically sort `.atl` modules so dependencies register before dependents. */
export function sortAutolangModules(
  modules: Record<string, string>,
  entry: string,
): Array<{ name: string; source: string }> {
  const byName = new Map<string, string>();
  for (const [relPath, source] of Object.entries(modules)) {
    if (relPath === entry || !relPath.toLowerCase().endsWith(".atl")) continue;
    const libName = relPath.replace(/\.atl$/i, "");
    byName.set(libName, source);
  }

  const ordered: Array<{ name: string; source: string }> = [];
  const state = new Map<string, "visiting" | "done">();

  const visit = (name: string) => {
    if (state.get(name)) return;
    state.set(name, "visiting");
    const source = byName.get(name);
    if (source === undefined) return;
    let match: RegExpExecArray | null;
    IMPORT_RE.lastIndex = 0;
    while ((match = IMPORT_RE.exec(source)) !== null) {
      const dep = match[1];
      if (dep !== name && byName.has(dep)) visit(dep);
    }
    state.set(name, "done");
    ordered.push({ name, source });
  };

  for (const name of [...byName.keys()].sort((a, b) => a.localeCompare(b))) {
    visit(name);
  }
  return ordered;
}
