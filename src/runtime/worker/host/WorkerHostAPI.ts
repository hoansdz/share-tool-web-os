import { normalizeNotifyLevel, sanitizeLogLine, sanitizeToolMessage } from "../../../lib/sanitize";
import type { HostAPI, HostDialogRequest, HostScheduleOptions } from "../../contracts/host-api";
import { TEXT_EDIT_ACTION, type IntentRequest } from "../../contracts/intent";
import type { ToolManifest } from "../../contracts/manifest";
import type { ShellToWorker, WorkerToShell } from "../../contracts/messages";
import type { ToolEvent, UISchema } from "../../contracts/ui";
import { validateUiJson, validateUiSchema } from "../../contracts/ui";
import { resolveEventTarget } from "../../contracts/event-target";
import { diffUISchema } from "../../contracts/ui-patch";
import { AppDataStorage } from "./AppDataStorage";
import { createProviders, type Providers, type VirtualRequest } from "./providers";
import { isPathAllowed } from "./PathSandbox";
import { VirtualFileSystem } from "./VirtualFileSystem";
import { createSchedulerHostBridge } from "./SchedulerHostBridge";
import { createCloudHostBridge } from "./CloudHostBridge";
import { createAiHostBridge } from "./AiHostBridge";
import { AsyncRequests, type AsyncDelivery } from "./async-requests";
import { setRequestFailureListener } from "./syncXhr";

interface WorkerHostOptions {
  instanceId: string;
  userId: string;
  manifest: ToolManifest;
  launchPath?: string;
  permissions?: Record<string, boolean>;
  incrementalUi?: boolean;
  onTimer?: (id: string) => void;
  /** A background call finished; `deliver` runs the app once with its result, unless it was replaced. */
  onAsyncResult?: (deliver: AsyncDelivery) => void;
  intentRequest?: IntentRequest;
  clipboardText?: string;
  post(message: WorkerToShell): void;
}

let intentTokenSeq = 0;
function nextIntentToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `intent-${Date.now().toString(36)}-${++intentTokenSeq}-${Math.random().toString(36).slice(2, 10)}`;
}

const APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const MAX_TOAST_MS = 20_000;
const MAX_ACTIVE_TIMERS = 32;
const MIN_TIMER_DELAY_MS = 50;
const MAX_CLIPBOARD_CHARS = 100_000;

const ALLOWED_NET_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/**
 * Implements the ABI-level HostAPI inside the tool worker. The shell still
 * mediates every message; nothing here can reach DOM, fetch or localStorage.
 */
export class WorkerHostAPI implements HostAPI {
  terminal?: HostAPI["terminal"];
  readonly app: HostAPI["app"];
  readonly window: NonNullable<HostAPI["window"]>;
  readonly dialog: NonNullable<HostAPI["dialog"]>;
  readonly fs: HostAPI["fs"];
  readonly data: HostAPI["data"];
  readonly ui: HostAPI["ui"];
  readonly state: HostAPI["state"];
  readonly clipboard: HostAPI["clipboard"];
  readonly timer: NonNullable<HostAPI["timer"]>;
  readonly keyboard: NonNullable<HostAPI["keyboard"]>;
  readonly theme: NonNullable<HostAPI["theme"]>;
  readonly env: HostAPI["env"];
  readonly net: HostAPI["net"];
  readonly json: HostAPI["json"];
  readonly schedule: NonNullable<HostAPI["schedule"]>;
  readonly scheduler: NonNullable<HostAPI["scheduler"]>;
  readonly cloud: NonNullable<HostAPI["cloud"]>;
  readonly ai: NonNullable<HostAPI["ai"]>;
  readonly async: AsyncRequests;
  readonly intent: NonNullable<HostAPI["intent"]>;
  readonly auth: NonNullable<HostAPI["auth"]>;

  private readonly manifest: ToolManifest;
  private readonly instanceId: string;
  private readonly intentRequest: IntentRequest | null;
  private readonly post: (message: WorkerToShell) => void;
  private readonly providers: Providers;
  private readonly vfs: VirtualFileSystem;
  private readonly appData: AppDataStorage;
  private launchPath: string;
  private clipboardText = "";
  private event: ToolEvent | null = null;
  private lastViewport: { width: number; height: number } | null = null;
  private lastRenderedSchema: UISchema | null = null;
  private lastRenderedSchemaBytes = 0;
  private readonly incrementalUi: boolean;
  private readonly onTimerCallback?: (id: string) => void;
  private readonly timers = new Map<string, { handle: ReturnType<typeof setTimeout>; interval: boolean }>();
  private readonly shortcuts = new Map<string, string>();
  private themeSnapshot = {
    // WebOS ships a light theme; keep these in step with design-system.css.
    mode: "light",
    primary: "#0a6cf0",
    background: "#f5f7fa",
    foreground: "#0f172a",
    accent: "#4f46e5",
  };
  private scheduleSnapshotJson = "[]";
  private notifyTimes: number[] = [];
  private toastTimes: number[] = [];
  private logTimes: number[] = [];
  private readonly knownWindows = new Set<string>();
  private currentWindowId = "main";

  constructor(options: WorkerHostOptions) {
    this.manifest = options.manifest;
    this.instanceId = options.instanceId;
    this.intentRequest = options.intentRequest ?? null;
    this.post = options.post;
    this.launchPath = options.launchPath ?? "";
    this.clipboardText =
      typeof options.clipboardText === "string"
        ? options.clipboardText.slice(0, MAX_CLIPBOARD_CHARS)
        : "";
    this.incrementalUi = Boolean(options.incrementalUi);
    this.onTimerCallback = options.onTimer;

    this.providers = createProviders();
    const fsPermission = options.manifest.permissions.fs;
    const canRead = (path: string) => Boolean(fsPermission?.read) && isPathAllowed(path, fsPermission?.paths ?? []);
    const canWrite = (path: string) => Boolean(fsPermission?.write) && isPathAllowed(path, fsPermission?.paths ?? []);

    setRequestFailureListener((service, method, status) => this.post({ kind: "request.failed", service, method, status }));
    const onWait = (waiting: boolean) => this.post({ kind: "host.wait", waiting });
    this.scheduler = createSchedulerHostBridge({
      projectId: options.manifest.id,
      enabled: Boolean(options.manifest.permissions.scheduler),
      onWait,
    });
    const cloudPermission = options.manifest.permissions.cloud;
    this.cloud = createCloudHostBridge({
      appId: options.manifest.id,
      canRead: Boolean(cloudPermission?.read),
      canWrite: Boolean(cloudPermission?.write),
      canReadShared: Boolean(cloudPermission?.readShared),
      onWait,
    });
    this.ai = createAiHostBridge({
      enabled: Boolean(options.manifest.permissions.ai),
      appId: options.manifest.id,
      onWait,
    });

    this.async = new AsyncRequests((deliver) => options.onAsyncResult?.(deliver));

    this.intent = {
      start: (requestId: string, action: string, dataJson: string, appId = "") => {
        if (this.terminal) {
          throw new Error("UNSUPPORTED: Ứng dụng Terminal không hỗ trợ gọi ứng dụng khác.");
        }
        const cleanId = String(requestId ?? "").trim();
        if (!cleanId) {
          throw new Error("INVALID: Mã yêu cầu không được để trống.");
        }
        const cleanAction = String(action ?? "").trim();
        const cleanData = String(dataJson ?? "");
        const cleanAppId = String(appId ?? "").trim();
        const existingToken = this.async.findExternalTokenById(cleanId);
        if (existingToken) {
          this.post({
            kind: "intent.start",
            token: existingToken,
            requestId: cleanId,
            action: cleanAction,
            data: cleanData,
            ...(cleanAppId ? { appId: cleanAppId } : {}),
          });
          return;
        }
        if (this.async.hasOperationId(cleanId)) {
          throw new Error(`INVALID: Mã yêu cầu "${cleanId}" đang được dùng cho một lệnh mạng.`);
        }
        const token = nextIntentToken();
        this.async.startExternal(cleanId, token, () => {
          this.post({ kind: "intent.cancel", token, requestId: cleanId });
        });
        this.post({
          kind: "intent.start",
          token,
          requestId: cleanId,
          action: cleanAction,
          data: cleanData,
          ...(cleanAppId ? { appId: cleanAppId } : {}),
        });
      },
      editText: (requestId: string, text: string, title = "", minWords = 0) => {
        this.intent.start(
          requestId,
          TEXT_EDIT_ACTION,
          JSON.stringify({
            text: String(text ?? ""),
            title: String(title ?? ""),
            minWords: Math.trunc(Number(minWords) || 0),
          }),
        );
      },
      request: () => (this.intentRequest ? { ...this.intentRequest } : null),
      finish: (text: string) => {
        if (!this.intentRequest) {
          throw new Error("INVALID: Ứng dụng không được mở để xử lý yêu cầu.");
        }
        this.post({ kind: "intent.finish", text: String(text ?? "") });
      },
      cancel: () => {
        if (!this.intentRequest) return;
        this.post({ kind: "intent.abort" });
      },
    };

    this.vfs = new VirtualFileSystem({
      userId: options.userId,
      appId: options.manifest.id,
      policy: { canRead, canWrite },
      onSync: (changes) => this.post({ kind: "fs.sync", changes }),
      onLog: (line) => this.log(line),
      onWriteError: (path, error) => this.reportSaveFailure(`tệp ~/${path}`, error),
    });

    this.appData = new AppDataStorage({
      userId: options.userId,
      appId: options.manifest.id,
      onLog: (line) => this.log(line),
      onWriteError: (path, error) => this.reportSaveFailure(`dữ liệu ứng dụng (${path})`, error),
    });

    const permissionMap = options.permissions ?? {};
    this.auth = {
      userId: () => String(options.userId ?? "local"),
      can: (key: string) => permissionMap[String(key ?? "")] === true,
    };

    this.app = {
      launchFile: () => this.launchPath,
      open: (appId: string, filePath = "") => {
        const cleanId = String(appId ?? "").trim();
        if (!APP_ID_RE.test(cleanId)) {
          throw new Error(`Mã ứng dụng không hợp lệ: ${cleanId.slice(0, 80)}`);
        }
        const cleanPath = String(filePath ?? "").slice(0, 512);
        this.post(
          cleanPath
            ? { kind: "app.open", appId: cleanId, filePath: cleanPath }
            : { kind: "app.open", appId: cleanId },
        );
      },
      openWith: (filePath: string, appId = "") => {
        const cleanPath = String(filePath ?? "").trim().slice(0, 512);
        if (!cleanPath) {
          throw new Error("Đường dẫn tệp không được để trống.");
        }
        const cleanId = String(appId ?? "").trim();
        if (cleanId && !APP_ID_RE.test(cleanId)) {
          throw new Error(`Mã ứng dụng không hợp lệ: ${cleanId.slice(0, 80)}`);
        }
        this.post(
          cleanId
            ? { kind: "app.open_with", filePath: cleanPath, appId: cleanId }
            : { kind: "app.open_with", filePath: cleanPath },
        );
      },
    };

    this.knownWindows.add("main");
    this.window = {
      setTitle: (title: string, windowId = "") => {
        const raw = String(title ?? "");
        const clean = raw.trim() === "" ? "" : sanitizeToolMessage(raw).slice(0, 160);
        const winId = String(windowId ?? "").trim();
        if (winId && winId !== "main") {
          this.post({ kind: "window.action", payload: { action: "setTitle", windowId: winId, title: clean } });
          return;
        }
        this.post({ kind: "window.meta", title: clean });
      },
      setDirty: (dirty: boolean) => {
        this.post({ kind: "window.meta", dirty: Boolean(dirty) });
      },
      create: (windowId: string, title = "", kind = "secondary", width = 520, height = 420, alwaysOnTop = false) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim().replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 64);
        if (!cleanId || cleanId === "main") return false;
        if (this.knownWindows.size >= 8 && !this.knownWindows.has(cleanId)) return false;
        const allowedKinds = new Set(["secondary", "dialog", "modal", "tool", "popup"]);
        const safeKind = (allowedKinds.has(String(kind)) ? String(kind) : "secondary") as "secondary" | "dialog" | "modal" | "tool" | "popup";
        const safeW = Math.max(240, Math.min(Number(width) || 520, 1400));
        const safeH = Math.max(180, Math.min(Number(height) || 420, 1000));
        const safeTitle = title ? sanitizeToolMessage(String(title)).slice(0, 160) : undefined;
        this.knownWindows.add(cleanId);
        this.post({
          kind: "window.action",
          payload: {
            action: "create",
            windowId: cleanId,
            kind: safeKind,
            width: safeW,
            height: safeH,
            alwaysOnTop: Boolean(alwaysOnTop),
            ...(safeTitle ? { title: safeTitle } : {}),
          },
        });
        return true;
      },
      show: (windowId: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({ kind: "window.action", payload: { action: "show", windowId: cleanId } });
      },
      hide: (windowId: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({ kind: "window.action", payload: { action: "hide", windowId: cleanId } });
      },
      close: (windowId: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        if (cleanId !== "main") this.knownWindows.delete(cleanId);
        this.post({ kind: "window.action", payload: { action: "close", windowId: cleanId } });
      },
      focus: (windowId: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({ kind: "window.action", payload: { action: "focus", windowId: cleanId } });
      },
      render: (windowId: string, schemaJson: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        if (typeof schemaJson !== "string" || schemaJson.length > 512 * 1024) {
          throw new Error("ui schema too large");
        }
        const cleanId = String(windowId ?? "").trim();
        const validated = validateUiJson(schemaJson);
        if (!validated.ok) throw new Error(`invalid ui schema: ${validated.error}`);
        this.post({ kind: "ui.render", schemaJson, ...(cleanId && cleanId !== "main" ? { windowId: cleanId } : {}) });
      },
      getCurrent: () => this.currentWindowId,
      getAll: () => Array.from(this.knownWindows),
      setSize: (windowId: string, width: number, height: number) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({
          kind: "window.action",
          payload: {
            action: "setSize",
            windowId: cleanId,
            width: Math.max(240, Math.min(Number(width) || 520, 1600)),
            height: Math.max(180, Math.min(Number(height) || 420, 1200)),
          },
        });
      },
      minimize: (windowId: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({ kind: "window.action", payload: { action: "minimize", windowId: cleanId } });
      },
      maximize: (windowId: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({ kind: "window.action", payload: { action: "maximize", windowId: cleanId } });
      },
      restore: (windowId: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({ kind: "window.action", payload: { action: "restore", windowId: cleanId } });
      },
      setAlwaysOnTop: (windowId: string, alwaysOnTop: boolean) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        const cleanId = String(windowId ?? "").trim();
        if (!cleanId) return;
        this.post({
          kind: "window.action",
          payload: { action: "setAlwaysOnTop", windowId: cleanId, alwaysOnTop: Boolean(alwaysOnTop) },
        });
      },
    };

    this.dialog = {
      open: (request: HostDialogRequest) => {
        const requestId = String(request?.requestId ?? "").trim().slice(0, 80);
        if (!requestId) {
          throw new Error("Thiếu requestId cho hộp thoại hệ thống.");
        }
        const mode = request.mode;
        if (mode === "openFile" || mode === "selectFolder") {
          if (!this.manifest.permissions.fs?.read) {
            throw new Error("fs read permission denied");
          }
        } else if (mode === "saveFile") {
          if (!this.manifest.permissions.fs?.write) {
            throw new Error("fs write permission denied");
          }
        } else if (mode === "confirm") {
          if (!this.manifest.permissions.ui) {
            throw new Error("ui permission denied");
          }
        } else {
          throw new Error(`Chế độ hộp thoại không hợp lệ: ${String(mode)}`);
        }
        const cleanReq: HostDialogRequest = {
          requestId,
          mode,
          ...(request.title ? { title: sanitizeToolMessage(String(request.title)).slice(0, 160) } : {}),
          ...(request.message ? { message: sanitizeToolMessage(String(request.message)).slice(0, 1000) } : {}),
          ...(request.startDir ? { startDir: String(request.startDir).trim().slice(0, 512) } : {}),
          ...(request.initialPath ? { initialPath: String(request.initialPath).trim().slice(0, 512) } : {}),
          ...(request.confirmLabel ? { confirmLabel: sanitizeToolMessage(String(request.confirmLabel)).slice(0, 60) } : {}),
          ...(request.cancelLabel ? { cancelLabel: sanitizeToolMessage(String(request.cancelLabel)).slice(0, 60) } : {}),
          ...(request.danger ? { danger: true } : {}),
        };
        this.post({ kind: "dialog.open", request: cleanReq });
      },
    };

    this.fs = {
      open: (path: string, mode: string) => this.vfs.open(path, mode),
      read: (fd: number) => this.vfs.read(fd),
      write: (fd: number, data: string) => this.vfs.write(fd, data),
      flush: (fd: number) => this.vfs.flush(fd),
      close: (fd: number) => this.vfs.close(fd),
      exists: (path: string) => (this.vfs.exists(path) ? 1 : 0),
      list: (dir: string) => JSON.stringify(this.vfs.list(dir)),
      remove: (path: string) => (this.vfs.remove(path) ? 1 : 0),
      readText: (path: string) => this.vfs.readText(path),
      writeText: (path: string, data: string) => this.vfs.writeText(path, data),
      mkdir: (path: string) => this.vfs.mkdir(path),
      stat: (path: string) => this.vfs.stat(path),
      copy: (src: string, dest: string) => this.vfs.copy(src, dest),
      move: (src: string, dest: string) => this.vfs.move(src, dest),
      readBytes: (path: string) => this.vfs.readBytes(path),
      writeBytes: (path: string, bytes: Uint8Array) => this.vfs.writeBytes(path, bytes),
      appendText: (path: string, data: string) => this.vfs.appendText(path, data),
      rename: (src: string, dest: string) => this.vfs.rename(src, dest),
      writeAtomic: (path: string, data: string) => this.vfs.writeAtomic(path, data),
    };

    this.data = {
      exists: (path: string) => (this.appData.exists(path) ? 1 : 0),
      list: (dir: string) => JSON.stringify(this.appData.list(dir)),
      remove: (path: string) => (this.appData.remove(path) ? 1 : 0),
      readText: (path: string) => this.appData.readText(path),
      writeText: (path: string, data: string) => this.appData.writeText(path, data),
      mkdir: (path: string) => this.appData.mkdir(path),
      stat: (path: string) => this.appData.stat(path),
      readBytes: (path: string) => this.appData.readBytes(path),
      writeBytes: (path: string, bytes: Uint8Array) => this.appData.writeBytes(path, bytes),
      clear: () => this.appData.clear(),
      usage: () => this.appData.usage(),
    };

    this.ui = {
      render: (schemaJson: string) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        if (typeof schemaJson !== "string" || schemaJson.length > 512 * 1024) {
          throw new Error("ui schema too large");
        }
        if (this.incrementalUi) {
          const validated = validateUiJson(schemaJson);
          if (!validated.ok) {
            this.lastRenderedSchema = null;
            this.post({ kind: "ui.render", schemaJson });
            return;
          }
          if (this.lastRenderedSchema) {
            const patch = diffUISchema(this.lastRenderedSchema, validated.schema, {
              fullSizeBytes: schemaJson.length,
            });
            if (patch !== null) {
              this.lastRenderedSchema = validated.schema;
              this.lastRenderedSchemaBytes = schemaJson.length;
              this.post({ kind: "ui.patch", patch });
              return;
            }
          }
          this.lastRenderedSchema = validated.schema;
          this.lastRenderedSchemaBytes = schemaJson.length;
        }
        this.post({ kind: "ui.render", schemaJson });
      },
      renderSchema: (schema: unknown) => {
        if (!this.manifest.permissions.ui) throw new Error("ui permission denied");
        if (this.incrementalUi) {
          const validated = validateUiSchema(schema);
          if (!validated.ok) {
            const fallbackJson = JSON.stringify(schema);
            if (fallbackJson.length > 512 * 1024) throw new Error("ui schema too large");
            this.lastRenderedSchema = null;
            this.lastRenderedSchemaBytes = 0;
            this.post({ kind: "ui.render", schemaJson: fallbackJson });
            return;
          }
          if (this.lastRenderedSchema) {
            const patch = diffUISchema(this.lastRenderedSchema, validated.schema, {
              fullSizeBytes: this.lastRenderedSchemaBytes > 0 ? this.lastRenderedSchemaBytes : undefined,
            });
            if (patch !== null) {
              this.lastRenderedSchema = validated.schema;
              this.post({ kind: "ui.patch", patch });
              return;
            }
          }
          const schemaJson = JSON.stringify(validated.schema);
          if (schemaJson.length > 512 * 1024) throw new Error("ui schema too large");
          this.lastRenderedSchema = validated.schema;
          this.lastRenderedSchemaBytes = schemaJson.length;
          this.post({ kind: "ui.render", schemaJson });
          return;
        }
        const schemaJson = JSON.stringify(schema);
        if (schemaJson.length > 512 * 1024) throw new Error("ui schema too large");
        this.post({ kind: "ui.render", schemaJson });
      },
      hasEvent: () => (this.event ? 1 : 0),
      eventType: () => this.event?.type ?? "",
      eventNode: () => this.event?.nodeId ?? "",
      eventValue: () => this.event?.value ?? "",
      viewport: () => this.lastViewport,
      toast: (message: string, level: string, durationMs: number) => {
        if (!this.manifest.permissions.notifications) return;
        if (!this.allow(this.toastTimes, 10)) return;
        const rawDuration = Number(durationMs);
        const safeDuration =
          Number.isFinite(rawDuration) && rawDuration > 0
            ? Math.min(MAX_TOAST_MS, Math.max(1_000, Math.round(rawDuration)))
            : 0;
        this.post({
          kind: "ui.toast",
          level: normalizeNotifyLevel(level),
          message: sanitizeToolMessage(String(message ?? "")),
          durationMs: safeDuration,
        });
      },
    };

    this.state = {
      get: (key: string) => this.appData.getState(key),
      set: (key: string, value: string) => this.appData.setState(key, value),
      remove: (key: string) => this.appData.removeState(key),
      clear: () => this.appData.clearState(),
      has: (key: string) => this.appData.hasState(key),
      keys: () => this.appData.listStateKeys(),
    };

    this.clipboard = {
      get: () => this.clipboardText,
      set: (text: string) => {
        this.clipboardText = String(text ?? "").slice(0, MAX_CLIPBOARD_CHARS);
        this.post({ kind: "clipboard.set", text: this.clipboardText });
      },
      clear: () => {
        this.clipboardText = "";
        this.post({ kind: "clipboard.set", text: "" });
      },
      hasText: () => this.clipboardText.length > 0,
    };

    this.timer = {
      setTimeout: (id: string, delayMs: number) => {
        const cleanId = String(id ?? "").trim().slice(0, 80);
        if (!cleanId) return false;
        this.timer.cancel(cleanId);
        if (this.timers.size >= MAX_ACTIVE_TIMERS) return false;
        const safeDelay = Math.max(MIN_TIMER_DELAY_MS, Math.min(3_600_000, Math.round(Number(delayMs) || 0)));
        const handle = setTimeout(() => {
          this.timers.delete(cleanId);
          this.onTimerCallback?.(cleanId);
        }, safeDelay);
        this.timers.set(cleanId, { handle, interval: false });
        return true;
      },
      setInterval: (id: string, intervalMs: number) => {
        const cleanId = String(id ?? "").trim().slice(0, 80);
        if (!cleanId) return false;
        this.timer.cancel(cleanId);
        if (this.timers.size >= MAX_ACTIVE_TIMERS) return false;
        const safeInterval = Math.max(MIN_TIMER_DELAY_MS, Math.min(3_600_000, Math.round(Number(intervalMs) || 0)));
        const handle = setInterval(() => {
          this.onTimerCallback?.(cleanId);
        }, safeInterval);
        this.timers.set(cleanId, { handle, interval: true });
        return true;
      },
      cancel: (id: string) => {
        const cleanId = String(id ?? "").trim().slice(0, 80);
        const entry = this.timers.get(cleanId);
        if (!entry) return;
        if (entry.interval) clearInterval(entry.handle);
        else clearTimeout(entry.handle);
        this.timers.delete(cleanId);
      },
      cancelAll: () => {
        for (const entry of this.timers.values()) {
          if (entry.interval) clearInterval(entry.handle);
          else clearTimeout(entry.handle);
        }
        this.timers.clear();
      },
    };

    const emitShortcuts = () => {
      const shortcuts = [...this.shortcuts.entries()].map(([id, shortcut]) => ({ id, shortcut }));
      this.post({ kind: "keyboard.shortcuts", shortcuts });
    };

    this.keyboard = {
      register: (id: string, shortcut: string) => {
        const cleanId = String(id ?? "").trim().slice(0, 80);
        const cleanShortcut = String(shortcut ?? "").trim().slice(0, 64);
        if (!cleanId || !cleanShortcut) return;
        if (!this.shortcuts.has(cleanId) && this.shortcuts.size >= 64) return;
        if (this.shortcuts.get(cleanId) === cleanShortcut) return;
        this.shortcuts.set(cleanId, cleanShortcut);
        emitShortcuts();
      },
      unregister: (id: string) => {
        const cleanId = String(id ?? "").trim().slice(0, 80);
        if (this.shortcuts.delete(cleanId)) emitShortcuts();
      },
      clear: () => {
        if (this.shortcuts.size === 0) return;
        this.shortcuts.clear();
        emitShortcuts();
      },
      listJson: () =>
        JSON.stringify(
          [...this.shortcuts.entries()].map(([id, shortcut]) => ({ id, shortcut })),
        ),
    };

    this.theme = {
      isDark: () => this.themeSnapshot.mode !== "light",
      mode: () => this.themeSnapshot.mode,
      primary: () => this.themeSnapshot.primary,
      background: () => this.themeSnapshot.background,
      foreground: () => this.themeSnapshot.foreground,
      accent: () => this.themeSnapshot.accent,
    };

    this.env = {
      profileJson: () =>
        JSON.stringify(
          {
            ...this.providers.env.profile(`${this.instanceId}:${this.manifest.id}`),
            ...(this.launchPath ? { launchFile: this.launchPath } : {}),
          },
          null,
          2,
        ),
    };

    this.net = {
      fetchJson: (requestJson: string) => this.fetchJson(requestJson),
    };

    this.json = {
      escape: (value: string) => {
        if (typeof value !== "string" || value.length > 100_000) throw new Error("value too large");
        return JSON.stringify(value).slice(1, -1);
      },
    };

    this.schedule = {
      set: (
        id: string,
        title: string,
        triggerAtMs: number,
        repeatMinutes: number,
        message: string,
        options?: HostScheduleOptions,
      ) => {
        if (!this.manifest.permissions.notifications) return;
        const cleanId = String(id ?? "").slice(0, 80);
        const cleanTitle = sanitizeToolMessage(String(title ?? ""));
        const cleanMessage = sanitizeToolMessage(String(message ?? ""));
        const safeTriggerMs = Number(triggerAtMs) || 0;
        const safeRepeat = Math.max(0, Math.round(Number(repeatMinutes) || 0));
        const actionType =
          options?.actionType === "webhook" || options?.actionType === "telegram"
            ? options.actionType
            : "notify";
        const targetUrl = String(options?.targetUrl ?? "").trim().slice(0, 500);
        const payloadJson = String(options?.payloadJson ?? "").trim().slice(0, 16_000) || "{}";

        if (actionType === "webhook") {
          const netPermission = this.manifest.permissions.net;
          let originAllowed = false;
          if (netPermission && targetUrl) {
            try {
              const parsedUrl = new URL(targetUrl);
              originAllowed =
                (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") &&
                netPermission.allowedOrigins.includes(parsedUrl.origin);
            } catch {
              originAllowed = false;
            }
          }
          if (!originAllowed) {
            throw new Error("PERMISSION_DENIED: Ứng dụng chưa được cấp quyền mạng cho webhook này.");
          }
        }

        this.upsertScheduleSnapshot({
          id: cleanId,
          title: cleanTitle,
          message: cleanMessage,
          runAt: safeTriggerMs > 0 ? new Date(safeTriggerMs).toISOString() : new Date().toISOString(),
          repeatMinutes: safeRepeat,
          actionType,
          targetUrl,
          payloadJson,
          status: "queued",
        });

        this.post({
          kind: "schedule.set",
          id: cleanId,
          title: cleanTitle,
          triggerAtMs: safeTriggerMs,
          repeatMinutes: safeRepeat,
          message: cleanMessage,
          actionType,
          ...(targetUrl ? { targetUrl } : {}),
          ...(payloadJson !== "{}" ? { payloadJson } : {}),
        });
      },
      cancel: (id: string) => {
        const cleanId = String(id ?? "").slice(0, 80);
        this.markScheduleSnapshotCancelled(cleanId);
        this.post({ kind: "schedule.cancel", id: cleanId });
      },
      runNow: (id: string) => {
        if (!this.manifest.permissions.notifications) return;
        const cleanId = String(id ?? "").slice(0, 80);
        if (!cleanId) return;
        this.post({ kind: "schedule.run_now", id: cleanId });
      },
      listJson: () => this.scheduleSnapshotJson,
    };
  }

  async init(): Promise<void> {
    await Promise.all([this.vfs.init(), this.appData.init()]);
  }

  async reloadFs(paths?: string[]): Promise<void> {
    await this.vfs.syncPaths(paths);
  }

  handleIntentResult(message: Extract<ShellToWorker, { kind: "intent.result" }>): void {
    this.async.settleExternal(
      message.token,
      {
        ok: message.ok,
        text: message.text,
        error: message.error,
        code: message.code,
      },
      (ok) => {
        this.post({ kind: "intent.ack", token: message.token, ok });
      },
    );
  }

  canReadPath(path: string): boolean {
    const fsPermission = this.manifest.permissions.fs;
    if (!fsPermission?.read) return false;
    return path === "" || isPathAllowed(path, fsPermission.paths ?? []);
  }

  /** Aim an event at the widget the person saw; null when that widget has left the main window. */
  locateEvent(event: ToolEvent): ToolEvent | null {
    const inMain = !event.windowId || event.windowId === this.instanceId || event.windowId === "main";
    if (!event.target || !this.lastRenderedSchema || !inMain) return event;
    const nodeId = resolveEventTarget(this.lastRenderedSchema, event.nodeId, event.target);
    return nodeId === null ? null : { ...event, nodeId };
  }

  setEvent(event: ToolEvent | null): void {
    this.event = event;
    if (event?.type === "resize" && event.value) {
      try {
        const parsed = JSON.parse(event.value) as { width?: unknown; height?: unknown };
        if (
          typeof parsed.width === "number" &&
          Number.isFinite(parsed.width) &&
          parsed.width > 0 &&
          typeof parsed.height === "number" &&
          Number.isFinite(parsed.height) &&
          parsed.height > 0
        ) {
          this.lastViewport = {
            width: Math.round(parsed.width),
            height: Math.round(parsed.height),
          };
        }
      } catch {
        /* ignore malformed resize payload */
      }
    }
    if (event?.windowId) {
      const prefix = `${this.instanceId}:`;
      this.currentWindowId =
        event.windowId === this.instanceId || event.windowId === "main"
          ? "main"
          : event.windowId.startsWith(prefix)
            ? event.windowId.slice(prefix.length)
            : event.windowId;
    } else if (event) {
      this.currentWindowId = "main";
    }
  }

  setLaunchPath(filePath: string): void {
    this.launchPath = filePath;
  }

  setClipboardText(text: string): void {
    this.clipboardText = String(text ?? "").slice(0, MAX_CLIPBOARD_CHARS);
  }

  setScheduleSnapshot(tasksJson: string): void {
    if (typeof tasksJson !== "string") return;
    const trimmed = tasksJson.trim();
    this.scheduleSnapshotJson = trimmed || "[]";
  }

  private upsertScheduleSnapshot(entry: {
    id: string;
    title: string;
    message: string;
    runAt: string;
    repeatMinutes: number;
    actionType: string;
    targetUrl: string;
    payloadJson: string;
    status: string;
  }): void {
    try {
      const parsed = JSON.parse(this.scheduleSnapshotJson) as unknown;
      const list = Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
      const nextList = list.filter((item) => item && item.id !== entry.id);
      nextList.push({
        ...entry,
        attempts: 0,
        lastRunAt: "",
        lastResult: "",
        lastError: "",
      });
      this.scheduleSnapshotJson = JSON.stringify(nextList);
    } catch {
      this.scheduleSnapshotJson = JSON.stringify([entry]);
    }
  }

  private markScheduleSnapshotCancelled(id: string): void {
    try {
      const parsed = JSON.parse(this.scheduleSnapshotJson) as unknown;
      if (!Array.isArray(parsed)) return;
      const nextList = parsed.map((item) =>
        item && typeof item === "object" && (item as Record<string, unknown>).id === id
          ? { ...(item as Record<string, unknown>), status: "cancelled" }
          : item,
      );
      this.scheduleSnapshotJson = JSON.stringify(nextList);
    } catch {
      /* ignore invalid snapshot */
    }
  }

  async shutdown(): Promise<void> {
    this.timer.cancelAll();
    this.vfs.flushAll();
    await Promise.all([this.vfs.drain(), this.appData.drain(), this.async.shutdown()]);
  }

  setThemeSnapshot(snapshot: Partial<typeof this.themeSnapshot>): void {
    this.themeSnapshot = { ...this.themeSnapshot, ...snapshot };
  }

  /** Comes from the system, so it does not depend on the app's notification permission. */
  private reportSaveFailure(target: string, error: unknown): void {
    const full = (error as Error)?.name === "QuotaExceededError";
    const reason = full ? "bộ nhớ của trình duyệt đã đầy" : "tệp đang bận hoặc không ghi được";
    this.post({
      kind: "save.failed",
      message: sanitizeToolMessage(`Chưa lưu được ${target}: ${reason}. Nội dung vẫn còn khi app đang mở và sẽ được lưu lại sau ít giây.`),
    });
  }

  notify(message: string, level: string): void {
    if (!this.manifest.permissions.notifications) return;
    if (!this.allow(this.notifyTimes, 10)) return;
    this.post({
      kind: "notify",
      level: normalizeNotifyLevel(level),
      message: sanitizeToolMessage(String(message ?? "")),
    });
  }

  log(line: string): void {
    if (!this.allow(this.logTimes, 200)) return;
    this.post({ kind: "log", line: sanitizeLogLine(String(line ?? "")) });
  }

  private allow(times: number[], max: number): boolean {
    const now = Date.now();
    while (times.length && now - times[0] > 5_000) times.shift();
    if (times.length >= max) return false;
    times.push(now);
    return true;
  }

  private fetchJson(requestJson: string): string {
    let request: VirtualRequest;
    try {
      const parsed: unknown = JSON.parse(requestJson);
      if (!parsed || typeof parsed !== "object") throw new Error("request must be an object");
      const raw = parsed as Record<string, unknown>;
      request = {
        method: typeof raw.method === "string" ? raw.method.toUpperCase() : "GET",
        url: typeof raw.url === "string" ? raw.url : "",
        body: typeof raw.body === "string" ? raw.body : undefined,
      };
      if (!request.url) throw new Error("missing url");
      const url = new URL(request.url);
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("unsupported protocol");
    } catch (error) {
      return JSON.stringify({ ok: false, status: 400, error: "invalid_request", detail: String(error) }, null, 2);
    }

    if (!ALLOWED_NET_METHODS.has(request.method)) {
      return JSON.stringify({ ok: false, status: 405, error: "method_not_allowed" }, null, 2);
    }

    const permission = this.manifest.permissions.net;
    if (!permission) {
      return JSON.stringify({ ok: false, status: 403, error: "network_permission_denied" }, null, 2);
    }

    try {
      const response = this.providers.net.fetch(request, {
        appId: this.manifest.id,
        allowedOrigins: permission.allowedOrigins,
      });
      return JSON.stringify(response, null, 2);
    } catch (error) {
      return JSON.stringify({ ok: false, status: 500, error: "virtual_net_failed", detail: String(error) }, null, 2);
    }
  }
}
