import type { TerminalLaunch, TerminalOutput } from "./messages";
import type { IntentRequest } from "./intent";
import type { HostFileSystem } from "./fs";
import type { ToolEvent, UISchema } from "./ui";

export type NotifyLevel = "info" | "warn" | "error";
export type TaskActionType = "notify" | "webhook" | "telegram";
export type SystemDialogMode = "openFile" | "saveFile" | "selectFolder" | "confirm";

export interface HostDialogRequest {
  requestId: string;
  mode: SystemDialogMode;
  title?: string;
  message?: string;
  startDir?: string;
  initialPath?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface HostScheduleOptions {
  actionType?: TaskActionType;
  targetUrl?: string;
  payloadJson?: string;
}

export interface HostDataStore {
  exists(path: string): number;
  list(dir: string): string;
  remove(path: string): number;
  readText(path: string): string;
  writeText(path: string, data: string): void;
  mkdir(path: string): number;
  stat(path: string): string;
  readBytes?(path: string): Uint8Array;
  writeBytes?(path: string, bytes: Uint8Array): void;
  clear?(): void;
  usage?(): number;
}

/** Current signed-in user + permission bits, exposed as `os.auth`. */
export interface HostAuth {
  userId(): string;
  can(key: string): boolean;
}

/** What a finished background call returned. `error` is the full message, `code` its `CODE:` prefix. */
export interface HostAsyncResult {
  ok: boolean;
  text: string;
  error: string;
  code: string;
}

export interface HostAsyncCall {
  id: string;
  /** Calls to one service keep their order around writes; `ai` calls do not wait for each other. */
  service: "cloud" | "scheduler" | "ai";
  /** Changes data: it is always finished and always reports, even when `id` is used again. */
  write: boolean;
  /** Same call with the same arguments; a repeat while the first is running is ignored. */
  key: string;
  call: () => unknown;
}

export interface HostAsync {
  start(request: HostAsyncCall): void;
  isPending(id: string): boolean;
  cancel(id: string): void;
  /** Result being delivered by the current `asyncresult` event. */
  current(): HostAsyncResult;
}

/**
 * What a tool can see. Deliberately free of fetch/localStorage/DOM: every
 * capability is a host function that the worker implements and the shell
 * mediates.
 */
export interface HostAPI {
  terminal?: TerminalLaunch & { emit(output: TerminalOutput): void };
  notify(message: string, level: string): void;
  log(line: string): void;
  app: {
    launchFile(): string;
    open?(appId: string, filePath?: string): void;
    openWith?(filePath: string, appId?: string): void;
  };
  window?: {
    setTitle(title: string, windowId?: string): void;
    setDirty(dirty: boolean): void;
    create?(windowId: string, title?: string, kind?: string, width?: number, height?: number, alwaysOnTop?: boolean): boolean;
    show?(windowId: string): void;
    hide?(windowId: string): void;
    close?(windowId: string): void;
    focus?(windowId: string): void;
    render?(windowId: string, schemaJson: string): void;
    getCurrent?(): string;
    getAll?(): string[];
    setSize?(windowId: string, width: number, height: number): void;
    minimize?(windowId: string): void;
    maximize?(windowId: string): void;
    restore?(windowId: string): void;
    setAlwaysOnTop?(windowId: string, alwaysOnTop: boolean): void;
  };
  dialog?: {
    open(request: HostDialogRequest): void;
  };
  ui: {
    render(schemaJson: string): void;
    /** Optional fast path accepting an already-constructed UI schema object. */
    renderSchema?(schema: unknown): void;
    hasEvent(): number;
    eventType(): string;
    eventNode(): string;
    eventValue(): string;
    viewport?(): { width: number; height: number } | null;
    toast?(message: string, level: string, durationMs: number): void;
  };
  auth?: HostAuth;
  state: {
    get(key: string): string;
    set(key: string, value: string): void;
    remove(key: string): void;
    clear(): void;
    has?(key: string): boolean;
    keys?(): string[];
  };
  data: HostDataStore;
  fs: HostFileSystem;
  clipboard: {
    get(): string;
    set(text: string): void;
    clear?(): void;
    hasText?(): boolean;
  };
  timer?: {
    setTimeout(id: string, delayMs: number): boolean;
    setInterval(id: string, intervalMs: number): boolean;
    cancel(id: string): void;
    cancelAll(): void;
  };
  keyboard?: {
    register(id: string, shortcut: string): void;
    unregister(id: string): void;
    clear(): void;
    listJson(): string;
  };
  theme?: {
    isDark(): boolean;
    mode(): string;
    primary(): string;
    background(): string;
    foreground(): string;
    accent(): string;
  };
  env: {
    profileJson(): string;
  };
  net: {
    fetchJson(requestJson: string): string;
  };
  json: {
    escape(value: string): string;
  };
  schedule?: {
    set(
      id: string,
      title: string,
      triggerAtMs: number,
      repeatMinutes: number,
      message: string,
      options?: HostScheduleOptions,
    ): void;
    cancel(id: string): void;
    runNow?(id: string): void;
    listJson?(): string;
  };
  scheduler?: {
    invoke(script: string, taskName: string, inputJson: string, triggerJson: string): string;
    execute(
      script: string,
      operation: string,
      taskName: string,
      inputJson: string,
      triggerJson: string,
      autoDeleteMode: string,
      maxAgeSeconds: number,
    ): string;
    list(script: string): string;
    get(script: string, taskName: string): string;
    cancel(script: string, taskName: string): boolean;
    restart(script: string, taskName: string): boolean;
    delete(script: string, taskName: string): boolean;
    enable(script: string, taskName: string): boolean;
    disable(script: string, taskName: string): boolean;
    getLogs(script: string, taskName: string): string;
    getHistory(script: string, taskName: string): string;
    getOutput(script: string, taskName: string): string;
  };
  cloud?: {
    writeText(path: string, content: string): boolean;
    readText(path: string): string;
    writeBase64(path: string, content: string): boolean;
    readBase64(path: string): string;
    exists(path: string): boolean;
    delete(path: string): boolean;
    list(path: string): string;
    readShared(appId: string, path: string): string;
    existsShared(appId: string, path: string): boolean;
    listShared(appId: string, path: string): string;
    size(path: string): number;
    copy(source: string, destination: string): boolean;
    move(source: string, destination: string): boolean;
    getUsage(): number;
    getQuota(): number;
    set(key: string, value: string): boolean;
    get(key: string, defaultValue: string): string;
    setInt(key: string, value: number): boolean;
    getInt(key: string, defaultValue: number): number;
    setDouble(key: string, value: number): boolean;
    getDouble(key: string, defaultValue: number): number;
    setBool(key: string, value: boolean): boolean;
    getBool(key: string, defaultValue: boolean): boolean;
    has(key: string): boolean;
    remove(key: string): boolean;
    keys(): string;
  };
  /** Host calls that run in the background and report back with an `asyncresult` event. */
  async?: HostAsync;
  intent?: {
    start(requestId: string, action: string, dataJson: string, appId?: string): void;
    editText(requestId: string, text: string, title?: string, minWords?: number): void;
    request(): IntentRequest | null;
    finish(text: string): void;
    cancel(): void;
  };
  ai?: {
    ask(prompt: string, system: string, maxTokens: number): string;
    askJson(prompt: string, system: string, maxTokens: number): string;
    remaining(): number;
  };
}

export interface HostRuntimeState {
  schema: UISchema | null;
  lastEvent: ToolEvent | null;
}
