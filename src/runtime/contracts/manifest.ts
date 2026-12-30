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

export const permissionsSchema = z
  .object({
    ui: z.boolean(),
    notifications: z.boolean(),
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
    modules: z.array(z.string().max(256).regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.atl$/)).max(39).optional(),
    tests: z.array(z.string().min(1).max(256).regex(/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.json$/)).max(16).optional(),
    entry: z.string().min(1).max(256).optional(),
    description: z.string().max(280).optional(),
    icon: z.string().max(32).optional(),
    multiInstance: z.boolean().optional(),
    /** Autolang windows only: keep the program between events and call its callbacks directly. */
    keepAlive: z.boolean().optional(),
    /** Khai báo ứng dụng có hỗ trợ giao diện điện thoại hay không; thiếu/false = không hỗ trợ. */
    supportsMobile: z.boolean().optional(),
    fileAssociations: z.array(fileAssociationSchema).max(16).optional(),
    intents: z.array(manifestIntentSchema).max(8).optional(),
    permissions: permissionsSchema,
    limits: limitsSchema,
    ui: windowDefaultsSchema,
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
