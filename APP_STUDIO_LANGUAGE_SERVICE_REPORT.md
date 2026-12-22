# Báo cáo App Studio Language Intelligence

## 1. Structured Compiler Diagnostics

- Đã tích hợp `compiler.getDiagnostics()` / `compiler.clearDiagnostics()` trong [autolang-check.ts](file:///D:/code/webos/src/apps/native/studio/autolang-check.ts).
- Chuẩn hóa `ProjectDiagnostic` trong [templates.ts](file:///D:/code/webos/src/apps/native/studio/templates.ts) bổ sung `source`, `code`, `severity: "error" | "warn" | "info"`, `endLine`, `endColumn`.
- Giữ `parseAutolangCompilerMessage()` làm fallback cho trường hợp lỗi legacy hoặc host/SDK không trả diagnostic có cấu trúc.

## 2. Chuyển đổi vùng nguồn (Source Range Conversion)

- Module [source-range.ts](file:///D:/code/webos/src/apps/native/studio/source-range.ts) chuyển đổi hai chiều giữa:
  - Autolang compiler: `line` (1-based), `col` (1-based, Unicode code point), `endLine`/`endCol` (exclusive).
  - Editor JavaScript: UTF-16 code unit offset (0-based).
- Bộ test [source-range.test.ts](file:///D:/code/webos/src/apps/native/studio/source-range.test.ts) xác minh ASCII, tiếng Việt (BMP), emoji (surrogate pair), tab, LF, CRLF, dòng trống, biểu thức nhiều dòng, thiếu vị trí kết thúc và vị trí ngoài biên.

## 3. Runtime Exception & Call Stack

- `AutolangEngineAdapter.ts` đọc `compiler.getException()` và truyền đầy đủ `message`, `code`, `type`, `file`, `line`, `col`, `stackTrace` vào `RunResult.error.exception`.
- `shell-store.ts` lưu `exception` theo từng `InstanceRecord` (tự xóa khi `booting` hoặc không còn lỗi).
- `StudioBottomPanel.tsx` nâng cấp tab Vấn đề:
  - Bộ lọc mức độ (`Tất cả`, `Lỗi`, `Cảnh báo`).
  - Hiển thị `code` chẩn đoán và nút sao chép thông báo.
  - Khối `Runtime Exception` và `Call Stack` phân biệt `Native` frame với user-code frame, nhấn vào user-code frame để mở đúng tệp và dòng, kèm nút sao chép stack trace.

## 4. Background Compiler Worker

- Tiếp tục thực thi trên Web Worker riêng (`autolang-check.worker.ts`) và giữ duy nhất yêu cầu mới nhất đang chờ (bỏ qua kết quả lỗi thời).
- Debounce trong `use-studio-compiler.ts` được tăng từ `350 ms` lên `500 ms` để tránh biên dịch dày đặc khi đang gõ.
- Tái sử dụng compiler instance khi danh sách module và client scheduler SDK không đổi, gọi `clearDiagnostics()` trước mỗi lần kiểm tra.

## 5. Tính năng đang chờ Autolang `0.0.37`

- Go to Definition / Find All References / Rename Symbol chính xác từ compiler AST (chờ declaration span trong `ScriptSymbols`).
- Semantic highlighting token stream.
- `typeOf()` đầy đủ tại mọi vị trí sử dụng biểu thức.
- Số cột (`col`) trên stack frame runtime.
