import { discoverScheduleProject, generateClientSdk, type GeneratedScheduleMetadata } from "@/runtime/autolang/scheduler";

export interface SchedulerCompletionItem {
  label: string;
  detail: string;
  documentation?: string;
  insertText: string;
  kind: "method" | "field" | "class" | "parameter";
  permission?: string;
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

const OS_TEMP_COMPLETIONS: SchedulerCompletionItem[] = [
  { label: "writeText", detail: "(path: String, content: String): Bool", insertText: "writeText(", kind: "method", permission: "temp", documentation: "Ghi tệp văn bản tạm thời trong run hiện tại." },
  { label: "readText", detail: "(path: String): String", insertText: "readText(", kind: "method", permission: "temp", documentation: "Đọc tệp văn bản từ vùng tạm." },
  { label: "appendText", detail: "(path: String, content: String): Bool", insertText: "appendText(", kind: "method", permission: "temp", documentation: "Ghi nối vào tệp tạm." },
  { label: "writeBase64", detail: "(path: String, content: String): Bool", insertText: "writeBase64(", kind: "method", permission: "temp", documentation: "Ghi dữ liệu nhị phân dạng Base64." },
  { label: "readBase64", detail: "(path: String): String", insertText: "readBase64(", kind: "method", permission: "temp", documentation: "Đọc dữ liệu nhị phân dạng Base64." },
  { label: "exists", detail: "(path: String): Bool", insertText: "exists(", kind: "method", permission: "temp" },
  { label: "delete", detail: "(path: String): Bool", insertText: "delete(", kind: "method", permission: "temp" },
  { label: "list", detail: "(path: String = \"\"): String", insertText: "list(", kind: "method", permission: "temp" },
  { label: "size", detail: "(path: String): Int", insertText: "size(", kind: "method", permission: "temp" },
  { label: "mkdir", detail: "(path: String): Bool", insertText: "mkdir(", kind: "method", permission: "temp" },
  { label: "copy", detail: "(source: String, destination: String): Bool", insertText: "copy(", kind: "method", permission: "temp" },
  { label: "move", detail: "(source: String, destination: String): Bool", insertText: "move(", kind: "method", permission: "temp" },
  { label: "clear", detail: "(): Bool", insertText: "clear()", kind: "method", permission: "temp" },
  { label: "getUsage", detail: "(): Int", insertText: "getUsage()", kind: "method", permission: "temp" },
  { label: "getQuota", detail: "(): Int", insertText: "getQuota()", kind: "method", permission: "temp" },
  { label: "downloadFromCloud", detail: "(cloudPath: String, tempPath: String): Bool", insertText: "downloadFromCloud(", kind: "method", permission: "temp, cloud.read" },
  { label: "uploadToCloud", detail: "(tempPath: String, cloudPath: String): Bool", insertText: "uploadToCloud(", kind: "method", permission: "temp, cloud.write" },
];

const OS_CACHE_COMPLETIONS: SchedulerCompletionItem[] = [
  { label: "set", detail: "(key: String, value: String, ttlSeconds: Int = 300): Bool", insertText: "set(", kind: "method", permission: "cache", documentation: "Lưu giá trị vào cache kèm thời gian sống TTL (giây)." },
  { label: "get", detail: "(key: String, defaultValue: String = \"\"): String", insertText: "get(", kind: "method", permission: "cache", documentation: "Đọc giá trị từ cache, trả defaultValue nếu hết hạn." },
  { label: "has", detail: "(key: String): Bool", insertText: "has(", kind: "method", permission: "cache" },
  { label: "remove", detail: "(key: String): Bool", insertText: "remove(", kind: "method", permission: "cache" },
  { label: "clear", detail: "(): Bool", insertText: "clear()", kind: "method", permission: "cache" },
  { label: "keys", detail: "(): String", insertText: "keys()", kind: "method", permission: "cache" },
  { label: "ttl", detail: "(key: String): Int", insertText: "ttl(", kind: "method", permission: "cache", documentation: "Số giây TTL còn lại (-1 nếu không tồn tại)." },
  { label: "getUsage", detail: "(): Int", insertText: "getUsage()", kind: "method", permission: "cache" },
  { label: "getQuota", detail: "(): Int", insertText: "getQuota()", kind: "method", permission: "cache" },
];

const OS_CLOUD_COMPLETIONS: SchedulerCompletionItem[] = [
  { label: "writeText", detail: "(path: String, content: String): Bool", insertText: "writeText(", kind: "method", permission: "cloud.write" },
  { label: "readText", detail: "(path: String): String", insertText: "readText(", kind: "method", permission: "cloud.read" },
  { label: "writeBase64", detail: "(path: String, content: String): Bool", insertText: "writeBase64(", kind: "method", permission: "cloud.write" },
  { label: "readBase64", detail: "(path: String): String", insertText: "readBase64(", kind: "method", permission: "cloud.read" },
  { label: "exists", detail: "(path: String): Bool", insertText: "exists(", kind: "method", permission: "cloud.read", documentation: "Kiểm tra tệp tồn tại trên Cloud Storage." },
  { label: "delete", detail: "(path: String): Bool", insertText: "delete(", kind: "method", permission: "cloud.write" },
  { label: "list", detail: "(path: String = \"\"): String", insertText: "list(", kind: "method", permission: "cloud.read" },
  { label: "readShared", detail: "(appId: String, path: String): String", insertText: "readShared(", kind: "method", permission: "cloud.readShared", documentation: "Chỉ đọc tệp văn bản trong thư mục shared/ của ứng dụng khác." },
  { label: "existsShared", detail: "(appId: String, path: String): Bool", insertText: "existsShared(", kind: "method", permission: "cloud.readShared", documentation: "Kiểm tra tệp tồn tại trong thư mục shared/ của ứng dụng khác." },
  { label: "listShared", detail: "(appId: String, path: String): String", insertText: "listShared(", kind: "method", permission: "cloud.readShared", documentation: "Liệt kê tệp trong thư mục shared/ của ứng dụng khác." },
  { label: "size", detail: "(path: String): Int", insertText: "size(", kind: "method", permission: "cloud.read" },
  { label: "copy", detail: "(source: String, destination: String): Bool", insertText: "copy(", kind: "method", permission: "cloud.read, cloud.write" },
  { label: "move", detail: "(source: String, destination: String): Bool", insertText: "move(", kind: "method", permission: "cloud.read, cloud.write" },
  { label: "getUsage", detail: "(): Int", insertText: "getUsage()", kind: "method", permission: "cloud.read" },
  { label: "getQuota", detail: "(): Int", insertText: "getQuota()", kind: "method", permission: "cloud.read" },
  { label: "set", detail: "(key: String, value: String): Bool", insertText: "set(", kind: "method", permission: "cloud.write" },
  { label: "get", detail: "(key: String, defaultValue: String = \"\"): String", insertText: "get(", kind: "method", permission: "cloud.read" },
  { label: "setInt", detail: "(key: String, value: Int): Bool", insertText: "setInt(", kind: "method", permission: "cloud.write" },
  { label: "getInt", detail: "(key: String, defaultValue: Int = 0): Int", insertText: "getInt(", kind: "method", permission: "cloud.read" },
  { label: "setDouble", detail: "(key: String, value: Double): Bool", insertText: "setDouble(", kind: "method", permission: "cloud.write" },
  { label: "getDouble", detail: "(key: String, defaultValue: Double = 0.0): Double", insertText: "getDouble(", kind: "method", permission: "cloud.read" },
  { label: "setBool", detail: "(key: String, value: Bool): Bool", insertText: "setBool(", kind: "method", permission: "cloud.write" },
  { label: "getBool", detail: "(key: String, defaultValue: Bool = false): Bool", insertText: "getBool(", kind: "method", permission: "cloud.read" },
  { label: "has", detail: "(key: String): Bool", insertText: "has(", kind: "method", permission: "cloud.read", documentation: "Kiểm tra biến key-value tồn tại." },
  { label: "remove", detail: "(key: String): Bool", insertText: "remove(", kind: "method", permission: "cloud.write" },
  { label: "keys", detail: "(): String", insertText: "keys()", kind: "method", permission: "cloud.read" },
];

const OS_AI_COMPLETIONS: SchedulerCompletionItem[] = [
  { label: "ask", detail: "(prompt: String, system: String = \"\", maxTokens: Int = 0): String", insertText: "ask(", kind: "method", permission: "ai", documentation: "Gửi yêu cầu AI và nhận văn bản trả về. Cần quyền ai; nội dung được gửi tới nhà cung cấp AI đã cấu hình." },
  { label: "askJson", detail: "(prompt: String, system: String = \"\", maxTokens: Int = 0): String", insertText: "askJson(", kind: "method", permission: "ai", documentation: "Gửi yêu cầu AI và nhận chuỗi JSON hợp lệ của một đối tượng. Lúc chạy thử dùng test.ai." },
  { label: "remaining", detail: "(): Int", insertText: "remaining()", kind: "method", permission: "ai", documentation: "Trả về số lượt gọi AI còn lại trong ngày." },
];

const OS_NOTIFY_COMPLETIONS: SchedulerCompletionItem[] = [
  { label: "send", detail: "(title: String, body: String = \"\", key: String = \"\"): Bool", insertText: "send(", kind: "method", permission: "notify", documentation: "Đưa thông báo vào hàng đợi gửi tới thiết bị đã đăng ký. Cần quyền notify; trả true nếu đã xếp hàng, false nếu trùng key." },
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
 * - `shared/`: only standard library and valid shared modules (no env SDKs).
 * - `schedule/libs/`: `OsTask`, `OsTemp`, `OsCache`, `OsCloud` (no `getInput()`).
 * - `schedule/<name>.atl`: `OsTask`, `OsTemp`, `OsCache`, `OsCloud`, `getInput().<field>`.
 * - Client files: `Scheduler`, `OsScheduler`, `OsCloud`.
 */
export function getSchedulerCompletions(
  files: Record<string, string>,
  currentFile: string,
  prefixBeforeCursor: string,
): SchedulerCompletionItem[] {
  const normFile = currentFile.replace(/\\/g, "/");
  const discovery = discoverScheduleProject(files);
  const clientSdk = generateClientSdk(discovery.schedules);

  // Shared modules cannot use any environment-specific SDKs
  if (normFile.startsWith("shared/")) {
    return [];
  }

  // Server libs (`schedule/libs/**`) and Schedule entries (`schedule/*.atl`)
  const isServerLib = normFile.startsWith("schedule/libs/");
  const isScheduleEntry = normFile.startsWith("schedule/") && !isServerLib;

  if (isServerLib || isScheduleEntry) {
    if (/\bOsTask\.\s*$/.test(prefixBeforeCursor)) return OS_TASK_COMPLETIONS;
    if (/\bOsTemp\.\s*$/.test(prefixBeforeCursor)) return OS_TEMP_COMPLETIONS;
    if (/\bOsCache\.\s*$/.test(prefixBeforeCursor)) return OS_CACHE_COMPLETIONS;
    if (/\bOsCloud\.\s*$/.test(prefixBeforeCursor)) return OS_CLOUD_COMPLETIONS;
    if (/\bOsAi\.\s*$/.test(prefixBeforeCursor)) return OS_AI_COMPLETIONS;
    if (/\bOsNotify\.\s*$/.test(prefixBeforeCursor)) return OS_NOTIFY_COMPLETIONS;

    if (isScheduleEntry) {
      const scriptName = normFile.slice("schedule/".length).replace(/\.atl$/i, "");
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
    }
    return [];
  }

  // Client target
  if (/\bOsScheduler\.\s*$/.test(prefixBeforeCursor)) return OS_SCHEDULER_COMPLETIONS;
  if (/\bOsCloud\.\s*$/.test(prefixBeforeCursor)) return OS_CLOUD_COMPLETIONS;
  if (/\bOsAi\.\s*$/.test(prefixBeforeCursor)) return OS_AI_COMPLETIONS;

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
