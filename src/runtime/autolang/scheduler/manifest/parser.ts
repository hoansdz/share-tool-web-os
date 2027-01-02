import {
  DEFAULT_EXECUTION_CONFIG,
  DEFAULT_RESULT_CONFIG,
  type JsonSchemaObject,
  type ScheduleDiagnostic,
  type ScheduleExecutionConfig,
  type ScheduleManifest,
  type ScheduleOnBusy,
  type ScheduleOnDuplicate,
  type SchedulePermission,
  type ScheduleResultConfig,
} from "../contracts/types";
import { parseObjectJsonSchema } from "../schema/parser";
import { astToValue, getObjectProperty, parseJsonAst, type JsonObjectNode, type JsonSourceSpan } from "./json-ast";
import { normalizeManifestSchema } from "./shorthand";

export const RESERVED_INPUT_FIELDS = ["taskName", "trigger", "autoDelete", "maxAgeSeconds"] as const;
export const ALLOWED_PERMISSIONS = new Set<SchedulePermission>([
  "network",
  "storage",
  "cloud.read",
  "cloud.write",
  "cloud.readShared",
  "temp",
  "cache",
  "ai",
  "ai.public",
  "notify",
]);

export interface ManifestParseResult {
  manifest?: ScheduleManifest;
  errors: string[];
  diagnostics: ScheduleDiagnostic[];
}

function pushDiag(
  diagnostics: ScheduleDiagnostic[],
  errors: string[],
  file: string,
  code: string,
  message: string,
  span?: JsonSourceSpan,
): void {
  const full = `${code}: ${message}`;
  errors.push(full);
  diagnostics.push({
    id: `sched-manifest-${code.toLowerCase()}-${diagnostics.length}`,
    code,
    severity: "error",
    file,
    ...(span ? { line: span.line, column: span.column, offset: span.offset } : {}),
    message: full,
    target: "schedule",
  });
}

function findPropertySpan(
  rootNode: JsonObjectNode | undefined,
  dotPath: string,
): JsonSourceSpan | undefined {
  if (!rootNode) return undefined;
  const parts = dotPath.split(".").filter(Boolean);
  let current: JsonObjectNode | undefined = rootNode;
  let lastSpan: JsonSourceSpan | undefined = rootNode.span;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i].replace(/\[\d*\]$/, "");
    if (!current) return lastSpan;
    const prop = getObjectProperty(current, part);
    if (!prop) return lastSpan;
    lastSpan = prop.keySpan;
    if (prop.value.kind === "object") {
      current = prop.value;
    } else {
      current = undefined;
    }
  }
  return lastSpan;
}

function parseExecutionConfig(
  raw: unknown,
  node: JsonObjectNode | undefined,
  file: string,
  diagnostics: ScheduleDiagnostic[],
  errors: string[],
): ScheduleExecutionConfig {
  const cfg: ScheduleExecutionConfig = { ...DEFAULT_EXECUTION_CONFIG };
  if (raw === undefined) return cfg;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    pushDiag(diagnostics, errors, file, "SCH012", "Trường execution phải là một đối tượng JSON.", node?.span);
    return cfg;
  }

  const rec = raw as Record<string, unknown>;
  if (rec.maxTasks !== undefined) {
    if (typeof rec.maxTasks !== "number" || !Number.isInteger(rec.maxTasks) || rec.maxTasks < 1 || rec.maxTasks > 1000) {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        "execution.maxTasks phải là số nguyên từ 1 đến 1000.",
        getObjectProperty(node, "maxTasks")?.keySpan ?? node?.span,
      );
    } else {
      cfg.maxTasks = rec.maxTasks;
    }
  }
  if (rec.maxConcurrent !== undefined) {
    if (typeof rec.maxConcurrent !== "number" || !Number.isInteger(rec.maxConcurrent) || rec.maxConcurrent < 1 || rec.maxConcurrent > 100) {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        "execution.maxConcurrent phải là số nguyên từ 1 đến 100.",
        getObjectProperty(node, "maxConcurrent")?.keySpan ?? node?.span,
      );
    } else {
      cfg.maxConcurrent = rec.maxConcurrent;
    }
  }
  if (rec.timeoutSeconds !== undefined) {
    if (typeof rec.timeoutSeconds !== "number" || !Number.isInteger(rec.timeoutSeconds) || rec.timeoutSeconds < 1 || rec.timeoutSeconds > 86400) {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        "execution.timeoutSeconds phải là số nguyên từ 1 đến 86400.",
        getObjectProperty(node, "timeoutSeconds")?.keySpan ?? node?.span,
      );
    } else {
      cfg.timeoutSeconds = rec.timeoutSeconds;
    }
  }
  if (rec.onDuplicate !== undefined) {
    if (rec.onDuplicate !== "reject" && rec.onDuplicate !== "returnExisting") {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        'execution.onDuplicate chỉ chấp nhận "reject" hoặc "returnExisting".',
        getObjectProperty(node, "onDuplicate")?.keySpan ?? node?.span,
      );
    } else {
      cfg.onDuplicate = rec.onDuplicate as ScheduleOnDuplicate;
    }
  }
  if (rec.onBusy !== undefined) {
    if (rec.onBusy !== "queue" && rec.onBusy !== "reject") {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        'execution.onBusy chỉ chấp nhận "queue" hoặc "reject".',
        getObjectProperty(node, "onBusy")?.keySpan ?? node?.span,
      );
    } else {
      cfg.onBusy = rec.onBusy as ScheduleOnBusy;
    }
  }
  if (rec.retry !== undefined) {
    if (typeof rec.retry !== "number" || !Number.isInteger(rec.retry) || rec.retry < 0 || rec.retry > 10) {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        "execution.retry phải là số nguyên từ 0 đến 10.",
        getObjectProperty(node, "retry")?.keySpan ?? node?.span,
      );
    } else {
      cfg.retry = rec.retry;
    }
  }

  return cfg;
}

function parseResultConfig(
  raw: unknown,
  node: JsonObjectNode | undefined,
  file: string,
  diagnostics: ScheduleDiagnostic[],
  errors: string[],
): ScheduleResultConfig {
  const cfg: ScheduleResultConfig = { ...DEFAULT_RESULT_CONFIG };
  if (raw === undefined) return cfg;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    pushDiag(diagnostics, errors, file, "SCH012", "Trường result phải là một đối tượng JSON.", node?.span);
    return cfg;
  }

  const rec = raw as Record<string, unknown>;
  if (rec.enabled !== undefined) {
    if (typeof rec.enabled !== "boolean") {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        "result.enabled phải là kiểu boolean.",
        getObjectProperty(node, "enabled")?.keySpan ?? node?.span,
      );
    } else {
      cfg.enabled = rec.enabled;
    }
  }
  if (rec.retentionDays !== undefined) {
    if (typeof rec.retentionDays !== "number" || !Number.isInteger(rec.retentionDays) || rec.retentionDays < 1 || rec.retentionDays > 7) {
      pushDiag(
        diagnostics,
        errors,
        file,
        "SCH012",
        "result.retentionDays phải là số nguyên từ 1 đến 7 ngày.",
        getObjectProperty(node, "retentionDays")?.keySpan ?? node?.span,
      );
    } else {
      cfg.retentionDays = rec.retentionDays;
    }
  }

  return cfg;
}

const DEFAULT_EXPORT_RATE_LIMIT = 30;
const MAX_EXPORT_RATE_LIMIT = 120;

/**
 * Parse and validate a `<name>.manifest.json` raw string or object using a full
 * recursive-descent JSON AST parser (no regex) with exact line/column diagnostics.
 * Supports both Autolang shorthand format and standard JSON Schema format.
 */
export function parseScheduleManifest(
  raw: string | unknown,
  scriptName = "schedule",
  manifestFile = `schedule/${scriptName}.manifest.json`,
): ManifestParseResult {
  const errors: string[] = [];
  const diagnostics: ScheduleDiagnostic[] = [];
  let obj: unknown = raw;
  let rootNode: JsonObjectNode | undefined;

  if (typeof raw === "string") {
    const ast = parseJsonAst(raw);
    if (ast.errors.length > 0) {
      for (const e of ast.errors) {
        pushDiag(diagnostics, errors, manifestFile, "SCH010", `JSON manifest không hợp lệ: ${e.message}`, e.span);
      }
      return { errors, diagnostics };
    }
    for (const dup of ast.duplicateProperties) {
      pushDiag(
        diagnostics,
        errors,
        manifestFile,
        "SCH010",
        `Duplicate JSON property '${dup.key}' at '${dup.path}'.`,
        dup.span,
      );
    }
    if (!ast.root || ast.root.kind !== "object") {
      pushDiag(diagnostics, errors, manifestFile, "SCH009", "Manifest Schedule phải là đối tượng JSON.", ast.root?.span);
      return { errors, diagnostics };
    }
    rootNode = ast.root;
    obj = astToValue(ast.root);
  }

  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    pushDiag(diagnostics, errors, manifestFile, "SCH009", "Manifest Schedule phải là đối tượng JSON.");
    return { errors, diagnostics };
  }

  const rec = obj as Record<string, unknown>;
  if (rec.version !== undefined && rec.version !== 1) {
    pushDiag(
      diagnostics,
      errors,
      manifestFile,
      "SCH012",
      "Trường version của manifest Schedule phải bằng 1.",
      getObjectProperty(rootNode, "version")?.keySpan,
    );
  }

  if (rec.description !== undefined && typeof rec.description !== "string") {
    pushDiag(
      diagnostics,
      errors,
      manifestFile,
      "SCH002",
      "Trường description phải là chuỗi.",
      getObjectProperty(rootNode, "description")?.keySpan,
    );
  }

  let input: JsonSchemaObject | undefined;
  if (rec.input !== undefined) {
    if (!rec.input || typeof rec.input !== "object" || Array.isArray(rec.input)) {
      pushDiag(
        diagnostics,
        errors,
        manifestFile,
        "SCH009",
        "Trường input phải là đối tượng JSON.",
        getObjectProperty(rootNode, "input")?.keySpan,
      );
    } else {
      const inputProp = getObjectProperty(rootNode, "input");
      const inputNode = inputProp?.value.kind === "object" ? inputProp.value : undefined;
      const norm = normalizeManifestSchema(rec.input as Record<string, unknown>, inputNode, "input");
      for (const d of norm.diagnostics) {
        pushDiag(diagnostics, errors, manifestFile, d.code, d.message, d.span);
      }
      if (norm.diagnostics.length === 0) {
        const parsedInput = parseObjectJsonSchema(
          norm.schema,
          `__Scheduler_${scriptName}_Input`,
          {
            reservedRootFields: RESERVED_INPUT_FIELDS,
            label: "input",
            enforceParamOrder: true,
          },
        );
        if (parsedInput.errors.length > 0) {
          for (const e of parsedInput.errors) {
            const span = findPropertySpan(rootNode, e.path) ?? inputProp?.keySpan;
            pushDiag(diagnostics, errors, manifestFile, e.code ?? "SCH009", e.message, span);
          }
        } else {
          input = norm.schema;
        }
      }
    }
  }

  let output: JsonSchemaObject | undefined;
  if (rec.output !== undefined) {
    if (!rec.output || typeof rec.output !== "object" || Array.isArray(rec.output)) {
      pushDiag(
        diagnostics,
        errors,
        manifestFile,
        "SCH009",
        "Trường output phải là đối tượng JSON.",
        getObjectProperty(rootNode, "output")?.keySpan,
      );
    } else {
      const outputProp = getObjectProperty(rootNode, "output");
      const outputNode = outputProp?.value.kind === "object" ? outputProp.value : undefined;
      const norm = normalizeManifestSchema(rec.output as Record<string, unknown>, outputNode, "output");
      for (const d of norm.diagnostics) {
        pushDiag(diagnostics, errors, manifestFile, d.code, d.message, d.span);
      }
      if (norm.diagnostics.length === 0) {
        const parsedOutput = parseObjectJsonSchema(
          norm.schema,
          `__Scheduler_${scriptName}_Output`,
          { label: "output", enforceParamOrder: false },
        );
        if (parsedOutput.errors.length > 0) {
          for (const e of parsedOutput.errors) {
            const span = findPropertySpan(rootNode, e.path) ?? outputProp?.keySpan;
            pushDiag(diagnostics, errors, manifestFile, e.code ?? "SCH009", e.message, span);
          }
        } else {
          output = norm.schema;
        }
      }
    }
  }

  const execProp = getObjectProperty(rootNode, "execution");
  const execNode = execProp?.value.kind === "object" ? execProp.value : undefined;
  const execution = parseExecutionConfig(rec.execution, execNode, manifestFile, diagnostics, errors);

  const resProp = getObjectProperty(rootNode, "result");
  const resNode = resProp?.value.kind === "object" ? resProp.value : undefined;
  const result = parseResultConfig(rec.result, resNode, manifestFile, diagnostics, errors);

  const permissions: SchedulePermission[] = [];
  if (rec.permissions !== undefined) {
    if (!Array.isArray(rec.permissions)) {
      pushDiag(
        diagnostics,
        errors,
        manifestFile,
        "SCH012",
        "Trường permissions phải là mảng chuỗi.",
        getObjectProperty(rootNode, "permissions")?.keySpan,
      );
    } else {
      for (const p of rec.permissions) {
        if (typeof p !== "string" || !ALLOWED_PERMISSIONS.has(p as SchedulePermission)) {
          pushDiag(
            diagnostics,
            errors,
            manifestFile,
            "SCH012",
            `Quyền không hợp lệ trong manifest Schedule: "${String(p)}".`,
            getObjectProperty(rootNode, "permissions")?.keySpan,
          );
        } else if (!permissions.includes(p as SchedulePermission)) {
          permissions.push(p as SchedulePermission);
        }
      }
    }
  }

  let test: ScheduleManifest["test"];
  if (rec.test !== undefined) {
    const isPlainObj = (v: unknown): v is Record<string, unknown> =>
      Boolean(v) && typeof v === "object" && !Array.isArray(v);
    if (!isPlainObj(rec.test)) {
      pushDiag(
        diagnostics,
        errors,
        manifestFile,
        "SCH012",
        'Trường test phải có dạng { "input": { ... }, "ai": { ... } }.',
        getObjectProperty(rootNode, "test")?.keySpan,
      );
    } else {
      const hasInput = rec.test.input !== undefined;
      const hasAi = rec.test.ai !== undefined;
      const validInput = !hasInput || isPlainObj(rec.test.input);
      const validAi = !hasAi || isPlainObj(rec.test.ai);
      if ((!hasInput && !hasAi) || !validInput || !validAi) {
        pushDiag(
          diagnostics,
          errors,
          manifestFile,
          "SCH012",
          'Trường test phải có dạng { "input": { ... }, "ai": { ... } }.',
          getObjectProperty(rootNode, "test")?.keySpan,
        );
      } else {
        test = {
          ...(hasInput ? { input: rec.test.input as Record<string, unknown> } : {}),
          ...(hasAi ? { ai: rec.test.ai as Record<string, unknown> } : {}),
        };
      }
    }
  }

  let exportConfig: ScheduleManifest["export"];
  if (rec.export !== undefined) {
    const raw = rec.export;
    const limit =
      raw !== null && typeof raw === "object" && !Array.isArray(raw)
        ? ((raw as Record<string, unknown>).rateLimitPerMinute ?? DEFAULT_EXPORT_RATE_LIMIT)
        : undefined;
    const exportSpan = getObjectProperty(rootNode, "export")?.keySpan;
    if (
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_EXPORT_RATE_LIMIT
    ) {
      pushDiag(
        diagnostics,
        errors,
        manifestFile,
        "SCH012",
        `Trường export phải có dạng { "rateLimitPerMinute": số nguyên từ 1 đến ${MAX_EXPORT_RATE_LIMIT} }.`,
        exportSpan,
      );
    } else if (result?.enabled === false) {
      pushDiag(
        diagnostics,
        errors,
        manifestFile,
        "SCH012",
        "Lịch có export cần result.enabled là true để trả kết quả cho bên gọi.",
        exportSpan,
      );
    } else {
      exportConfig = { rateLimitPerMinute: limit };
    }
  }

  if (diagnostics.length > 0) {
    return { errors, diagnostics };
  }

  return {
    manifest: {
      version: 1,
      ...(typeof rec.description === "string" ? { description: rec.description } : {}),
      ...(input ? { input } : {}),
      ...(output ? { output } : {}),
      execution,
      result,
      permissions,
      ...(test ? { test } : {}),
      ...(exportConfig ? { export: exportConfig } : {}),
    },
    errors: [],
    diagnostics: [],
  };
}
