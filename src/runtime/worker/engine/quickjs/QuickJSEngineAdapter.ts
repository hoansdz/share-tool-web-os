import {
  getQuickJS,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten";
import type { NativeSpec } from "../../../api/native-spec";
import { createOsApi } from "../../../api/os-api";
import { OS_SDK_SPECS } from "../../../api/os-sdk";
import { uiApi } from "../../../api/ui-api";
import type { RunError, RunResult, RuntimeContext, RuntimeEngine } from "../../../contracts/engine";
import type { ToolEvent } from "../../../contracts/ui";

const RUNTIME_MEMORY_FLOOR = 8 * 1024 * 1024;

/**
 * QuickJS engine.
 *
 * The WASM module is shared process-wide (`getQuickJS()`), but every app
 * instance owns its own `QuickJSRuntime` so the manifest memory limit and the
 * interrupt deadline are enforced per app. A class that extends `Application`
 * (or `TerminalApplication`) keeps one `QuickJSContext` for its whole life, so
 * its fields survive between events. A plain script gets a fresh context for
 * every run and is executed again on each event.
 *
 * Promise jobs are drained before a step ends. There are no timers or async
 * host calls in the sandbox, so nothing is left to wait for afterwards.
 *
 * The only globals injected are the API from `src/runtime/api`, `console`, and
 * `require` limited to the app's own package files. `fetch`, DOM, `std` and
 * `process` are not reachable from evaluated code.
 */
export class QuickJSEngineAdapter implements RuntimeEngine {
  private module: QuickJSWASMModule | null = null;
  private runtime: QuickJSRuntime | null = null;
  private persistentContext: QuickJSContext | null = null;
  private persistentHandles: QuickJSHandle[] = [];
  private persistentClass: string | null = null;
  private persistentSaves = "";
  private activeContext: QuickJSContext | null = null;
  private deadline = 0;
  private checkedWasmBytes = 0;
  private memoryExceeded = false;
  private limitError: RunError | null = null;
  private interrupted = false;
  private readonly ctx: RuntimeContext;

  constructor(ctx: RuntimeContext) {
    this.ctx = ctx;
  }

  async init(): Promise<RunResult> {
    const started = performance.now();
    try {
      await this.ensureRuntime();
      return {
        ok: true,
        durationMs: performance.now() - started,
        memoryBytes: 0,
      };
    } catch (error) {
      return {
        ok: false,
        error: { kind: "internal", message: messageOf(error) },
        durationMs: performance.now() - started,
        memoryBytes: 0,
      };
    }
  }

  async run(): Promise<RunResult> {
    if (this.ctx.host.terminal) {
      const cli = /\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+TerminalApplication\b/.exec(maskJs(this.ctx.source));
      if (!cli) return { ok: false, error: { kind: "compile", message: "Missing TerminalApplication" }, durationMs: 0, memoryBytes: 0 };
      return this.runStatefulApp(cli[1]);
    }
    const appClass = detectQuickJsAppClassName(this.ctx.source);
    if (appClass) {
      return this.runStatefulApp(appClass);
    }
    return this.runImperativeScript();
  }

  private async runStatefulApp(appClass: string): Promise<RunResult> {
    const started = performance.now();
    const terminal = Boolean(this.ctx.host.terminal);
    const finish = (error?: RunError): RunResult => ({
      ok: !error,
      ...(error ? { error } : {}),
      durationMs: performance.now() - started,
      memoryBytes: this.persistentContext ? this.memoryBytes(this.persistentContext) : 0,
    });

    let bootContext: QuickJSContext | null = null;
    let bootHandles: QuickJSHandle[] = [];
    try {
      const runtime = await this.ensureRuntime();
      this.armLimits(runtime);

      if (!this.persistentContext) {
        // The app never started, so there is nothing to close.
        if (!terminal && this.ctx.host.ui.hasEvent() && this.ctx.host.ui.eventType() === "close") {
          return finish();
        }
        let prepared: { source: string; saves: string };
        try {
          prepared = terminal
            ? { source: this.ctx.source, saves: "" }
            : extractQuickJsSaveables(this.ctx.source, appClass);
        } catch (error) {
          return finish({ kind: "compile", message: messageOf(error) });
        }

        const context = runtime.newContext();
        bootContext = context;
        this.installGlobals(context, bootHandles);

        const error =
          this.evalStep(context, prepared.source, this.ctx.manifest.entry) ??
          (terminal
            ? this.evalStep(context, `__osAppInstance = new ${appClass}(); __osTrack(__osAppInstance.onStart());`, "__os_app_init.js")
            : (this.evalStep(context, buildPersistentInit(appClass), "__os_app_init.js") ??
              this.evalStep(context, "__osRenderApp();", "__os_app_render.js") ??
              this.saveStep(context, prepared.saves)));
        if (error) return finish(error);

        this.persistentContext = context;
        this.persistentHandles = bootHandles;
        this.persistentClass = appClass;
        this.persistentSaves = prepared.saves;
        bootContext = null;
        bootHandles = [];
        return finish();
      }

      const context = this.persistentContext;
      if (terminal) {
        return finish(
          this.evalStep(
            context,
            '__osTrack(os_ui_event_node() === "interrupt" ? __osAppInstance.onInterrupt() : __osAppInstance.onInput(os_ui_event_value()))',
            "__os_app_step.js",
          ),
        );
      }
      const closing = this.ctx.host.ui.hasEvent() && this.ctx.host.ui.eventType() === "close";
      return finish(
        this.evalStep(context, buildPersistentStep(this.persistentClass ?? appClass), "__os_app_step.js") ??
          (closing ? undefined : this.evalStep(context, "__osRenderApp();", "__os_app_render.js")) ??
          this.saveStep(context, this.persistentSaves),
      );
    } catch (error) {
      return finish({ kind: "internal", message: messageOf(error) });
    } finally {
      this.runtime?.setInterruptHandler(() => false);
      if (bootContext) {
        const pendingJobs = this.runtime?.hasPendingJob() ?? false;
        this.disposeHandlesList(bootHandles);
        this.disposeContext(bootContext);
        if (pendingJobs) this.resetRuntime();
      }
    }
  }

  private saveStep(context: QuickJSContext, saves: string): RunError | undefined {
    return saves ? this.evalStep(context, `if (__osAppInstance) { ${saves} }`, "__os_app_save.js") : undefined;
  }

  private async runImperativeScript(): Promise<RunResult> {
    const started = performance.now();
    let context: QuickJSContext | null = null;
    const moduleHandles: QuickJSHandle[] = [];
    const finish = (error?: RunError): RunResult => ({
      ok: !error,
      ...(error ? { error } : {}),
      durationMs: performance.now() - started,
      memoryBytes: context ? this.memoryBytes(context) : 0,
    });
    try {
      const runtime = await this.ensureRuntime();
      this.armLimits(runtime);
      context = runtime.newContext();
      this.installGlobals(context, moduleHandles);
      return finish(this.evalStep(context, this.ctx.source, this.ctx.manifest.entry));
    } catch (error) {
      return finish({ kind: "internal", message: messageOf(error) });
    } finally {
      this.runtime?.setInterruptHandler(() => false);
      // Jobs left by a failed run would execute inside the next one.
      const pendingJobs = this.runtime?.hasPendingJob() ?? false;
      this.disposeHandlesList(moduleHandles);
      if (context) this.disposeContext(context);
      if (pendingJobs) this.resetRuntime();
    }
  }

  /**
   * Evaluates code, runs every promise job it queued, then reports the first
   * failure: a thrown error, a rejected handler promise, or a rejected promise
   * that is the value of the script itself (`main();`).
   */
  private evalStep(context: QuickJSContext, code: string, filename: string): RunError | undefined {
    // An interrupt inside an async function can leave its promise pending
    // forever without any error, so a step that was cut short is never a success.
    return this.evalStepUnchecked(context, code, filename) ?? (this.interrupted ? this.interruptError() : undefined);
  }

  private evalStepUnchecked(context: QuickJSContext, code: string, filename: string): RunError | undefined {
    this.activeContext = context;
    const evaluated = context.evalCode(code, filename, { type: "global", strict: false });
    if (evaluated.error) {
      try {
        return this.describeError(context, evaluated.error);
      } finally {
        evaluated.dispose();
      }
    }
    try {
      const jobError = this.drainJobs();
      if (jobError) return jobError;
      const state = context.getPromiseState(evaluated.value);
      if (state.type === "rejected") {
        try {
          return this.describeError(context, state.error);
        } finally {
          state.error.dispose();
        }
      }
      if (state.type === "fulfilled" && !state.notAPromise) state.value.dispose();
    } finally {
      evaluated.dispose();
    }
    const raised = context.evalCode("__osRaiseAsyncError();", "__os_async.js", { type: "global", strict: false });
    try {
      return raised.error ? this.describeError(context, raised.error) : undefined;
    } finally {
      raised.dispose();
    }
  }

  private drainJobs(): RunError | undefined {
    const runtime = this.runtime;
    while (runtime?.hasPendingJob()) {
      // Short jobs may never reach the interrupt handler, so check here too.
      if (this.shouldInterrupt()) return this.interruptError();
      const result = runtime.executePendingJobs(100);
      if (result.error) {
        try {
          return this.describeError(result.error.context, result.error);
        } finally {
          result.dispose();
        }
      }
      result.dispose();
    }
    return undefined;
  }

  private armLimits(runtime: QuickJSRuntime): void {
    this.deadline = Date.now() + this.ctx.manifest.limits.timeoutMs;
    this.memoryExceeded = false;
    this.limitError = null;
    this.interrupted = false;
    runtime.setInterruptHandler(() => {
      if (!this.shouldInterrupt()) return false;
      this.interrupted = true;
      return true;
    });
  }

  /**
   * QuickJS's own memory limit barely counts small allocations in the WASM
   * build, so an app could grow far past it. Whenever WASM memory has grown,
   * measure what this app really uses.
   */
  private shouldInterrupt(): boolean {
    if (this.memoryExceeded || Date.now() > this.deadline) return true;
    const limit = this.effectiveMemoryLimit();
    const wasmBytes = this.module?.getWasmMemory().buffer.byteLength ?? 0;
    if (wasmBytes <= limit || wasmBytes <= this.checkedWasmBytes) return false;
    if (this.activeContext && this.memoryBytes(this.activeContext) > limit) {
      this.memoryExceeded = true;
      return true;
    }
    this.checkedWasmBytes = wasmBytes;
    return false;
  }

  private interruptError(): RunError {
    this.limitError = {
      kind: "limit",
      message: this.memoryExceeded
        ? `Vượt giới hạn bộ nhớ (${this.effectiveMemoryLimit()} byte)`
        : `Vượt giới hạn thời gian (${this.ctx.manifest.limits.timeoutMs} ms)`,
    };
    return this.limitError;
  }

  private disposeHandlesList(handles: QuickJSHandle[]): void {
    while (handles.length > 0) {
      try {
        handles.pop()?.dispose();
      } catch {
        /* ignore handle already freed on fatal error */
      }
    }
  }

  async dispatchEvent(event: ToolEvent): Promise<RunResult> {
    this.ctx.setEvent(event);
    try {
      return await this.run();
    } finally {
      this.ctx.setEvent(null);
    }
  }

  destroy(): void {
    this.resetRuntime();
  }

  /* ----------------------------- runtime ----------------------------- */

  private async ensureRuntime(): Promise<QuickJSRuntime> {
    if (this.runtime) return this.runtime;
    const module = this.module ?? (this.module = await getQuickJS());
    const runtime = module.newRuntime();
    // QuickJS itself needs a few MB before the app allocates anything; enforce
    // and report the effective floor consistently instead of pretending the
    // manifest's smaller number is what ran.
    runtime.setMemoryLimit(this.effectiveMemoryLimit());
    runtime.setMaxStackSize(1024 * 1024);
    this.runtime = runtime;
    return runtime;
  }

  private effectiveMemoryLimit(): number {
    return Math.max(this.ctx.manifest.limits.maxMemoryBytes, RUNTIME_MEMORY_FLOOR);
  }

  private resetRuntime(): void {
    this.activeContext = null;
    this.disposeHandlesList(this.persistentHandles);
    if (this.persistentContext) {
      try {
        this.persistentContext.dispose();
      } catch {
        /* ignore cleanup errors */
      }
      this.persistentContext = null;
    }
    this.persistentClass = null;
    this.persistentSaves = "";
    const runtime = this.runtime;
    this.runtime = null;
    try {
      runtime?.dispose();
    } catch {
      // A leaked context keeps the runtime alive; dropping the reference is
      // still correct because the next run creates a fresh runtime.
    }
  }

  private disposeContext(context: QuickJSContext): void {
    if (this.activeContext === context) this.activeContext = null;
    try {
      context.dispose();
    } catch (error) {
      // A host function returned a handle it also disposed, or the app left a
      // host handle behind. Recycle the whole runtime so the leak cannot grow.
      this.ctx.host.log(`QuickJS context không đóng sạch: ${messageOf(error)}`);
      this.resetRuntime();
    }
  }

  private memoryBytes(context: QuickJSContext): number {
    const runtime = this.runtime;
    if (!runtime) return 0;
    let usage: QuickJSHandle | null = null;
    try {
      usage = runtime.computeMemoryUsage();
      const dumped = context.dump(usage) as { memory_used_size?: unknown } | null;
      const bytes = Number(dumped?.memory_used_size ?? 0);
      return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    } catch {
      return 0;
    } finally {
      usage?.dispose();
    }
  }

  /* ----------------------------- globals ----------------------------- */

  private installGlobals(context: QuickJSContext, moduleHandles: QuickJSHandle[]): void {
    const global = context.global;
    for (const spec of OS_SDK_SPECS) {
      this.defineNative(context, global, spec);
    }
    this.defineConsole(context, global);
    this.defineRequire(context, global, moduleHandles);
    this.defineValue(
      context,
      global,
      "os",
      createOsApi(this.ctx.host, {
        id: this.ctx.manifest.id,
        name: this.ctx.manifest.name,
        version: this.ctx.manifest.version,
        engine: this.ctx.manifest.engine,
        instanceId: this.ctx.instanceId,
      }),
    );
    this.defineValue(context, global, "ui", uiApi);
    this.installApplicationFramework(context);
  }

  private installApplicationFramework(context: QuickJSContext): void {
    const res = context.evalCode(QUICKJS_APPLICATION_CLASS, "__os_application.js", {
      type: "global",
      strict: false,
    });
    if (res.error) {
      const error = this.describeError(context, res.error);
      res.dispose();
      throw new Error(`Không nạp được khung ứng dụng QuickJS: ${error.message}`);
    }
    res.value.dispose();
  }

  private defineRequire(
    context: QuickJSContext,
    global: QuickJSHandle,
    moduleHandles: QuickJSHandle[],
  ): void {
    const modules = this.ctx.modules;
    if (!modules || Object.keys(modules).length === 0) return;
    const cache = new Map<string, QuickJSHandle>();
    const activeStack = new Set<string>();

    const makeRequireFn = (fromPath: string): QuickJSHandle =>
      context.newFunction("require", (specHandle) => {
        const specifier = context.dump(specHandle);
        if (typeof specifier !== "string" || !specifier.trim()) {
          throw new Error("require: tên mô-đun phải là chuỗi không rỗng");
        }
        const resolved = resolveModulePath(fromPath, specifier, modules);
        if (!resolved) {
          throw new Error(`Không tìm thấy mô-đun '${specifier}' trong gói ứng dụng`);
        }
        const cached = cache.get(resolved);
        if (cached) return cached.dup();
        if (activeStack.has(resolved)) {
          return context.newObject();
        }

        const modSource = modules[resolved];
        if (resolved.toLowerCase().endsWith(".json")) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(modSource);
          } catch (error) {
            throw new Error(`${resolved}: JSON không hợp lệ: ${messageOf(error)}`);
          }
          const jsonHandle = this.toHandle(context, parsed);
          cache.set(resolved, jsonHandle);
          moduleHandles.push(jsonHandle);
          return jsonHandle.dup();
        }

        const modObj = context.newObject();
        const initialExports = context.newObject();
        context.setProp(modObj, "exports", initialExports);
        cache.set(resolved, initialExports);
        moduleHandles.push(initialExports);
        activeStack.add(resolved);

        const nestedRequire = makeRequireFn(resolved);
        const filenameHandle = context.newString(resolved);
        const wrapper = `(function(module, exports, require, __filename) {${modSource}\n})`;
        const compiled = context.evalCode(wrapper, resolved, { type: "global", strict: false });

        if (compiled.error) {
          const err = this.describeError(context, compiled.error);
          compiled.dispose();
          nestedRequire.dispose();
          filenameHandle.dispose();
          modObj.dispose();
          activeStack.delete(resolved);
          cache.delete(resolved);
          throw new Error(`${resolved}: ${err.message}`);
        }

        const fnHandle = compiled.value;
        const callResult = context.callFunction(
          fnHandle,
          context.undefined,
          modObj,
          initialExports,
          nestedRequire,
          filenameHandle,
        );
        fnHandle.dispose();
        nestedRequire.dispose();
        filenameHandle.dispose();
        activeStack.delete(resolved);

        if (callResult.error) {
          const err = this.describeError(context, callResult.error);
          callResult.dispose();
          modObj.dispose();
          // The next require must fail again instead of seeing half-built exports.
          cache.delete(resolved);
          throw new Error(`${resolved}: ${err.message}`);
        }
        callResult.value.dispose();

        const finalExports = context.getProp(modObj, "exports");
        cache.set(resolved, finalExports);
        moduleHandles.push(finalExports);
        modObj.dispose();
        return finalExports.dup();
      });

    const rootRequire = makeRequireFn(this.ctx.manifest.entry);
    context.setProp(global, "require", rootRequire);
    rootRequire.dispose();
  }

  private defineNative(context: QuickJSContext, global: QuickJSHandle, spec: NativeSpec): void {
    const fn = context.newFunction(spec.name, (...argHandles) => {
      const args: unknown[] = argHandles.map((handle) => context.dump(handle));
      // JS callers may omit trailing parameters; Autolang applies the declared
      // defaults before entering the handler, so mirror that here.
      for (let i = args.length; i < spec.params.length; i += 1) {
        const param = spec.params[i];
        args.push(param.default === undefined ? undefined : parseDefault(param.default));
      }
      try {
        return this.toHandle(context, spec.handler(this.ctx.host, args));
      } catch (error) {
        throw error instanceof Error ? error : new Error(messageOf(error));
      }
    });
    context.setProp(global, spec.name, fn);
    fn.dispose();
  }

  private defineConsole(context: QuickJSContext, global: QuickJSHandle): void {
    const levels = ["log", "info", "warn", "error", "debug"] as const;
    const consoleObject = context.newObject();
    for (const level of levels) {
      const fn = context.newFunction(level, (...argHandles) => {
        const line = argHandles.map((handle) => stringify(context, handle)).join(" ");
        const prefix = level === "log" || level === "info" ? "" : `${level}: `;
        this.ctx.host.log(`${prefix}${line}`.slice(0, 4000));
        return context.undefined;
      });
      context.setProp(consoleObject, level, fn);
      fn.dispose();
    }
    context.setProp(global, "console", consoleObject);
    consoleObject.dispose();
  }

  private defineValue(
    context: QuickJSContext,
    target: QuickJSHandle,
    key: string,
    value: unknown,
  ): void {
    const handle = this.toHandle(context, value);
    try {
      context.setProp(target, key, handle);
    } finally {
      handle.dispose();
    }
  }

  /* --------------------------- conversions --------------------------- */

  /**
   * Host value -> QuickJS handle. The returned handle is owned by the caller;
   * static handles (`undefined`, `null`, booleans) are no-op disposables.
   */
  private toHandle(context: QuickJSContext, value: unknown): QuickJSHandle {
    if (value === undefined) return context.undefined;
    if (value === null) return context.null;

    switch (typeof value) {
      case "string":
        return context.newString(value);
      case "number":
        return context.newNumber(Number.isFinite(value) ? value : 0);
      case "boolean":
        return value ? context.true : context.false;
      case "function": {
        const fn = value as (...args: unknown[]) => unknown;
        return context.newFunction("native", (...argHandles) => {
          const args = argHandles.map((handle) => context.dump(handle));
          return this.toHandle(context, fn(...args));
        });
      }
      default:
        break;
    }

    if (Array.isArray(value)) {
      const array = context.newArray();
      value.forEach((item, index) => {
        const handle = this.toHandle(context, item);
        try {
          context.setProp(array, index, handle);
        } finally {
          handle.dispose();
        }
      });
      return array;
    }

    if (typeof value === "object") {
      const object = context.newObject();
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        const handle = this.toHandle(context, item);
        try {
          context.setProp(object, key, handle);
        } finally {
          handle.dispose();
        }
      }
      return object;
    }

    return context.newString(String(value));
  }

  private describeError(context: QuickJSContext, handle: QuickJSHandle): RunError {
    let name = "";
    let raw = "";
    let stack = "";
    let line = 0;
    try {
      const dumped: unknown = context.dump(handle);
      if (dumped && typeof dumped === "object") {
        const info = dumped as { name?: unknown; message?: unknown; stack?: unknown; lineNumber?: unknown };
        name = typeof info.name === "string" ? info.name : "";
        raw = typeof info.message === "string" ? info.message : "";
        stack = typeof info.stack === "string" ? info.stack : "";
        line = typeof info.lineNumber === "number" ? info.lineNumber : 0;
        if (!name && !raw) raw = `Giá trị bị ném: ${JSON.stringify(dumped)}`;
      } else if (typeof dumped === "string" && dumped) {
        raw = dumped;
      } else {
        raw = `Giá trị bị ném: ${dumped === "" ? '""' : String(dumped)}`;
      }
    } catch {
      raw = "QuickJS error";
    }

    // Only the engine raises InternalError, so an app error whose text merely
    // contains "interrupted" is not mistaken for a limit.
    if (name === "InternalError" && /^(interrupted|out of memory)$/i.test(raw)) {
      if (/memory/i.test(raw)) this.memoryExceeded = true;
      return this.interruptError();
    }
    // A limit hit inside require() comes back wrapped in a host error.
    if (this.limitError && raw.includes(this.limitError.message)) return this.limitError;

    let message = name && raw && !raw.startsWith(name) ? `${name}: ${raw}` : raw || name;
    if (!/\.(?:js|mjs|cjs|json):\d/.test(message)) {
      const location = appLocation(stack) || (line > 0 ? `${this.ctx.manifest.entry}:${line}` : "");
      if (location) message = `${message.slice(0, 3800)} (${location})`;
    }
    message = message.slice(0, 4000);
    return { kind: name === "SyntaxError" ? "compile" : "runtime", message };
  }
}

/**
 * First stack frame that belongs to the app rather than to the framework.
 * QuickJS leaves the line out when the code is on the first line of its
 * function: that is line 1 for a script, and unknown for a named function.
 */
function appLocation(stack: string): string {
  for (const frame of stack.split("\n")) {
    const match = /(?:at\s+(\S+)\s+\()?([^\s()]+\.(?:js|mjs|cjs))((?::\d+){0,2})\)?\s*$/.exec(frame);
    if (!match || match[2].startsWith("__os_")) continue;
    if (match[3]) return match[2] + match[3];
    if (match[1] === "<eval>") return `${match[2]}:1`;
    return match[1] && !match[1].startsWith("<") ? `${match[1]}, ${match[2]}` : match[2];
  }
  return "";
}

function parseDefault(literal: string): unknown {
  try {
    return JSON.parse(literal);
  } catch {
    return literal;
  }
}

function stringify(context: QuickJSContext, handle: QuickJSHandle): string {
  const value = context.dump(handle);
  if (typeof value === "string") return value;
  if (value === undefined) return "undefined";
  if (value && typeof value === "object" && typeof value.stack === "string" && typeof value.message === "string") {
    return `${value.name || "Error"}: ${value.message}`;
  }
  try {
    const json = JSON.stringify(value);
    return json ?? String(value);
  } catch {
    return String(value);
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

const QUICKJS_APPLICATION_CLASS = `
var __osRendered = false;
var __osWidgetSeq = 0;
var __osHandlers = {};
var __osAppInstance = null;
var __osAsyncError = null;

// Text for a widget: 0 is a real value, only missing values become "".
function __osStr(value) {
  return value === null || value === undefined || value === false ? "" : String(value);
}

// Remembers the first rejection of an async handler so the host can report it.
function __osTrack(result) {
  if (result && typeof result.then === "function") {
    result.then(undefined, function (error) {
      if (!__osAsyncError) __osAsyncError = { error: error };
    });
  }
}

function __osRaiseAsyncError() {
  var failed = __osAsyncError;
  __osAsyncError = null;
  if (failed) throw failed.error;
}

function __osHandleEvent(evt) {
  var app = __osAppInstance;
  var call = function (name, a, b, c) {
    if (typeof app[name] === "function") __osTrack(app[name](a, b, c));
  };
  var value = __osStr(evt.value);
  if (evt.type === "close") return call("onClose");
  if (evt.type === "focus") return call("onFocus");
  if (evt.type === "blur") return call("onBlur");
  if (evt.type === "openfile") return call("onOpenFile", value);
  if (evt.type === "filechanged") return call("onFileChanged", value);
  if (evt.type === "timer") call("onTimer", evt.nodeId);
  else if (evt.type === "shortcut") call("onShortcut", evt.nodeId);
  else if (evt.type === "themechanged") call("onThemeChanged");
  else if (evt.type === "appresult") call("onAppResult", evt.nodeId, value);
  else if (evt.type === "dialogresult") call("onDialogResult", evt.nodeId, value);
  else if (evt.type === "resize") {
    var viewport = os.ui.viewport();
    if (viewport) call("onResize", viewport.width, viewport.height);
  }
  __osDispatchCapturedHandler(evt);
  call("onEvent", evt.type, evt.nodeId, evt.value);
}

function __osRenderApp() {
  if (!__osAppInstance) return;
  __osHandlers = {};
  __osWidgetSeq = 0;
  Render(__osAppInstance.onBuild());
}

// A live JSON value backed by this app's private state store.
globalThis.rememberSaveable = function (key, initial) {
  var id = "save:" + key;
  return {
    get value() { return os.state.getJson(id, initial); },
    set value(next) { os.state.setJson(id, next); }
  };
};

(function () {
  var origRender = globalThis.Render;
  globalThis.Render = function (widget) {
    __osRendered = true;
    return origRender(widget);
  };
})();

function __osNextId(explicitId) {
  var seq = __osWidgetSeq++;
  return explicitId ? String(explicitId) : "__w_" + seq;
}

function __osRegisterHandler(wid, eventType, fn) {
  if (typeof fn !== "function") return;
  if (!__osHandlers[wid]) __osHandlers[wid] = {};
  __osHandlers[wid][eventType] = fn;
}

function __osDispatchCapturedHandler(evt) {
  var entry = __osHandlers[evt.nodeId];
  if (entry && typeof entry[evt.type] === "function") {
    __osTrack(entry[evt.type](evt.value));
    return true;
  }
  return false;
}

function __osRunClick(wid, onClick) {
  __osRegisterHandler(wid, "click", onClick);
}

function __osRunChange(wid, onChange, parseBool) {
  if (typeof onChange !== "function") return;
  __osRegisterHandler(wid, "change", function (val) {
    return onChange(parseBool ? val === "1" : val);
  });
}

function __osRunRightClick(wid, onRightClick) {
  __osRegisterHandler(wid, "contextmenu", onRightClick);
}

globalThis.Button = function (labelOrProps, toneOrOnClick, modifierArg, onClickArg) {
  var props = typeof labelOrProps === "object" && labelOrProps !== null ? labelOrProps : null;
  var label = props ? __osStr(props.label) : __osStr(labelOrProps);
  var onClick = props
    ? props.onClick
    : typeof toneOrOnClick === "function"
      ? toneOrOnClick
      : typeof modifierArg === "function"
        ? modifierArg
        : onClickArg;
  var tone = props
    ? String(props.tone || "primary")
    : typeof toneOrOnClick === "string"
      ? toneOrOnClick
      : "primary";
  var modifier = props
    ? __osStr(props.modifier)
    : typeof modifierArg === "string"
      ? modifierArg
      : "";
  var wid = __osNextId(props && props.id);
  __osRunClick(wid, onClick);
  var node = ui_button(wid, label, tone, modifier);
  if (props && typeof props.onRightClick === "function") {
    __osRunRightClick(wid, props.onRightClick);
    node = ui_on_right_click(node);
  }
  return node;
};

globalThis.Input = function (labelOrProps, value, onChangeOrPlaceholder, modifierArg) {
  var props = typeof labelOrProps === "object" && labelOrProps !== null ? labelOrProps : null;
  var label = props ? __osStr(props.label) : __osStr(labelOrProps);
  var val = __osStr(props ? props.value : value);
  var onChange = props
    ? props.onChange
    : typeof onChangeOrPlaceholder === "function"
      ? onChangeOrPlaceholder
      : typeof modifierArg === "function"
        ? modifierArg
        : null;
  var placeholder = props
    ? __osStr(props.placeholder)
    : typeof onChangeOrPlaceholder === "string"
      ? onChangeOrPlaceholder
      : "";
  var modifier = props
    ? __osStr(props.modifier)
    : typeof modifierArg === "string"
      ? modifierArg
      : "";
  var wid = __osNextId(props && props.id);
  __osRunChange(wid, onChange, false);
  return ui_input(wid, label, val, placeholder, modifier);
};

globalThis.TextArea = function (labelOrProps, value, rowsOrOnChange, placeholderArg, modifierArg, onChangeArg) {
  var props = typeof labelOrProps === "object" && labelOrProps !== null ? labelOrProps : null;
  var label = props ? __osStr(props.label) : __osStr(labelOrProps);
  var val = __osStr(props ? props.value : value);
  var onChange = props
    ? props.onChange
    : typeof rowsOrOnChange === "function"
      ? rowsOrOnChange
      : typeof placeholderArg === "function"
        ? placeholderArg
        : typeof modifierArg === "function"
          ? modifierArg
          : onChangeArg;
  var rows = props ? (props.rows != null ? props.rows : 8) : typeof rowsOrOnChange === "number" ? rowsOrOnChange : 8;
  var placeholder = props
    ? __osStr(props.placeholder)
    : typeof placeholderArg === "string"
      ? placeholderArg
      : "";
  var modifier = props
    ? __osStr(props.modifier)
    : typeof modifierArg === "string"
      ? modifierArg
      : "";
  var wid = __osNextId(props && props.id);
  __osRunChange(wid, onChange, false);
  return ui_textarea(wid, label, val, rows, placeholder, modifier);
};

globalThis.Select = function (labelOrProps, value, options, onChangeOrModifier) {
  var props = typeof labelOrProps === "object" && labelOrProps !== null ? labelOrProps : null;
  var label = props ? __osStr(props.label) : __osStr(labelOrProps);
  var val = __osStr(props ? props.value : value);
  var opts = props ? (props.options || []) : (options || []);
  var onChange = props
    ? props.onChange
    : typeof onChangeOrModifier === "function"
      ? onChangeOrModifier
      : null;
  var modifier = props
    ? __osStr(props.modifier)
    : typeof onChangeOrModifier === "string"
      ? onChangeOrModifier
      : "";
  var wid = __osNextId(props && props.id);
  __osRunChange(wid, onChange, false);
  return ui_select(wid, label, val, opts, modifier);
};

globalThis.Checkbox = function (labelOrProps, checked, onChangeOrModifier) {
  var props = typeof labelOrProps === "object" && labelOrProps !== null ? labelOrProps : null;
  var label = props ? __osStr(props.label) : __osStr(labelOrProps);
  var chk = props ? (props.checked ? 1 : 0) : checked ? 1 : 0;
  var onChange = props
    ? props.onChange
    : typeof onChangeOrModifier === "function"
      ? onChangeOrModifier
      : null;
  var modifier = props
    ? __osStr(props.modifier)
    : typeof onChangeOrModifier === "string"
      ? onChangeOrModifier
      : "";
  var wid = __osNextId(props && props.id);
  __osRunChange(wid, onChange, true);
  return ui_checkbox(wid, label, chk, modifier);
};

globalThis.CodeEditor = function (propsOrValue, language, onChangeArg) {
  var props = typeof propsOrValue === "object" && propsOrValue !== null ? propsOrValue : null;
  var wid = __osNextId(props && props.id);
  var onChange = props ? props.onChange : onChangeArg;
  __osRunChange(wid, onChange, false);
  if (props) {
    return ui_code_editor(
      wid,
      __osStr(props.value),
      String(props.language || "txt"),
      props.height != null ? props.height : 380,
      props.wrap ? 1 : 0,
      props.fontSize != null ? props.fontSize : 12,
      props.readOnly ? 1 : 0,
      __osStr(props.label),
      __osStr(props.modifier),
    );
  }
  return ui_code_editor(wid, __osStr(propsOrValue), String(language || "txt"), 380, 0, 12, 0, "", "");
};

globalThis.Tabs = function (props) {
  var tabs = props.tabs || [];
  var wid = __osNextId(props.id);
  if (typeof props.onClose === "function") {
    __osRegisterHandler(wid + ":close", "click", function (tabId) {
      return props.onClose(tabId);
    });
  }
  if (typeof props.onSelect === "function") {
    for (var i = 0; i < tabs.length; i++) {
      try {
        var parsedTab = JSON.parse(tabs[i]);
        if (parsedTab && parsedTab.id) {
          (function (tid) {
            __osRegisterHandler(tid, "click", function () {
              return props.onSelect(tid);
            });
          })(parsedTab.id);
        }
      } catch (e) {}
    }
  }
  return ui_tabs(
    wid,
    tabs,
    __osStr(props.active),
    String(props.content || Muted("")),
    __osStr(props.modifier),
    props.closable ? 1 : 0,
  );
};

globalThis.Tree = function (props) {
  var wid = __osNextId(props.id);
  __osRegisterHandler(wid, "click", props.onSelect);
  __osRegisterHandler(wid, "contextmenu", props.onRightClick);
  return ui_tree(
    wid,
    props.nodes || [],
    __osStr(props.selected),
    props.height != null ? props.height : 380,
    __osStr(props.emptyText),
    __osStr(props.modifier),
  );
};

globalThis.LazyList = function (props) {
  var wid = __osNextId(props.id);
  __osRegisterHandler(wid, "click", props.onSelect);
  __osRegisterHandler(wid, "contextmenu", props.onRightClick);
  return ui_lazy_list(
    wid,
    props.items || [],
    props.pageSize != null ? props.pageSize : 40,
    props.height != null ? props.height : 340,
    props.searchable === false ? 0 : 1,
    __osStr(props.modifier),
  );
};

globalThis.LazyTable = function (props) {
  var wid = __osNextId(props.id);
  __osRegisterHandler(wid, "click", props.onSelect);
  __osRegisterHandler(wid, "contextmenu", props.onRightClick);
  return ui_lazy_table(
    wid,
    __osStr(props.caption),
    props.columns || [],
    props.rows || [],
    props.pageSize != null ? props.pageSize : 40,
    props.height != null ? props.height : 340,
    props.searchable === false ? 0 : 1,
    __osStr(props.modifier),
  );
};

globalThis.Modal = function (props) {
  var cid = __osNextId(props.closeId);
  __osRunClick(cid, props.onClose);
  return ui_modal(
    __osStr(props.title),
    cid,
    props.open ? 1 : 0,
    props.children || [],
    __osStr(props.modifier),
  );
};

globalThis.MenuItem = function (labelOrProps, dangerArg, onSelectArg) {
  var props = typeof labelOrProps === "object" && labelOrProps !== null ? labelOrProps : null;
  var mid = __osNextId(props && props.id);
  var label = props ? __osStr(props.label) : __osStr(labelOrProps);
  var danger = props ? (props.danger ? 1 : 0) : typeof dangerArg === "number" || typeof dangerArg === "boolean" ? (dangerArg ? 1 : 0) : 0;
  var onSelect = props ? props.onSelect : typeof dangerArg === "function" ? dangerArg : onSelectArg;
  __osRunRightClick(mid, onSelect);
  return ui_menu_item(mid, label, danger);
};

class TerminalApplication {
  onStart() {}
  onInput(value) {}
  onInterrupt() {}
}
Object.assign(globalThis, {
  print: os_term_print, println: os_term_println, args: os_term_args, command: os_term_command,
  prompt: os_term_prompt, readPassword: os_term_password, clear: os_term_clear,
  color: os_term_color, progress: os_term_progress, exit: os_term_exit
});

class Application {
  onCreate() {}
  onOpenFile(path) {}
  onFocus() {}
  onBlur() {}
  onFileChanged(path) {}
  onClose() {}
  onEvent(eventType, nodeId, value) {}
  onResize(width, height) {}
  onTimer(id) {}
  onShortcut(id) {}
  onThemeChanged() {}
  onAppResult(id, result) {}
  onDialogResult(id, result) {}
  onBuild() {
    return Column([]);
  }
}
`;

function extractQuickJsSaveables(source: string, className: string): { source: string; saves: string } {
  if (!source.includes("rememberSaveable")) return { source, saves: "" };
  const masked = maskJs(source);
  const start = masked.search(new RegExp(`\\bclass\\s+${className.replace(/\$/g, "\\$&")}\\s+extends\\s+Application\\b`));
  if (start < 0) return { source, saves: "" };
  const open = masked.indexOf("{", start);
  const saves: string[] = [];
  const keys = new Set<string>();
  let depth = 1;
  let cursor = open + 1;
  const fieldRe =
    /^([ \t]*)(this\.)?(\w+)\s*=\s*rememberSaveable\s*\(\s*["']([\w.:-]{1,59})["']\s*,\s*(.+?)\s*\)\s*;?\s*(?:\/\/.*)?$/;
  const lines = source.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const pos = offset;
    offset += lines[i].length + 1;
    if (pos <= open || !depth) continue;
    while (cursor < pos && depth) {
      const ch = masked[cursor++];
      if (ch === "{") depth += 1;
      if (ch === "}") depth -= 1;
    }
    if ((depth !== 1 && depth !== 2) || !masked.slice(pos, offset).includes("rememberSaveable")) continue;
    const match = fieldRe.exec(lines[i]);
    if (!match) continue;
    const [, indent, thisPrefix, name, key, fallback] = match;
    if (depth === 2 && !thisPrefix) continue;
    if (keys.has(key)) throw new Error(`Duplicate rememberSaveable key: ${key}`);
    keys.add(key);
    lines[i] = `${indent}${thisPrefix ?? ""}${name} = os.state.getJson("save:${key}", ${fallback});`;
    saves.push(`os.state.setJson("save:${key}", __osAppInstance.${name});`);
  }
  return { source: lines.join("\n"), saves: saves.join("\n") };
}

const JS_APP_SUBCLASS_RE = /\bclass\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+extends\s+Application\b/g;

function detectQuickJsAppClassName(source: string): string | null {
  const masked = maskJs(source);
  JS_APP_SUBCLASS_RE.lastIndex = 0;
  const matches: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = JS_APP_SUBCLASS_RE.exec(masked)) !== null) {
    matches.push(match[1]);
  }
  if (matches.length === 0) return null;
  if (matches.includes("App")) return "App";
  return matches[matches.length - 1];
}

function buildPersistentInit(className: string): string {
  return `
if (!__osRendered && typeof ${className} === "function") {
  __osAppInstance = new ${className}();
  if (typeof __osAppInstance.onCreate === "function") __osTrack(__osAppInstance.onCreate());
  if (os.ui.event().hasEvent) __osHandleEvent(os.ui.event());
}
`;
}

function buildPersistentStep(className: string): string {
  return `
if (__osAppInstance || typeof ${className} === "function") {
  if (!__osAppInstance) __osAppInstance = new ${className}();
  if (os.ui.event().hasEvent) __osHandleEvent(os.ui.event());
  else if (typeof __osAppInstance.onCreate === "function") __osTrack(__osAppInstance.onCreate());
}
`;
}

/**
 * Blanks comments, strings, template literals and regular expressions while
 * keeping every offset and line break, so class names and braces found in the
 * result are real code.
 */
function maskJs(source: string): string {
  const out = source.split("");
  const len = source.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to && k < len; k += 1) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " ";
  };
  const skipString = (start: number): number => {
    const quote = source[start];
    let i = start + 1;
    while (i < len && source[i] !== quote) {
      if (source[i] === "\\") i += 2;
      else if (quote === "`" && source.startsWith("${", i)) i = scan(i + 2, true);
      else if (quote !== "`" && source[i] === "\n") return i;
      else i += 1;
    }
    return Math.min(i + 1, len);
  };
  const skipRegex = (start: number): number => {
    let inClass = false;
    for (let i = start + 1; i < len && source[i] !== "\n"; i += 1) {
      const ch = source[i];
      if (ch === "\\") i += 1;
      else if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) return i + 1;
    }
    return start + 1;
  };
  /** With `nested`, returns just after the brace that closes a template `${`. */
  const scan = (from: number, nested: boolean): number => {
    let depth = 0;
    // Last code token; decides whether "/" divides or starts a regex.
    let previous = "";
    let i = from;
    while (i < len) {
      const ch = source[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      let end = i + 1;
      if (source.startsWith("//", i)) {
        const newline = source.indexOf("\n", i);
        end = newline < 0 ? len : newline;
        blank(i, end);
        i = end;
        continue;
      }
      if (source.startsWith("/*", i)) {
        const close = source.indexOf("*/", i + 2);
        end = close < 0 ? len : close + 2;
        blank(i, end);
        i = end;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        end = skipString(i);
        blank(i, end);
        previous = '"';
      } else if (ch === "/" && startsRegex(previous)) {
        end = skipRegex(i);
        blank(i, end);
        previous = '"';
      } else if (/[\w$]/.test(ch)) {
        while (end < len && /[\w$]/.test(source[end])) end += 1;
        previous = source.slice(i, end);
      } else {
        previous = ch;
        if (nested && ch === "{") depth += 1;
        else if (nested && ch === "}") {
          if (depth === 0) return end;
          depth -= 1;
        }
      }
      i = end;
    }
    return len;
  };
  scan(0, false);
  return out.join("");
}

function startsRegex(previous: string): boolean {
  if (!previous) return true;
  if (/^[\w$]/.test(previous)) return /^(return|typeof|case|in|of|do|else|void|delete|throw|new|await|yield)$/.test(previous);
  return !/^[)\]}"]$/.test(previous);
}

function resolveModulePath(
  fromPath: string,
  specifier: string,
  modules: Record<string, string>,
): string | null {
  const cleanSpec = specifier.trim().replace(/\\/g, "/");
  if (!cleanSpec || cleanSpec.includes("\0")) return null;

  const baseDir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const combined = cleanSpec.startsWith("/")
    ? cleanSpec.slice(1)
    : baseDir
      ? `${baseDir}/${cleanSpec}`
      : cleanSpec;

  const parts: string[] = [];
  for (const seg of combined.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  const norm = parts.join("/");
  if (!norm) return null;

  const candidates = [
    norm,
    `${norm}.js`,
    `${norm}.mjs`,
    `${norm}.cjs`,
    `${norm}.json`,
    `${norm}/index.js`,
  ];
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(modules, candidate)) {
      return candidate;
    }
  }
  return null;
}
