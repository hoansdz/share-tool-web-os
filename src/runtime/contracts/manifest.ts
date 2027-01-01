import { z } from "zod";
import { INTENT_ACTION_RE } from "./intent";

/**
 * The manifest is the only thing the OS trusts about an app.
 * Everything else (source, UI, notifications) is untrusted data.
 */
/** `native` is a shell built-in; only `autolang`/`quickjs` load remote source. */
export const engineIdSchema = z.enum(["autolang", "quickjs", "native"]);
export type EngineId = z.infer<typeof engineIdSchema>;

export const limitsSchema = z
  .object({
    maxMemoryBytes: z.number().int().min(1_048_576).max(134_217_728),
    maxOpcodeCount: z.number().int().min(10_000).max(50_000_000),
    timeoutMs: z.number().int().min(100).max(30_000),
  })
  .strict();

/** Used when a manifest leaves `limits` out. */
export const DEFAULT_LIMITS = { maxMemoryBytes: 33_554_432, maxOpcodeCount: 5_000_000, timeoutMs: 5_000 } as const;
/** Used when a manifest leaves `ui` out. The shell remembers the size the user picks afterwards. */
export const DEFAULT_WINDOW = { width: 960, height: 680, minWidth: 360, minHeight: 360 } as const;

export const permissionsSchema = z
  .object({
    ui: z.boolean().default(true),
    notifications: z.boolean().default(false),
    fs: z
      .object({
        read: z.boolean(),
        write: z.boolean(),
        paths: z.array(z.string().min(1).max(256)).max(64),
      })
      .strict()
      .optional(),
    net: z
      .object({
        allowedOrigins: z.array(z.string().url().max(256)).max(16),
      })
      .strict()
      .optional(),
    cloud: z
      .object({
        read: z.boolean().optional(),
        write: z.boolean().optional(),
        readShared: z.boolean().optional(),
      })
      .strict()
      .optional(),
    ai: z.boolean().optional(),
    scheduler: z.boolean().optional(),
  })
  .strict();

export const windowDefaultsSchema = z
  .object({
    width: z.number().int().min(240).max(1600),
    height: z.number().int().min(200).max(1200),
    minWidth: z.number().int().min(200).max(1600),
    minHeight: z.number().int().min(160).max(1200),
  })
  .strict();

export const fileExtensionSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(\*|text\/\*|[a-z0-9][a-z0-9._-]{0,31})$/, "invalid file extension");

export const fileAssociationSchema = z
  .object({
    extensions: z.array(fileExtensionSchema).min(1).max(32),
    label: z.string().min(1).max(64).optional(),
    role: z.enum(["editor", "viewer"]).optional(),
  })
  .strict();

export type FileAssociation = z.infer<typeof fileAssociationSchema>;

export const manifestIntentSchema = z
  .object({
    action: z.string().max(64).regex(INTENT_ACTION_RE, "invalid intent action"),
    label: z.string().min(1).max(64).optional(),
  })
  .strict();

export type ManifestIntent = z.infer<typeof manifestIntentSchema>;

export const backgroundServiceModeSchema = z.enum(["once", "interval"]);
export type BackgroundServiceMode = z.infer<typeof backgroundServiceModeSchema>;

/** Strips leading `./` and redundant `/./` segments while keeping `..` so validation still rejects traversal. */
export function normalizeManifestRelativePath(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const parts = value.trim().split("/");
  const kept: string[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] === "." && i < parts.length - 1) continue;
    kept.push(parts[i]);
  }
  return kept.join("/");
}

const manifestRelativePath = (schema: z.ZodString) =>
  z.preprocess(normalizeManifestRelativePath, schema);

export const backgroundServiceSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/, "invalid background service id"),
    name: z.string().min(1).max(64),
    description: z.string().max(200).optional(),
    entry: manifestRelativePath(
      z
        .string()
        .min(1)
        .max(256)
        .regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:atl|js)$/, "invalid background service entry"),
    ),
    mode: backgroundServiceModeSchema.default("once"),
    intervalMinutes: z.number().int().min(1).max(1440).optional(),
    enabledByDefault: z.boolean().default(true),
  })
  .strict();

export type BackgroundServiceManifest = z.infer<typeof backgroundServiceSchema>;

export const toolManifestSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, "lowercase slug required"),
    name: z.string().min(1).max(64),
    version: z.string().min(1).max(32),
    author: z
      .object({
        name: z.string().min(1).max(64),
        id: z.string().max(64).optional(),
      })
      .strict(),
    engine: engineIdSchema,
    mode: z.enum(["gui", "cli", "hybrid"]).optional(),
    terminal: z.object({
      commands: z.array(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/)).min(1).max(16)
        .refine((names) => new Set(names).size === names.length, "duplicate terminal command"),
    }).strict().optional(),
    /** @deprecated Ignored: every source file of the project outside `schedule/` is loaded. Accepted for old packages. */
    modules: z
      .array(manifestRelativePath(z.string().max(256).regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.atl$/)))
      .max(39)
      .optional(),
    tests: z
      .array(manifestRelativePath(z.string().min(1).max(256).regex(/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.json$/)))
      .max(16)
      .optional(),
    entry: manifestRelativePath(z.string().min(1).max(256)).optional(),
    description: z.string().max(280).optional(),
    icon: z.string().max(32).optional(),
    /** Allow several windows of this app; left out = reopening focuses the window that is already open. */
    multiInstance: z.boolean().optional(),
    /** Open the app's window when WebOS starts (desktop only). The user can override it in Settings. */
    autoStart: z.boolean().optional(),
    /** Autolang windows only: keep the program between events and call its callbacks directly. */
    keepAlive: z.boolean().optional(),
    /** Khai báo ứng dụng có hỗ trợ giao diện điện thoại hay không; thiếu/false = không hỗ trợ. */
    supportsMobile: z.boolean().optional(),
    fileAssociations: z.array(fileAssociationSchema).max(16).optional(),
    intents: z.array(manifestIntentSchema).max(8).optional(),
    backgroundServices: z.array(backgroundServiceSchema).max(8).optional(),
    permissions: permissionsSchema.default(() => ({ ui: true, notifications: false })),
    limits: limitsSchema.default(() => ({ ...DEFAULT_LIMITS })),
    ui: windowDefaultsSchema.default(() => ({ ...DEFAULT_WINDOW })),
    integrity: z
      .object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict()
      .optional(),
  })
  .strict()
  .transform((manifest) => ({
    ...manifest,
    entry:
      manifest.entry ??
      (manifest.engine === "autolang" ? "main.atl" : manifest.engine === "quickjs" ? "main.js" : "built-in"),
  }))
  .superRefine((manifest, ctx) => {
    if ((manifest.mode === "cli" || manifest.mode === "hybrid") && !manifest.terminal) {
      ctx.addIssue({ code: "custom", path: ["terminal"], message: "terminal.commands is required" });
    }
    if (manifest.terminal && (manifest.engine === "native" || manifest.mode === "gui")) {
      ctx.addIssue({ code: "custom", path: ["terminal"], message: "terminal commands require a sandbox CLI or hybrid app" });
    }
    if (manifest.tests && manifest.tests.length > 0) {
      manifest.tests.forEach((testPath, idx) => {
        if (testPath.startsWith("/") || testPath.endsWith("/") || testPath.includes("..")) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["tests", idx],
            message: "Đường dẫn tệp kiểm thử không hợp lệ (không được chứa '..', bắt đầu hoặc kết thúc bằng '/').",
          });
        }
      });
    }
    if (manifest.engine !== "native" && manifest.fileAssociations && manifest.fileAssociations.length > 0) {
      if (!manifest.permissions.fs?.read || manifest.permissions.fs.paths.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fileAssociations"],
          message: "Ứng dụng hỗ trợ mở tệp cần bật quyền đọc (permissions.fs.read = true) và đường dẫn cho phép",
        });
      }
    }
    if (manifest.backgroundServices && manifest.backgroundServices.length > 0) {
      if (manifest.engine === "native") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["backgroundServices"],
          message: "Chỉ ứng dụng sandbox mới khai báo backgroundServices trong manifest",
        });
      }
      const seenIds = new Set<string>();
      const expectedExt = manifest.engine === "quickjs" ? ".js" : ".atl";
      manifest.backgroundServices.forEach((service, idx) => {
        if (seenIds.has(service.id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["backgroundServices", idx, "id"],
            message: `Trùng mã dịch vụ nền "${service.id}".`,
          });
        }
        seenIds.add(service.id);
        if (service.entry.startsWith("/") || service.entry.endsWith("/") || service.entry.includes("..")) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["backgroundServices", idx, "entry"],
            message: "Đường dẫn tệp dịch vụ nền không hợp lệ.",
          });
        }
        if (manifest.engine !== "native" && !service.entry.endsWith(expectedExt)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["backgroundServices", idx, "entry"],
            message: `Tệp dịch vụ nền cho ${manifest.engine} phải có đuôi ${expectedExt}.`,
          });
        }
        if (service.mode === "interval" && service.intervalMinutes === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["backgroundServices", idx, "intervalMinutes"],
            message: "Chế độ chạy định kỳ cần khai báo intervalMinutes (1–1440).",
          });
        }
      });
    }
  });

export type ToolManifest = z.infer<typeof toolManifestSchema>;
export type ToolLimits = z.infer<typeof limitsSchema>;

export function parseManifest(raw: unknown, label = "manifest"): ToolManifest {
  const result = toolManifestSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`${label} is invalid: ${result.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; ")}`);
  }
  return result.data;
}

function sameValues(value: Record<string, unknown>, defaults: Record<string, unknown>): boolean {
  return Object.keys(defaults).every((key) => value[key] === defaults[key]);
}

/** The manifest as it belongs in `manifest.json`: without deprecated fields and values that equal the default. */
export function compactManifest(manifest: ToolManifest): Record<string, unknown> {
  const { modules: _modules, permissions, limits, ui, ...rest } = manifest;
  void _modules;
  const { ui: uiPermission, notifications, ...otherPermissions } = permissions;
  const compact: Record<string, unknown> = { ...rest };
  for (const key of ["multiInstance", "keepAlive", "autoStart"]) {
    if (!compact[key]) delete compact[key];
  }
  const compactPermissions = {
    ...(uiPermission ? {} : { ui: false }),
    ...(notifications ? { notifications: true } : {}),
    ...otherPermissions,
  };
  if (Object.keys(compactPermissions).length > 0) compact.permissions = compactPermissions;
  if (!sameValues(limits, DEFAULT_LIMITS)) compact.limits = limits;
  if (!sameValues(ui, DEFAULT_WINDOW)) compact.ui = ui;
  return compact;
}

export function stringifyManifest(manifest: ToolManifest): string {
  return JSON.stringify(compactManifest(manifest), null, 2);
}
