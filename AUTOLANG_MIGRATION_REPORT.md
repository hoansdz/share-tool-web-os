# Báo cáo nâng cấp Autolang (`0.0.37` / Golang `v0.0.4`)

## 1. Phiên bản dependency thực tế

| Package | Trước | Sau | Trạng thái |
| --- | --- | --- | --- |
| `autolang-compiler` (NPM/WASM) | `0.0.36` | `0.0.37` (exact) | Đã nâng cấp, cài đặt và xác minh test |
| `github.com/hoansdz/autolang-compiler` (Golang) | `v0.0.3` | `v0.0.4` | Đã nâng cấp, xác minh `go mod verify` và `go test ./...` |

Không có đường dẫn `replace` cục bộ, không dùng pseudo-version. `ADiagnosticSeverity` trong `0.0.37` chuẩn hóa thành `"error" | "warning" | "info" | "hint"` (đã cập nhật `autolang-check.ts`).

## 2. Ma trận khả năng thực tế

| Capability | Core / NPM `0.0.37` | WebOS Worker | Editor UI |
| --- | --- | --- | --- |
| Diagnostics | Có (`getDiagnostics`) | Có | Có (Problems Panel + underline) |
| Runtime Exception | Có (`getException`, `stackTrace.col`) | Có | Có |
| Symbol Metadata & Range | Có (`analyzeProject`, `range`, `selectionRange`) | Có | Có (Outline + Breadcrumbs) |
| Type Resolution | Có (`getTypeAtPosition`, `typeOf`) | Có | Có (Hover) |
| Scope Completion | Có (`getCompletions`, `scopeAt`) | Có | Có (Autocomplete) |
| Signature Help | Có (`getSignatureHelp`) | Có | Có (Signature popup) |
| Go to Definition | Có (`getDefinitionAtPosition`) | Có | Có (F12 / Ctrl+Click) |
| Find References | Có (`findReferences`) | Có | Có (Shift+F12) |
| Rename Symbol | Có (`prepareRename`, `getRenameEdits`) | Có | Có (F2, kiểm tra chồng lấn edit) |
| Analysis Session | Có (`analyzeProject`, `disposeAnalysis`) | Có | Tự dọn khi đổi/đóng project |

## 2. Các API mới đã tích hợp

### NPM / WASM (`0.0.36`)
- `compiler.getDiagnostics()` / `compiler.clearDiagnostics()` trong [autolang-check.ts](file:///D:/code/webos/src/apps/native/studio/autolang-check.ts) và [AutolangEngineAdapter.ts](file:///D:/code/webos/src/runtime/worker/engine/autolang/AutolangEngineAdapter.ts).
- `compiler.getException()` bảo toàn đầy đủ `type`, `code`, `file`, `line`, `col`, `stackTrace` qua `RunError.exception` tới `shell-store.ts` và App Studio.
- Chuyển đổi vùng nguồn Unicode code point sang UTF-16 tại [source-range.ts](file:///D:/code/webos/src/apps/native/studio/source-range.ts).

### Golang (`v0.0.3`)
- `compiler.ClearDiagnostics()`, `compiler.GetDiagnostics()` và `compiler.GetExceptionInfo()` trong [runner.go](file:///D:/code/webos/server/internal/executor/runner.go).
- Mở rộng `ExecutionResult` với `diagnostics` và `exception` (đều `omitempty` để giữ tương thích ngược) trong [protocol.go](file:///D:/code/webos/server/internal/executor/protocol.go).
- Bổ sung `OsTask.now(): Int` (Unix ms UTC) và `OsTask.iso(): String` (RFC3339) trên cả JS/TS SDK (`os-task.ts`) và Go executor (`runner.go`).

## 3. Kết quả kiểm chứng workaround cũ trên `autolang-compiler@0.0.36`

| Workaround cũ | Kết quả thực tế trên `0.0.36` | Quyết định |
| --- | --- | --- |
| Tái tạo object sau `Json.decodeArrayFromString<T>` | PASS trực tiếp (`"1:Xin chao:true"`) với cả `@json` và không có `@json` | Loại bỏ khỏi tài liệu & `IncidentManager.atl` |
| Duyệt `Array<Class>` bắt buộc bằng `while` | PASS với `for (x in arr)` (`"ab"`) | Loại bỏ khỏi quy tắc bắt buộc; chỉ dùng `while` khi cần chỉ số |
| Gán `Json.encodeToString()` vào biến trung gian | PASS khi truyền trực tiếp vào hàm | Loại bỏ khỏi quy tắc bắt buộc |
| Gán property vào biến `val` trước khi truyền hàm | PASS khi truyền trực tiếp `it.title` | Loại bỏ khỏi quy tắc bắt buộc |
| Higher-order function / trailing lambda | PASS (`apply(5) { n -> n * 3 } => "15"`) | Cập nhật hướng dẫn AI |
| Clone native DTO (`FsEntry`, `GrepHit`, `SearchPage`, `ReplaceResult`) | Chưa kiểm chứng hết boundary native | Giữ tạm trong `autolang-os-api.ts` để đảm bảo an toàn |

## 4. Kết quả kiểm thử sau nâng cấp

- `npm run typecheck`: PASS (`tsc --noEmit`).
- `npm run test:autolang`: PASS 9/9 test files, 83 passed | 1 skipped (live signed-in test).
- `npx vitest run src/apps/native/studio/source-range.test.ts`: PASS 5/5.
- `npm run check:bundles`: PASS.
- `go test ./...` (trong `server/`): PASS toàn bộ package (bao gồm `internal/executor` 149.4s và `internal/worker`).

## 5. Giới hạn còn tồn tại

- `ScriptSymbols` chưa trả về source span vị trí khai báo từng symbol (chờ `0.0.37`).
- Runtime stack frame chưa cung cấp số cột (`col`).
- `AutolangNativeFunc` trong `dist/index.d.ts` của `0.0.36` vẫn khai báo tham số đầu `thisArg` (khác runtime top-level thực tế); giữ kiểu handler hiện hành trong adapter.
