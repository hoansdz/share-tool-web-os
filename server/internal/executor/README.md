# `server/internal/executor/` — Thực thi kịch bản Autolang cô lập

Gói này chạy kịch bản Autolang qua CGO trong tiến trình con có môi trường giới hạn và giao tiếp RPC hai chiều với tiến trình cha.

## Nội dung

- `protocol.go`: Giao thức truyền thông `ExecutionRequest` và sự kiện JSONL (`log`, `progress`, `checkpoint`, `result`).
- `runner.go`: Tích hợp `github.com/hoansdz/autolang-compiler` (`v0.0.9`) qua CGO, đăng ký `OsTask`, `OsCache`, `OsTemp`, `OsCloud`, `sharedModules` và `serverModules` (`schedule/libs/*`) không trùng tên khi dùng `@import` tường minh, bật bộ dọn rác (`SetEnableGC(true)`), ưu tiên `GetStructuredDiagnostics()`, đọc đầu ra bằng `TakeOutput()`, gắn `OsTask.isCancelled()` với `IsCancelled()` và thu thập `Metrics` / phân loại `TIMEOUT` / `CANCELLED` từ `GetExecutionReport()`.
- `process.go`: `ProcessExecutor` khởi chạy tiến trình con, giới hạn thời gian/hủy và xử lý RPC.
- `rpc.go`, `sdk_sources.go`: Giao thức RPC JSONL hai chiều và mã nguồn SDK phía kịch bản.
- `deps.go`: Phân tích phụ thuộc `@import(...)` để đăng ký SDK theo nhu cầu.
- `subprocess.go`, `subprocess_nocgo.go`: Điểm vào tiến trình con dùng chung cho `cmd/executor` và máy chủ; `ResolveCommand` chọn tệp executor riêng hoặc chính máy chủ.
- `*_test.go`: Bộ kiểm thử CGO, RPC, cô lập chủ sở hữu, `OsCloud`, `OsAi`, `OsNotify` và GC (`gc_test.go`).

## Cách hoạt động

- Trên Windows, `ProcessExecutor` đặt `TMP` và `TEMP` theo `os.TempDir()` để thư viện Autolang Go (`v0.0.9`) giải nén DLL nhúng; tiến trình con vẫn chỉ nhận các biến môi trường được chỉ định.
- Mọi dịch vụ `OsCache`, `OsTemp`, `OsCloud`, `OsHttp`, `OsAi`, `OsNotify` chạy qua kênh RPC JSONL với kiểm tra quyền tại tiến trình cha; không truyền khóa bí mật xuống tiến trình con.
- Thư mục tạm `OsTemp` của từng lượt chạy được xóa tự động qua `RunSpace.Destroy()` khi hoàn tất, lỗi, hết hạn hoặc bị hủy.
- `runner.go` bật bộ dọn rác (`SetEnableGC(true)`), chỉ chạy khi sắp chạm giới hạn bộ nhớ để thu hồi các đối tượng tham chiếu vòng.
- `OsAi` (`@import("os/ai")`) yêu cầu quyền `ai`; lỗi hàm native trả về ngoại lệ Autolang dạng `CODE: message`. `ProcessExecutor` truyền context giới hạn theo `timeoutSeconds` (không gồm khoảng ân hạn 5 giây) vào `handleRPC` để cuộc gọi AI đang chờ có thể bị hủy.
- `OsNotify` (`@import("os/notify")`, bắt buộc import tường minh) yêu cầu quyền `notify` và luôn lấy danh tính chủ sở hữu, dự án, script và lượt chạy từ `ExecutionRequest`.

## Hợp đồng và giới hạn

- Runner native yêu cầu CGO (`CGO_ENABLED=1`).
- Mọi yêu cầu host RPC bắt buộc phải có `OwnerID`. Lượt chạy thiếu `OwnerID` sẽ bị từ chối thay vì dùng chủ sở hữu mặc định.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/executor
```
