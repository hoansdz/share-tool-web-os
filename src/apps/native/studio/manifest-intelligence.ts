import { APP_ICONS, isAppIcon } from "@/apps/registry";
import { toolManifestSchema } from "@/runtime/contracts/manifest";
import type { ProjectDiagnostic } from "./templates";

export type ManifestCompletionKind = "property" | "enum" | "value" | "file" | "boolean";

export interface ManifestCompletionItem {
  label: string;
  insertText: string;
  detail: string;
  kind: ManifestCompletionKind;
  documentation: string;
}

export interface ManifestCompletionContext {
  projectFiles?: string[];
}

interface ManifestKeySpec {
  key: string;
  detail: string;
  snippet: string;
  documentation: string;
}

const TOP_LEVEL_KEYS: readonly ManifestKeySpec[] = [
  {
    key: "id",
    detail: "string (bắt buộc)",
    snippet: '"my-app"',
    documentation: "Mã định danh duy nhất của ứng dụng (chữ thường, số và dấu gạch ngang).",
  },
  {
    key: "name",
    detail: "string (bắt buộc)",
    snippet: '"Ứng dụng mới"',
    documentation: "Tên hiển thị của ứng dụng (tối đa 64 ký tự).",
  },
  {
    key: "version",
    detail: "string (bắt buộc)",
    snippet: '"1.0.0"',
    documentation: "Phiên bản hiện tại của ứng dụng (ví dụ: 1.0.0).",
  },
  {
    key: "author",
    detail: "object (bắt buộc)",
    snippet: '{\n  "name": "Studio User"\n}',
    documentation: "Thông tin tác giả ứng dụng gồm tên và mã định danh tùy chọn.",
  },
  {
    key: "engine",
    detail: '"autolang" | "quickjs" (bắt buộc)',
    snippet: '"autolang"',
    documentation: "Bộ máy thực thi ứng dụng trong môi trường cách ly.",
  },
  {
    key: "mode",
    detail: '"gui" | "cli" | "hybrid"',
    snippet: '"gui"',
    documentation: "Chế độ chạy của ứng dụng: giao diện đồ họa, dòng lệnh hoặc kết hợp.",
  },
  {
    key: "terminal",
    detail: "object",
    snippet: '{\n  "commands": ["mycmd"]\n}',
    documentation: "Danh sách lệnh Terminal đăng ký cho ứng dụng chế độ cli hoặc hybrid.",
  },
  {
    key: "entry",
    detail: "string",
    snippet: '"main.atl"',
    documentation: "Đường dẫn tệp khởi chạy chính của ứng dụng.",
  },
  {
    key: "modules",
    detail: "string[]",
    snippet: '[]',
    documentation: "Danh sách các tệp module phụ (.atl) được nạp cùng ứng dụng.",
  },
  {
    key: "tests",
    detail: "string[]",
    snippet: '["tests/basic.json"]',
    documentation: "Danh sách tệp kịch bản kiểm thử định dạng JSON (tối đa 16 tệp).",
  },
  {
    key: "description",
    detail: "string",
    snippet: '"Mô tả ngắn gọn ứng dụng"',
    documentation: "Mô tả chức năng chính của ứng dụng (tối đa 280 ký tự).",
  },
  {
    key: "icon",
    detail: "AppIcon",
    snippet: '"notebook"',
    documentation: "Biểu tượng hiển thị của ứng dụng trên màn hình chính và thanh tác vụ.",
  },
  {
    key: "multiInstance",
    detail: "boolean",
    snippet: "true",
    documentation: "Cho phép mở nhiều cửa sổ ứng dụng cùng lúc.",
  },
  {
    key: "keepAlive",
    detail: "boolean",
    snippet: "false",
    documentation: "Chỉ dành cho Autolang: giữ trạng thái chương trình giữa các sự kiện.",
  },
  {
    key: "supportsMobile",
    detail: "boolean",
    snippet: "true",
    documentation: "Khai báo ứng dụng có hỗ trợ giao diện điện thoại hay không.",
  },
  {
    key: "fileAssociations",
    detail: "FileAssociation[]",
    snippet: '[\n  {\n    "extensions": ["txt"],\n    "label": "Mở tệp văn bản",\n    "role": "editor"\n  }\n]',
    documentation: "Khai báo các loại tệp ứng dụng có thể mở (yêu cầu quyền đọc tệp).",
  },
  {
    key: "intents",
    detail: "ManifestIntent[]",
    snippet: '[\n  {\n    "action": "text.edit",\n    "label": "Chỉnh sửa văn bản"\n  }\n]',
    documentation: "Danh sách hành động liên ứng dụng mà ứng dụng hỗ trợ tiếp nhận.",
  },
  {
    key: "backgroundServices",
    detail: "BackgroundServiceManifest[]",
    snippet: '[\n  {\n    "id": "sync",\n    "name": "Đồng bộ nền",\n    "entry": "services/sync.atl",\n    "mode": "once",\n    "enabledByDefault": true\n  }\n]',
    documentation: "Khai báo dịch vụ nền chạy sau khi đồng bộ khởi động hoàn tất và thiết bị chờ ổn định 3 giây.",
  },
  {
    key: "permissions",
    detail: "object (bắt buộc)",
    snippet: '{\n  "ui": true,\n  "notifications": false\n}',
    documentation: "Khai báo quyền hạn mà ứng dụng được phép sử dụng.",
  },
  {
    key: "limits",
    detail: "object (bắt buộc)",
    snippet: '{\n  "maxMemoryBytes": 33554432,\n  "maxOpcodeCount": 2000000,\n  "timeoutMs": 4000\n}',
    documentation: "Giới hạn tài nguyên thực thi gồm bộ nhớ, số lệnh và thời gian chờ.",
  },
  {
    key: "ui",
    detail: "object (bắt buộc)",
    snippet: '{\n  "width": 680,\n  "height": 560,\n  "minWidth": 360,\n  "minHeight": 300\n}',
    documentation: "Kích thước mặc định và tối thiểu của cửa sổ ứng dụng.",
  },
  {
    key: "integrity",
    detail: "object",
    snippet: '{\n  "sha256": ""\n}',
    documentation: "Mã băm SHA-256 dùng để kiểm tra tính toàn vẹn của gói ứng dụng.",
  },
];

const NESTED_KEYS: Record<string, readonly ManifestKeySpec[]> = {
  author: [
    {
      key: "name",
      detail: "string (bắt buộc)",
      snippet: '"Studio User"',
      documentation: "Tên hiển thị của tác giả (1 đến 64 ký tự).",
    },
    {
      key: "id",
      detail: "string",
      snippet: '""',
      documentation: "Mã định danh tài khoản tác giả (tối đa 64 ký tự).",
    },
  ],
  permissions: [
    {
      key: "ui",
      detail: "boolean (bắt buộc)",
      snippet: "true",
      documentation: "Cho phép ứng dụng hiển thị giao diện đồ họa.",
    },
    {
      key: "notifications",
      detail: "boolean (bắt buộc)",
      snippet: "false",
      documentation: "Cho phép ứng dụng gửi thông báo hệ thống.",
    },
    {
      key: "fs",
      detail: "object",
      snippet: '{\n  "read": true,\n  "write": false,\n  "paths": ["**"]\n}',
      documentation: "Quyền đọc và ghi tệp trong các đường dẫn được cấp phép.",
    },
    {
      key: "net",
      detail: "object",
      snippet: '{\n  "allowedOrigins": ["https://api.example.com"]\n}',
      documentation: "Quyền truy cập mạng tới danh sách địa chỉ gốc cho phép.",
    },
    {
      key: "cloud",
      detail: "object",
      snippet: '{\n  "read": true,\n  "write": true,\n  "readShared": false\n}',
      documentation: "Quyền đọc, ghi hoặc đọc kho dùng chung trên bộ nhớ đám mây.",
    },
    {
      key: "ai",
      detail: "boolean",
      snippet: "false",
      documentation: "Cho phép ứng dụng gọi dịch vụ trí tuệ nhân tạo.",
    },
    {
      key: "scheduler",
      detail: "boolean",
      snippet: "false",
      documentation: "Cho phép ứng dụng đăng ký và quản lý tác vụ định kỳ.",
    },
  ],
  "permissions.fs": [
    {
      key: "read",
      detail: "boolean (bắt buộc)",
      snippet: "true",
      documentation: "Cho phép đọc tệp trong các đường dẫn khai báo.",
    },
    {
      key: "write",
      detail: "boolean (bắt buộc)",
      snippet: "false",
      documentation: "Cho phép tạo, sửa và xóa tệp trong các đường dẫn khai báo.",
    },
    {
      key: "paths",
      detail: "string[] (bắt buộc)",
      snippet: '["**"]',
      documentation: "Danh sách mẫu đường dẫn được phép truy cập (tối đa 64 mục).",
    },
  ],
  "permissions.net": [
    {
      key: "allowedOrigins",
      detail: "string[] (bắt buộc)",
      snippet: '["https://api.example.com"]',
      documentation: "Danh sách URL gốc được phép gửi yêu cầu mạng (tối đa 16 mục).",
    },
  ],
  "permissions.cloud": [
    {
      key: "read",
      detail: "boolean",
      snippet: "true",
      documentation: "Cho phép đọc dữ liệu đám mây của ứng dụng.",
    },
    {
      key: "write",
      detail: "boolean",
      snippet: "true",
      documentation: "Cho phép ghi dữ liệu đám mây của ứng dụng.",
    },
    {
      key: "readShared",
      detail: "boolean",
      snippet: "false",
      documentation: "Cho phép đọc dữ liệu đám mây dùng chung giữa các ứng dụng.",
    },
  ],
  limits: [
    {
      key: "maxMemoryBytes",
      detail: "integer (bắt buộc)",
      snippet: "33554432",
      documentation: "Bộ nhớ tối đa tính theo byte (1.048.576 đến 134.217.728).",
    },
    {
      key: "maxOpcodeCount",
      detail: "integer (bắt buộc)",
      snippet: "2000000",
      documentation: "Số lệnh tối đa mỗi lượt chạy (10.000 đến 50.000.000).",
    },
    {
      key: "timeoutMs",
      detail: "integer (bắt buộc)",
      snippet: "4000",
      documentation: "Thời gian chờ tối đa mỗi lượt chạy tính theo mili giây (100 đến 30.000).",
    },
  ],
  ui: [
    {
      key: "width",
      detail: "integer (bắt buộc)",
      snippet: "680",
      documentation: "Chiều rộng cửa sổ mặc định (240 đến 1600).",
    },
    {
      key: "height",
      detail: "integer (bắt buộc)",
      snippet: "560",
      documentation: "Chiều cao cửa sổ mặc định (200 đến 1200).",
    },
    {
      key: "minWidth",
      detail: "integer (bắt buộc)",
      snippet: "360",
      documentation: "Chiều rộng tối thiểu của cửa sổ (200 đến 1600).",
    },
    {
      key: "minHeight",
      detail: "integer (bắt buộc)",
      snippet: "300",
      documentation: "Chiều cao tối thiểu của cửa sổ (160 đến 1200).",
    },
  ],
  terminal: [
    {
      key: "commands",
      detail: "string[] (bắt buộc)",
      snippet: '["mycmd"]',
      documentation: "Danh sách tên lệnh Terminal không trùng nhau (1 đến 16 lệnh).",
    },
  ],
  integrity: [
    {
      key: "sha256",
      detail: "string (bắt buộc)",
      snippet: '""',
      documentation: "Chuỗi băm SHA-256 gồm 64 ký tự thập lục phân chữ thường.",
    },
  ],
  "fileAssociations[]": [
    {
      key: "extensions",
      detail: "string[] (bắt buộc)",
      snippet: '["txt"]',
      documentation: "Danh sách phần mở rộng tệp được hỗ trợ (ví dụ: txt, md, text/*, *).",
    },
    {
      key: "label",
      detail: "string",
      snippet: '"Mở tệp"',
      documentation: "Nhãn hiển thị trong menu mở tệp (tối đa 64 ký tự).",
    },
    {
      key: "role",
      detail: '"editor" | "viewer"',
      snippet: '"editor"',
      documentation: "Vai trò xử lý tệp: trình chỉnh sửa hoặc trình xem.",
    },
  ],
  "intents[]": [
    {
      key: "action",
      detail: "string (bắt buộc)",
      snippet: '"text.edit"',
      documentation: "Tên hành động theo dạng nhóm.hànhđộng (chữ thường, ví dụ: text.edit).",
    },
    {
      key: "label",
      detail: "string",
      snippet: '"Xử lý hành động"',
      documentation: "Nhãn hiển thị cho người dùng (tối đa 64 ký tự).",
    },
  ],
  "backgroundServices[]": [
    {
      key: "id",
      detail: "string (bắt buộc)",
      snippet: '"sync"',
      documentation: "Mã định danh dịch vụ nền (duy nhất trong ứng dụng).",
    },
    {
      key: "name",
      detail: "string (bắt buộc)",
      snippet: '"Đồng bộ nền"',
      documentation: "Tên hiển thị trong mục Cài đặt.",
    },
    {
      key: "description",
      detail: "string",
      snippet: '"Đồng bộ dữ liệu phụ sau khi khởi động"',
      documentation: "Mô tả ngắn mục đích của dịch vụ nền.",
    },
    {
      key: "entry",
      detail: "string (bắt buộc)",
      snippet: '"services/sync.atl"',
      documentation: "Đường dẫn tệp nguồn (.atl cho Autolang, .js cho QuickJS) bên trong thư mục ứng dụng.",
    },
    {
      key: "mode",
      detail: '"once" | "interval"',
      snippet: '"once"',
      documentation: "Chế độ chạy: một lần rồi tự dừng (once) hoặc định kỳ theo intervalMinutes (interval).",
    },
    {
      key: "intervalMinutes",
      detail: "number (1–1440)",
      snippet: "15",
      documentation: "Chu kỳ lặp theo phút (bắt buộc khi mode là interval).",
    },
    {
      key: "enabledByDefault",
      detail: "boolean",
      snippet: "true",
      documentation: "Bật hay tắt khởi động cùng mặc định (mặc định là true).",
    },
  ],
};

const BOOLEAN_VALUE_PATHS = new Set([
  "multiInstance",
  "keepAlive",
  "supportsMobile",
  "permissions.ui",
  "permissions.notifications",
  "permissions.fs.read",
  "permissions.fs.write",
  "permissions.cloud.read",
  "permissions.cloud.write",
  "permissions.cloud.readShared",
  "permissions.ai",
  "permissions.scheduler",
]);

const ENUM_VALUE_SPECS: Record<string, ReadonlyArray<{ value: string; detail: string; doc: string }>> = {
  engine: [
    {
      value: "autolang",
      detail: "EngineId",
      doc: "Bộ máy Autolang dùng cho ứng dụng giao diện hoặc dòng lệnh trong môi trường cách ly.",
    },
    {
      value: "quickjs",
      detail: "EngineId",
      doc: "Bộ máy QuickJS dùng cho ứng dụng JavaScript trong môi trường cách ly.",
    },
  ],
  mode: [
    { value: "gui", detail: "Chế độ chạy", doc: "Ứng dụng giao diện cửa sổ tiêu chuẩn." },
    { value: "cli", detail: "Chế độ chạy", doc: "Ứng dụng dòng lệnh chạy qua Terminal." },
    { value: "hybrid", detail: "Chế độ chạy", doc: "Ứng dụng hỗ trợ cả giao diện cửa sổ và lệnh Terminal." },
  ],
  icon: APP_ICONS.map((name) => ({
    value: name,
    detail: "AppIcon",
    doc: `Biểu tượng hệ thống "${name}".`,
  })),
  "fileAssociations[].role": [
    { value: "editor", detail: "Vai trò tệp", doc: "Ứng dụng có thể chỉnh sửa và lưu tệp." },
    { value: "viewer", detail: "Vai trò tệp", doc: "Ứng dụng chỉ dùng để xem tệp." },
  ],
};

type Frame =
  | {
      kind: "object";
      key: string | null;
      expect: "key" | "colon" | "value" | "comma";
      currentKey: string | null;
      usedKeys: Set<string>;
    }
  | {
      kind: "array";
      key: string | null;
      expect: "value" | "comma";
    };

interface JsonCursorContext {
  pathPattern: string;
  position: "key" | "value" | "none";
  insideString: boolean;
  prefix: string;
  usedKeys: Set<string>;
  hasColonAfterString: boolean;
  hasClosingQuote: boolean;
}

function buildPathPattern(stack: readonly Frame[], leafKey?: string | null): string {
  const parts: string[] = [];
  for (let i = 0; i < stack.length; i += 1) {
    const frame = stack[i];
    if (frame.kind === "object") {
      if (frame.key !== null) parts.push(frame.key);
    } else if (frame.kind === "array") {
      if (frame.key !== null) parts.push(frame.key);
      parts.push("[]");
    }
  }
  if (leafKey) parts.push(leafKey);
  return parts.join(".").replace(/\.\[\]/g, "[]");
}

function skipWhitespace(text: string, index: number): number {
  let i = index;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

function analyzeCursorContext(text: string, cursorOffset: number): JsonCursorContext {
  const end = Math.max(0, Math.min(cursorOffset, text.length));
  const stack: Frame[] = [];
  let i = 0;
  let insideString = false;
  let prefix = "";
  let stringRole: "key" | "value" | "none" = "none";

  while (i < end) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    const top = stack[stack.length - 1];

    if (ch === '"') {
      let j = i + 1;
      let val = "";
      let closed = false;
      while (j < end) {
        const sc = text[j];
        if (sc === "\\" && j + 1 < end) {
          val += text[j + 1];
          j += 2;
          continue;
        }
        if (sc === '"') {
          closed = true;
          break;
        }
        val += sc;
        j += 1;
      }

      if (!closed) {
        insideString = true;
        prefix = val;
        if (top?.kind === "object" && (top.expect === "key" || top.expect === "comma")) {
          stringRole = "key";
        } else if (top && top.expect === "value") {
          stringRole = "value";
        } else {
          stringRole = "none";
        }
        i = end;
        break;
      }

      if (top?.kind === "object") {
        if (top.expect === "key" || top.expect === "comma") {
          top.currentKey = val;
          top.expect = "colon";
        } else if (top.expect === "value") {
          if (top.currentKey !== null) top.usedKeys.add(top.currentKey);
          top.currentKey = null;
          top.expect = "comma";
        }
      } else if (top?.kind === "array") {
        top.expect = "comma";
      }
      i = j + 1;
      continue;
    }

    if (ch === "{") {
      const parentKey = top?.kind === "object" && top.expect === "value" ? top.currentKey : null;
      if (top?.kind === "object" && top.expect === "value") {
        if (top.currentKey !== null) top.usedKeys.add(top.currentKey);
        top.currentKey = null;
        top.expect = "comma";
      } else if (top?.kind === "array") {
        top.expect = "comma";
      }
      stack.push({
        kind: "object",
        key: parentKey,
        expect: "key",
        currentKey: null,
        usedKeys: new Set<string>(),
      });
      i += 1;
      continue;
    }

    if (ch === "}") {
      if (stack.length > 0 && stack[stack.length - 1].kind === "object") {
        stack.pop();
      }
      i += 1;
      continue;
    }

    if (ch === "[") {
      const parentKey = top?.kind === "object" && top.expect === "value" ? top.currentKey : null;
      if (top?.kind === "object" && top.expect === "value") {
        if (top.currentKey !== null) top.usedKeys.add(top.currentKey);
        top.currentKey = null;
        top.expect = "comma";
      } else if (top?.kind === "array") {
        top.expect = "comma";
      }
      stack.push({
        kind: "array",
        key: parentKey,
        expect: "value",
      });
      i += 1;
      continue;
    }

    if (ch === "]") {
      if (stack.length > 0 && stack[stack.length - 1].kind === "array") {
        stack.pop();
      }
      i += 1;
      continue;
    }

    if (ch === ":") {
      if (top?.kind === "object") {
        top.expect = "value";
      }
      i += 1;
      continue;
    }

    if (ch === ",") {
      if (top?.kind === "object") {
        top.currentKey = null;
        top.expect = "key";
      } else if (top?.kind === "array") {
        top.expect = "value";
      }
      i += 1;
      continue;
    }

    // Read bare primitive token (number, boolean, null, or unfinished identifier)
    let j = i;
    while (j < end && !/[\s,:{}\[\]"]/.test(text[j])) j += 1;
    const token = text.slice(i, j);
    if (j === end && !insideString) {
      prefix = token;
      if (top?.kind === "object" && top.expect === "value") {
        stringRole = "value";
      } else if (top?.kind === "array" && top.expect === "value") {
        stringRole = "value";
      } else if (top?.kind === "object" && top.expect === "key") {
        stringRole = "key";
      }
      break;
    }
    if (top?.kind === "object" && top.expect === "value") {
      if (top.currentKey !== null) top.usedKeys.add(top.currentKey);
      top.currentKey = null;
      top.expect = "comma";
    } else if (top?.kind === "array") {
      top.expect = "comma";
    }
    i = j > i ? j : i + 1;
  }

  const top = stack[stack.length - 1];
  if (!top) {
    return {
      pathPattern: "",
      position: "none",
      insideString,
      prefix,
      usedKeys: new Set<string>(),
      hasColonAfterString: false,
      hasClosingQuote: false,
    };
  }

  let hasClosingQuote = false;
  let hasColonAfterString = false;
  if (insideString) {
    const closeIdx = text.indexOf('"', end);
    if (closeIdx !== -1 && !text.slice(end, closeIdx).includes("\n")) {
      hasClosingQuote = true;
      const afterQuote = skipWhitespace(text, closeIdx + 1);
      hasColonAfterString = text[afterQuote] === ":";
    }
  }

  const position: "key" | "value" | "none" =
    stringRole !== "none"
      ? stringRole
      : top.kind === "object"
        ? top.expect === "key"
          ? "key"
          : top.expect === "value"
            ? "value"
            : "none"
        : top.expect === "value"
          ? "value"
          : "none";

  const leafKey = position === "value" && top.kind === "object" ? top.currentKey : null;
  const pathPattern = buildPathPattern(stack, leafKey);

  return {
    pathPattern,
    position,
    insideString,
    prefix,
    usedKeys: top.kind === "object" ? top.usedKeys : new Set<string>(),
    hasColonAfterString,
    hasClosingQuote,
  };
}

function normalizeProjectFile(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

function matchesPrefix(candidate: string, prefix: string): boolean {
  if (!prefix) return true;
  return candidate.toLowerCase().includes(prefix.toLowerCase());
}

function formatKeyInsertText(spec: ManifestKeySpec, ctx: JsonCursorContext): string {
  if (ctx.insideString) {
    if (ctx.hasColonAfterString) return spec.key;
    if (ctx.hasClosingQuote) return spec.key;
    return `${spec.key}": ${spec.snippet}`;
  }
  return `"${spec.key}": ${spec.snippet}`;
}

function formatStringValueInsertText(value: string, ctx: JsonCursorContext): string {
  if (ctx.insideString) return value;
  return `"${value}"`;
}

export function getManifestCompletions(
  text: string,
  cursorOffset: number,
  context?: ManifestCompletionContext,
): ManifestCompletionItem[] {
  const ctx = analyzeCursorContext(text, cursorOffset);
  if (ctx.position === "none") return [];

  if (ctx.position === "key") {
    const specs = ctx.pathPattern === "" ? TOP_LEVEL_KEYS : NESTED_KEYS[ctx.pathPattern];
    if (!specs) return [];
    return specs
      .filter((spec) => !ctx.usedKeys.has(spec.key) && matchesPrefix(spec.key, ctx.prefix))
      .map((spec) => ({
        label: spec.key,
        insertText: formatKeyInsertText(spec, ctx),
        detail: spec.detail,
        kind: "property",
        documentation: spec.documentation,
      }));
  }

  // Value completions
  const items: ManifestCompletionItem[] = [];
  const enumOptions = ENUM_VALUE_SPECS[ctx.pathPattern];
  if (enumOptions) {
    for (const opt of enumOptions) {
      if (!matchesPrefix(opt.value, ctx.prefix)) continue;
      items.push({
        label: opt.value,
        insertText: formatStringValueInsertText(opt.value, ctx),
        detail: opt.detail,
        kind: "enum",
        documentation: opt.doc,
      });
    }
    return items;
  }

  if (BOOLEAN_VALUE_PATHS.has(ctx.pathPattern)) {
    const bools: ReadonlyArray<{ value: string; doc: string }> = [
      { value: "true", doc: "Bật tùy chọn này." },
      { value: "false", doc: "Tắt tùy chọn này." },
    ];
    for (const b of bools) {
      if (!matchesPrefix(b.value, ctx.prefix)) continue;
      items.push({
        label: b.value,
        insertText: b.value,
        detail: "boolean",
        kind: "boolean",
        documentation: b.doc,
      });
    }
    return items;
  }

  const projectFiles = (context?.projectFiles ?? []).map(normalizeProjectFile).filter(Boolean);
  const uniqueFiles = [...new Set(projectFiles)];

  if (ctx.pathPattern === "entry" || ctx.pathPattern === "modules[]") {
    const candidates = uniqueFiles
      .filter((f) => /\.(atl|js)$/i.test(f))
      .sort((a, b) => {
        const aAtl = a.toLowerCase().endsWith(".atl") ? 0 : 1;
        const bAtl = b.toLowerCase().endsWith(".atl") ? 0 : 1;
        if (aAtl !== bAtl) return aAtl - bAtl;
        return a.localeCompare(b);
      });
    for (const file of candidates) {
      if (!matchesPrefix(file, ctx.prefix)) continue;
      items.push({
        label: file,
        insertText: formatStringValueInsertText(file, ctx),
        detail: ctx.pathPattern === "entry" ? "Tệp khởi chạy" : "Tệp module",
        kind: "file",
        documentation: `Tệp mã nguồn trong dự án: ${file}.`,
      });
    }
    return items;
  }

  if (ctx.pathPattern === "tests[]") {
    const candidates = uniqueFiles
      .filter((f) => f.toLowerCase().endsWith(".json") && f.toLowerCase() !== "manifest.json")
      .sort((a, b) => {
        const aInTests = a.toLowerCase().startsWith("tests/") ? 0 : 1;
        const bInTests = b.toLowerCase().startsWith("tests/") ? 0 : 1;
        if (aInTests !== bInTests) return aInTests - bInTests;
        return a.localeCompare(b);
      });
    for (const file of candidates) {
      if (!matchesPrefix(file, ctx.prefix)) continue;
      items.push({
        label: file,
        insertText: formatStringValueInsertText(file, ctx),
        detail: "Tệp kiểm thử JSON",
        kind: "file",
        documentation: `Kịch bản kiểm thử JSON trong dự án: ${file}.`,
      });
    }
    return items;
  }

  if (ctx.pathPattern === "permissions.fs.paths[]") {
    const suggestions = [
      { value: "**", doc: "Cho phép truy cập toàn bộ đường dẫn trong phạm vi ứng dụng." },
      { value: "~/Documents", doc: "Thư mục tài liệu người dùng." },
      { value: "~/Apps", doc: "Thư mục chứa các ứng dụng người dùng." },
    ];
    for (const s of suggestions) {
      if (!matchesPrefix(s.value, ctx.prefix)) continue;
      items.push({
        label: s.value,
        insertText: formatStringValueInsertText(s.value, ctx),
        detail: "Mẫu đường dẫn",
        kind: "value",
        documentation: s.doc,
      });
    }
    return items;
  }

  return items;
}

function offsetToLineColumn(text: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i += 1) {
    if (text[i] === "\n") {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}

function indexJsonLocations(text: string): Map<string, number> {
  const locations = new Map<string, number>();
  let i = 0;
  const n = text.length;

  const skipWs = () => {
    while (i < n && /\s/.test(text[i])) i += 1;
  };

  const readString = (): { value: string; start: number } => {
    const start = i;
    i += 1; // opening quote
    let value = "";
    while (i < n) {
      const ch = text[i];
      if (ch === "\\" && i + 1 < n) {
        value += text[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        break;
      }
      value += ch;
      i += 1;
    }
    return { value, start };
  };

  const walk = (path: string) => {
    skipWs();
    if (i >= n) return;
    const ch = text[i];
    if (ch === "{") {
      const objStart = i;
      if (path) locations.set(path, objStart);
      i += 1;
      skipWs();
      if (text[i] === "}") {
        i += 1;
        return;
      }
      while (i < n) {
        skipWs();
        if (text[i] !== '"') break;
        const keyToken = readString();
        const childPath = path ? `${path}.${keyToken.value}` : keyToken.value;
        locations.set(childPath, keyToken.start);
        skipWs();
        if (text[i] === ":") i += 1;
        walk(childPath);
        skipWs();
        if (text[i] === ",") {
          i += 1;
          continue;
        }
        if (text[i] === "}") {
          i += 1;
          break;
        }
        break;
      }
      return;
    }
    if (ch === "[") {
      const arrStart = i;
      if (path) locations.set(path, arrStart);
      i += 1;
      skipWs();
      if (text[i] === "]") {
        i += 1;
        return;
      }
      let idx = 0;
      while (i < n) {
        skipWs();
        const elemPath = path ? `${path}.${idx}` : String(idx);
        locations.set(elemPath, i);
        walk(elemPath);
        idx += 1;
        skipWs();
        if (text[i] === ",") {
          i += 1;
          continue;
        }
        if (text[i] === "]") {
          i += 1;
          break;
        }
        break;
      }
      return;
    }
    if (ch === '"') {
      const str = readString();
      if (path && !locations.has(path)) locations.set(path, str.start);
      return;
    }
    const primStart = i;
    while (i < n && !/[\s,}\]]/.test(text[i])) i += 1;
    if (path && !locations.has(path)) locations.set(path, primStart);
  };

  walk("");
  return locations;
}

function locatePath(
  text: string,
  locations: Map<string, number>,
  pathSegments: ReadonlyArray<string | number>,
): { line: number; column: number } {
  for (let len = pathSegments.length; len >= 1; len -= 1) {
    const key = pathSegments.slice(0, len).join(".");
    const found = locations.get(key);
    if (found !== undefined) {
      return offsetToLineColumn(text, found);
    }
  }
  return { line: 1, column: 1 };
}

function translateIssueMessage(
  pathLabel: string,
  issue: { code: string; message: string; keys?: string[] },
): string {
  const target = pathLabel ? `trường "${pathLabel}"` : "gốc manifest.json";
  if (issue.code === "unrecognized_keys" && issue.keys && issue.keys.length > 0) {
    return `Trường không được hỗ trợ trong manifest.json: ${issue.keys.map((k) => `"${k}"`).join(", ")}.`;
  }
  switch (issue.message) {
    case "lowercase slug required":
      return `Giá trị ${target} phải là chữ thường, số hoặc dấu gạch ngang (2-64 ký tự).`;
    case "terminal.commands is required":
      return 'Ứng dụng chế độ "cli" hoặc "hybrid" bắt buộc khai báo terminal.commands.';
    case "terminal commands require a sandbox CLI or hybrid app":
      return 'Chỉ ứng dụng chế độ "cli" hoặc "hybrid" mới được khai báo terminal.commands.';
    case "duplicate terminal command":
      return "Danh sách terminal.commands không được chứa lệnh trùng nhau.";
    case "invalid file extension":
      return `Phần mở rộng tệp tại ${target} không hợp lệ.`;
    case "invalid intent action":
      return `Tên hành động tại ${target} không hợp lệ (ví dụ hợp lệ: text.edit).`;
    default:
      break;
  }
  if (/[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/i.test(issue.message)) {
    return issue.message;
  }
  if (issue.code === "invalid_type") {
    return `Kiểu dữ liệu không hợp lệ tại ${target}: ${issue.message}.`;
  }
  if (issue.code === "invalid_value") {
    return `Giá trị không hợp lệ tại ${target}: ${issue.message}.`;
  }
  if (issue.code === "too_small") {
    return `Giá trị tại ${target} quá nhỏ hoặc thiếu phần tử: ${issue.message}.`;
  }
  if (issue.code === "too_big") {
    return `Giá trị tại ${target} vượt quá giới hạn cho phép: ${issue.message}.`;
  }
  return `Cấu hình không hợp lệ tại ${target}: ${issue.message}.`;
}

function estimateJsonErrorOffset(text: string): number {
  let i = 0;
  const n = text.length;

  const skipWs = () => {
    while (i < n && /\s/.test(text[i])) i += 1;
  };

  const scanString = (): boolean => {
    if (text[i] !== '"') return false;
    i += 1;
    while (i < n) {
      const ch = text[i];
      if (ch === "\\") {
        if (i + 1 >= n) return false;
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        return true;
      }
      if (ch === "\n" || ch === "\r") return false;
      i += 1;
    }
    return false;
  };

  const scanValue = (): boolean => {
    skipWs();
    if (i >= n) return false;
    const ch = text[i];
    if (ch === "{") {
      i += 1;
      skipWs();
      if (text[i] === "}") {
        i += 1;
        return true;
      }
      while (i < n) {
        skipWs();
        if (text[i] !== '"') return false;
        if (!scanString()) return false;
        skipWs();
        if (text[i] !== ":") return false;
        i += 1;
        if (!scanValue()) return false;
        skipWs();
        if (text[i] === ",") {
          i += 1;
          continue;
        }
        if (text[i] === "}") {
          i += 1;
          return true;
        }
        return false;
      }
      return false;
    }
    if (ch === "[") {
      i += 1;
      skipWs();
      if (text[i] === "]") {
        i += 1;
        return true;
      }
      while (i < n) {
        if (!scanValue()) return false;
        skipWs();
        if (text[i] === ",") {
          i += 1;
          continue;
        }
        if (text[i] === "]") {
          i += 1;
          return true;
        }
        return false;
      }
      return false;
    }
    if (ch === '"') return scanString();
    if (text.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (text.startsWith("false", i)) {
      i += 5;
      return true;
    }
    if (text.startsWith("null", i)) {
      i += 4;
      return true;
    }
    const numMatch = text.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (numMatch) {
      i += numMatch[0].length;
      return true;
    }
    return false;
  };

  if (!scanValue()) return i;
  skipWs();
  return i;
}

function parseJsonSyntaxErrorLocation(text: string, message: string): { line: number; column: number } {
  const lineColMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColMatch) {
    return {
      line: Math.max(1, Number(lineColMatch[1])),
      column: Math.max(1, Number(lineColMatch[2])),
    };
  }
  const posMatch = message.match(/position\s+(\d+)/i);
  if (posMatch) {
    return offsetToLineColumn(text, Number(posMatch[1]));
  }
  return offsetToLineColumn(text, estimateJsonErrorOffset(text));
}

export function validateManifestText(text: string, projectFiles?: string[]): ProjectDiagnostic[] {
  const diagnostics: ProjectDiagnostic[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    const rawMsg = cause instanceof Error ? cause.message : String(cause);
    const loc = parseJsonSyntaxErrorLocation(text, rawMsg);
    diagnostics.push({
      id: "manifest-json-syntax",
      source: "manifest",
      code: "INVALID_JSON",
      severity: "error",
      file: "manifest.json",
      line: loc.line,
      column: loc.column,
      message: `Lỗi cú pháp JSON: ${rawMsg}`,
    });
    return diagnostics;
  }

  const locations = indexJsonLocations(text);
  const result = toolManifestSchema.safeParse(parsed);

  if (!result.success) {
    result.error.issues.forEach((issue, idx) => {
      const pathSegments = issue.path.filter(
        (seg): seg is string | number => typeof seg === "string" || typeof seg === "number",
      );
      const rawIssue = issue as { code: string; message: string; keys?: string[] };
      let locSegments = pathSegments;
      if (rawIssue.code === "unrecognized_keys" && rawIssue.keys && rawIssue.keys.length > 0) {
        locSegments = [...pathSegments, rawIssue.keys[0]];
      }
      const loc = locatePath(text, locations, locSegments);
      const pathLabel = pathSegments.join(".");
      diagnostics.push({
        id: `manifest-schema-${idx}-${pathLabel || "root"}`,
        source: "manifest",
        code: rawIssue.code.toUpperCase(),
        severity: "error",
        file: "manifest.json",
        line: loc.line,
        column: loc.column,
        message: translateIssueMessage(pathLabel, rawIssue),
      });
    });
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const rawObj = parsed as Record<string, unknown>;
    if (typeof rawObj.icon === "string" && rawObj.icon.length > 0 && !isAppIcon(rawObj.icon)) {
      const loc = locatePath(text, locations, ["icon"]);
      diagnostics.push({
        id: "manifest-unknown-icon",
        source: "manifest",
        code: "UNKNOWN_ICON",
        severity: "warn",
        file: "manifest.json",
        line: loc.line,
        column: loc.column,
        message: `Biểu tượng "${rawObj.icon}" không tồn tại. Giá trị hợp lệ: ${APP_ICONS.join(", ")}.`,
      });
    }

    if (projectFiles !== undefined) {
      const fileSet = new Set(projectFiles.map(normalizeProjectFile));
      const engine = typeof rawObj.engine === "string" ? rawObj.engine : undefined;
      const declaredEntry =
        typeof rawObj.entry === "string" && rawObj.entry.trim().length > 0
          ? normalizeProjectFile(rawObj.entry.trim())
          : engine === "autolang"
            ? "main.atl"
            : engine === "quickjs"
              ? "main.js"
              : undefined;

      if (declaredEntry && !fileSet.has(declaredEntry)) {
        const loc = locatePath(text, locations, ["entry"]);
        diagnostics.push({
          id: "manifest-missing-entry",
          source: "manifest",
          code: "MISSING_ENTRY",
          severity: "warn",
          file: "manifest.json",
          line: loc.line,
          column: loc.column,
          message: `Không tìm thấy tệp khởi chạy "${declaredEntry}" trong dự án.`,
        });
      }

      if (Array.isArray(rawObj.modules)) {
        rawObj.modules.forEach((mod, idx) => {
          if (typeof mod !== "string") return;
          const normalized = normalizeProjectFile(mod);
          if (!fileSet.has(normalized)) {
            const loc = locatePath(text, locations, ["modules", idx]);
            diagnostics.push({
              id: `manifest-missing-module-${idx}`,
              source: "manifest",
              code: "MISSING_MODULE",
              severity: "warn",
              file: "manifest.json",
              line: loc.line,
              column: loc.column,
              message: `Không tìm thấy tệp module "${normalized}" trong dự án.`,
            });
          }
        });
      }

      if (Array.isArray(rawObj.tests)) {
        rawObj.tests.forEach((testFile, idx) => {
          if (typeof testFile !== "string") return;
          const normalized = normalizeProjectFile(testFile);
          if (!fileSet.has(normalized)) {
            const loc = locatePath(text, locations, ["tests", idx]);
            diagnostics.push({
              id: `manifest-missing-test-${idx}`,
              source: "manifest",
              code: "MISSING_TEST",
              severity: "warn",
              file: "manifest.json",
              line: loc.line,
              column: loc.column,
              message: `Không tìm thấy tệp kiểm thử "${normalized}" trong dự án.`,
            });
          }
        });
      }
    }
  }

  return diagnostics;
}
