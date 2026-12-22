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

## 5. Nâng cấp Language Intelligence trên Autolang `0.0.37`

- Đã bổ sung phát hiện khả năng động (`LanguageServiceCapabilities` / `detectLanguageServiceCapabilities`) trong [autolang-check.ts](file:///D:/code/webos/src/apps/native/studio/autolang-check.ts) và tích hợp phiên phân tích (`analyzeProject` / `disposeAnalysis`).
- Đã tách vòng đời yêu cầu theo từng loại tác vụ (`symbols`, `hover`, `scope`, `completion`, `signature`, `definition`, `references`, `rename`) qua [language-request-manager.ts](file:///D:/code/webos/src/apps/native/studio/language-request-manager.ts), tự động tăng `sourceRev` khi sửa mã hoặc đổi tab và hủy sạch khi unmount.
- Đã chuẩn hóa đường dẫn ảo đầy đủ (`resolveVirtualProjectPath`) cho các tệp trùng tên ở thư mục khác nhau (`models/user.atl`, `services/user.atl`, `components/user.atl`) và sửa `use-studio-compiler.ts` không còn rút gọn về `basename`.
- Đã tích hợp bảng **Cấu trúc** (Symbol Outline) tại [StudioOutline.tsx](file:///D:/code/webos/src/apps/native/studio/components/StudioOutline.tsx), thanh breadcrumb theo caret, Signature Help ưu tiên compiler metadata (`Tham số X/Y`, `Overload`), và nâng cấp Autocomplete, Hover, Go to Definition (F12), Find References (Shift+F12), Rename Symbol (F2) kèm kiểm tra chồng lấn edit và lưu lịch sử cục bộ trước khi áp dụng.
- Giữ fallback Language Service hiện có khi compiler trả về null hoặc chưa cung cấp thông tin cho một vị trí cụ thể.

## 6. Giới hạn và hạng mục chưa xác minh trực tiếp

- Phía Golang Server đã nâng cấp lên `v0.0.4` (`go mod verify` và `go test ./...` PASS).
- Chưa chạy kiểm thử trình duyệt thực tế (Playwright/Chromium) và chưa đo benchmark P50/P95 trên trình duyệt trong phiên làm việc này.
