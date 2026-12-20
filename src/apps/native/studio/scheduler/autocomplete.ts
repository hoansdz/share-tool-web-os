import { discoverScheduleProject, generateClientSdk, type GeneratedScheduleMetadata } from "@/runtime/autolang/scheduler";

export interface SchedulerCompletionItem {
  label: string;
  detail: string;
  documentation?: string;
  insertText: string;
  kind: "method" | "field" | "class" | "parameter";
}

const OS_TASK_COMPLETIONS: SchedulerCompletionItem[] = [
  { label: "getId", detail: "(): String", insertText: "getId()", kind: "method", documentation: "Trả về định danh task hiện tại." },
  { label: "getName", detail: "(): String", insertText: "getName()", kind: "method", documentation: "Trả về tên task hiện tại." },
  { label: "getRunId", detail: "(): String", insertText: "getRunId()", kind: "method", documentation: "Trả về định danh lượt chạy hiện tại." },
  { label: "log", detail: "(message: String): Void", insertText: "log(", kind: "method", documentation: "Ghi nhật ký thực thi của task." },
  { label: "setMessage", detail: "(message: String): Void", insertText: "setMessage(", kind: "method", documentation: "Cập nhật thông điệp trạng thái task." },
  { label: "setProgress", detail: "(percent: Int): Void", insertText: "setProgress(", kind: "method", documentation: "Cập nhật tiến độ từ 0 đến 100." },
  { label: "isCancelled", detail: "(): Bool", insertText: "isCancelled()", kind: "method", documentation: "Kiểm tra task có yêu cầu hủy hay không." },
  { label: "fail", detail: "(message: String): Void", insertText: "fail(", kind: "method", documentation: "Đánh dấu task thất bại kèm lý do." },
  { label: "getCheckpoint", detail: "(): String", insertText: "getCheckpoint()", kind: "method", documentation: "Đọc dữ liệu checkpoint đã lưu." },
  { label: "setCheckpoint", detail: "(data: String): Void", insertText: "setCheckpoint(", kind: "method", documentation: "Lưu dữ liệu checkpoint để khôi phục." },
];

const OS_SCHEDULER_COMPLETIONS: SchedulerCompletionItem[] = [
  { label: "list", detail: "(script: String = \"\"): String", insertText: "list(", kind: "method" },
  { label: "get", detail: "(script: String, taskName: String): String", insertText: "get(", kind: "method" },
  { label: "cancel", detail: "(script: String, taskName: String): Bool", insertText: "cancel(", kind: "method" },
  { label: "restart", detail: "(script: String, taskName: String): Bool", insertText: "restart(", kind: "method" },
  { label: "delete", detail: "(script: String, taskName: String): Bool", insertText: "delete(", kind: "method" },
  { label: "enable", detail: "(script: String, taskName: String): Bool", insertText: "enable(", kind: "method" },
  { label: "disable", detail: "(script: String, taskName: String): Bool", insertText: "disable(", kind: "method" },
  { label: "getLogs", detail: "(script: String, taskName: String): String", insertText: "getLogs(", kind: "method" },
  { label: "getHistory", detail: "(script: String, taskName: String): String", insertText: "getHistory(", kind: "method" },
  { label: "getOutput", detail: "(script: String, taskName: String): String", insertText: "getOutput(", kind: "method" },
];

function getBuilderMethodCompletions(meta?: GeneratedScheduleMetadata): SchedulerCompletionItem[] {
  const cbHint = meta?.hasOutputSchema ? `onResult: ((Output) -> Void)? = null` : `onResult: ((String) -> Void)? = null`;
  return [
    { label: "start", detail: `(${cbHint}): Task`, insertText: "start()", kind: "method", documentation: "Yêu cầu một lượt thực thi mới." },
    { label: "last", detail: `(${cbHint}): Task`, insertText: "last()", kind: "method", documentation: "Lấy kết quả hợp lệ gần nhất, không khởi chạy mới." },
    { label: "lastOrStart", detail: `(${cbHint}): Task`, insertText: "lastOrStart()", kind: "method", documentation: "Lấy kết quả hợp lệ hoặc khởi chạy mới nếu chưa có." },
    { label: "every", detail: "(seconds: Int): Builder", insertText: "every(", kind: "method", documentation: "Cấu hình chạy định kỳ theo số giây." },
    { label: "cron", detail: "(expression: String, timezone: String = \"UTC\"): Builder", insertText: "cron(", kind: "method", documentation: "Cấu hình chạy theo biểu thức cron." },
    { label: "delay", detail: "(seconds: Int): Builder", insertText: "delay(", kind: "method", documentation: "Cấu hình chạy trễ sau số giây." },
    { label: "at", detail: "(isoTime: String): Builder", insertText: "at(", kind: "method", documentation: "Cấu hình chạy tại thời điểm ISO 8601." },
    { label: "autoDelete", detail: "(enabled: Bool): Builder", insertText: "autoDelete(", kind: "method", documentation: "Ghi đè chính sách tự động xóa task." },
    { label: "maxAge", detail: "(seconds: Int): Builder", insertText: "maxAge(", kind: "method", documentation: "Tuổi tối đa của kết quả được phép sử dụng lại." },
  ];
}

function formatScheduleParamSignature(s: GeneratedScheduleMetadata): string {
  const parts = s.params.map((p) => {
    const def = p.hasDefault && p.defaultLiteral !== undefined ? ` = ${p.defaultLiteral}` : "";
    return `${p.name}: ${p.autolangType}${def}`;
  });
  parts.push(`taskName: String = "none"`);
  return `(${parts.join(", ")}): Builder`;
}

/**
 * Provide target-aware autocomplete suggestions for Studio editors:
 * - Inside `schedule/<name>.atl`: suggests `getInput().<field>`, `input.<field>`, and `OsTask.<method>`.
 * - Inside UI files: suggests `Scheduler.<script>(...)`, `Scheduler.<script>(`, builder chaining methods,
 *   typed callback `result.<field>`, `Scheduler.get<Script>(...)`, and `OsScheduler.<method>`.
 * - Never leaks internal `__Scheduler_*` class names.
 */
export function getSchedulerCompletions(
  files: Record<string, string>,
  currentFile: string,
  prefixBeforeCursor: string,
): SchedulerCompletionItem[] {
  const normFile = currentFile.replace(/\\/g, "/");
  const discovery = discoverScheduleProject(files);
  const clientSdk = generateClientSdk(discovery.schedules);

  if (normFile.startsWith("schedule/")) {
    const scriptName = normFile.slice("schedule/".length).replace(/\.atl$/i, "");
    if (/\bOsTask\.\s*$/.test(prefixBeforeCursor)) {
      return OS_TASK_COMPLETIONS;
    }
    if (/\bgetInput\(\)\.\s*$/.test(prefixBeforeCursor) || /\binput\.\s*$/.test(prefixBeforeCursor)) {
      const meta = clientSdk.schedules.find((s) => s.name === scriptName);
      if (!meta) return [];
      return meta.params.map((p) => ({
        label: p.name,
        detail: `${p.autolangType}${p.hasDefault && p.defaultLiteral !== undefined ? ` = ${p.defaultLiteral}` : ""}`,
        documentation: p.description ?? (p.required ? "Bắt buộc" : "Tùy chọn"),
        insertText: p.name,
        kind: "field",
      }));
    }
    return [];
  }

  // Client target
  if (/\bOsScheduler\.\s*$/.test(prefixBeforeCursor)) {
    return OS_SCHEDULER_COMPLETIONS;
  }

  // Callback result member completion: Scheduler.abc(...).start { result -> result.
  const callbackMatch = /Scheduler\.([A-Za-z_][A-Za-z0-9_]*)\([^)]*\)[\s\S]*?\.(?:start|last|lastOrStart)\s*\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*->[\s\S]*?\b([A-Za-z_][A-Za-z0-9_]*)\.\s*$/.exec(
    prefixBeforeCursor,
  );
  if (callbackMatch && callbackMatch[2] === callbackMatch[3]) {
    const meta = clientSdk.schedules.find((s) => s.name === callbackMatch[1]);
    if (!meta) return [];
    return meta.outputFields.map((f) => ({
      label: f.name,
      detail: f.autolangType,
      documentation: f.description ?? (f.required ? "Bắt buộc" : "Tùy chọn"),
      insertText: f.name,
      kind: "field",
    }));
  }

  // Builder method completion: Scheduler.abc(...).
  const builderMatch = /Scheduler\.([A-Za-z_][A-Za-z0-9_]*)\([^)]*\)(?:\s*\.\s*(?:every|cron|delay|at|autoDelete|maxAge)\([^)]*\))*\s*\.\s*$/.exec(
    prefixBeforeCursor,
  );
  if (builderMatch) {
    const meta = clientSdk.schedules.find((s) => s.name === builderMatch[1]);
    return getBuilderMethodCompletions(meta);
  }

  // Parameter completion inside Scheduler.abc(
  const paramCallMatch = /Scheduler\.([A-Za-z_][A-Za-z0-9_]*)\([^)]*$/.exec(prefixBeforeCursor);
  if (paramCallMatch) {
    const meta = clientSdk.schedules.find((s) => s.name === paramCallMatch[1]);
    if (!meta) return [];
    const items: SchedulerCompletionItem[] = meta.params.map((p) => ({
      label: p.name,
      detail: `${p.autolangType}${p.hasDefault && p.defaultLiteral !== undefined ? ` = ${p.defaultLiteral}` : ""}`,
      documentation: p.description ?? (p.required ? "Bắt buộc" : "Tùy chọn"),
      insertText: `${p.name} = `,
      kind: "parameter",
    }));
    items.push({
      label: "taskName",
      detail: `String = "none"`,
      documentation: "Tùy chọn. Khi bỏ qua hoặc truyền \"none\", server tự cấp tên none1, none2...",
      insertText: `taskName = `,
      kind: "parameter",
    });
    return items;
  }

  // Top-level Scheduler.
  if (/\bScheduler\.\s*$/.test(prefixBeforeCursor)) {
    const items: SchedulerCompletionItem[] = [];
    for (const s of clientSdk.schedules) {
      items.push({
        label: s.name,
        detail: formatScheduleParamSignature(s),
        documentation: s.description,
        insertText: `${s.name}(`,
        kind: "method",
      });
      items.push({
        label: s.getterName,
        detail: `(taskName: String): Task?`,
        documentation: `Khôi phục task "${s.name}" theo tên.`,
        insertText: `${s.getterName}(`,
        kind: "method",
      });
    }
    return items;
  }

  return [];
}

export function resolveScheduleDefinition(
  files: Record<string, string>,
  symbol: string,
): { file: string; line: number } | null {
  const discovery = discoverScheduleProject(files);
  const direct = discovery.schedules.find((s) => s.name === symbol);
  if (direct) return { file: direct.sourcePath, line: 1 };
  const getterMatch = /^get([A-Z][A-Za-z0-9_]*)$/.exec(symbol);
  if (getterMatch) {
    const lower = getterMatch[1].charAt(0).toLowerCase() + getterMatch[1].slice(1);
    const target = discovery.schedules.find((s) => s.name === lower);
    if (target) return { file: target.sourcePath, line: 1 };
  }
  return null;
}
