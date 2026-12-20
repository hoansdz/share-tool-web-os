# WebOS Autolang Scheduler Server (Go)

Backend Go độc lập triển khai trên Render để quản lý và cung cấp REST API cho các chương trình nền Autolang (`schedule/*.atl`).

## Cấu trúc

- `cmd/server/main.go`: Điểm khởi động máy chủ HTTP và vòng lặp khôi phục lease hết hạn.
- `openapi.json`: Đặc tả OpenAPI 3.0.3 khớp toàn bộ endpoint thực tế (`/health`, `/v1/execute`, `/v1/storage/usage`, `/v1/deployments`, `/v1/tasks`, `/v1/runs`).
- `internal/api/server.go`: Toàn bộ REST API `/v1/execute` (`start`, `last`, `lastOrStart`), `/v1/storage/usage`, `/v1/deployments`, `/v1/tasks`, `/v1/runs` và `/health`.
- `internal/api/server_test.go`: Bộ kiểm thử API, chính sách `maxTasks`/`maxConcurrent`/`onDuplicate`, phân quyền tài khoản, lease recovery và cron theo múi giờ.
- `internal/api/openapi_test.go`: Bộ kiểm thử hợp đồng API đối chiếu `openapi.json` với route thực tế, ví dụ tạo/truy xuất tác vụ đặt tên, `returnExisting`, kiểm tra trigger và thứ tự lượt chạy khi khởi chạy lại trong cùng một giây.
- `internal/store/store.go`: Lớp lưu trữ đồng bộ an toàn, thực thi hạn ngạch, kiểm tra cấu hình trigger, sắp xếp lượt chạy tất định và nhận việc nguyên tử.
- `internal/store/execute.go`: Xử lý nguyên tử `start`/`last`/`lastOrStart`, tự động cấp tên `none1`/`none2`..., hash đầu vào chuẩn hóa, lưu trữ kết quả kèm hạn 7 ngày, kiểm tra dung lượng 100 MB nguyên tử và dọn dẹp tự động.
- `internal/store/execute_test.go`: Kiểm thử đồng thời tự cấp tên, race-safety cho `lastOrStart`, quota 100 MB, hết hạn 7 ngày, dọn dẹp, phân quyền tài khoản và chính sách `autoDelete` cho tác vụ định kỳ.
- `internal/cron/cron.go`: Tính lịch chạy kế tiếp cho `immediate`, `delay`, `at`, `interval`, `cron` kèm múi giờ.
- `migrations/001_scheduler_schema.sql`: Kịch bản khởi tạo bảng PostgreSQL / Supabase (`scheduler_deployments`, `scheduler_scripts`, `scheduler_tasks`, `scheduler_runs`, `scheduler_logs`, `scheduler_task_counters`, `scheduler_results`, `scheduler_storage_usage`).

## Kiểm tra hợp đồng OpenAPI

- Tệp hợp đồng đặt tại `server/openapi.json` (OpenAPI 3.0.3).
- Bao phủ xác thực Bearer (`SCHEDULER_API_TOKEN`), riêng `GET /health` không yêu cầu xác thực.
- Phản hồi `POST /v1/tasks` trả `201` khi tạo mới và `200` khi trả về tác vụ hiện có (`onDuplicate: "returnExisting"`).
- Phản hồi `POST /v1/deployments` từ chối lịch trình có `name` rỗng (`400`), `POST /v1/tasks` từ chối loại trigger không hợp lệ hoặc cấu hình `at`/`cron` sai (`400`).

## Executor Go độc lập qua CGO (`github.com/hoansdz/autolang-compiler`)

- `cmd/executor/main.go`: Điểm vào binary độc lập `autolang-executor`, nhận `ExecutionRequest` qua `stdin` và phát sự kiện JSONL (`log`, `progress`, `checkpoint`, `result`) qua `stdout`.
- `internal/executor/protocol.go`: Giao thức truyền thông giữa Scheduler Server và tiến trình executor con.
- `internal/executor/runner.go`: Tích hợp trực tiếp `github.com/hoansdz/autolang-compiler` qua CGO, đăng ký `OsTask`, `getInput()`, `setOutput(...)`, `sharedModules`, và giới hạn opcode / bộ nhớ / timeout.
- `internal/executor/process.go`: `ProcessExecutor` khởi chạy mỗi lượt thực thi trong tiến trình OS riêng, hỗ trợ hủy/timeout bằng cách chấm dứt tiến trình con và cô lập lỗi native runtime.
- `internal/executor/executor_test.go`: Bộ kiểm thử thực thi trực tiếp qua CGO (untyped, typed `std/json`, shared module, `OsTask.fail`, lỗi biên dịch) và thực thi tiến trình con cô lập (stream sự kiện, timeout/cancel).

### Yêu cầu toolchain native

- **Windows AMD64**: Module `github.com/hoansdz/autolang-compiler` đóng gói sẵn `libs/windows_amd64/*.a` biên dịch với **MinGW-w64 UCRT** (`_Mbstatet`, `__imp_isblank`, `__imp___sys_nerr`, `__imp___sys_errlist`). Cần cài toolchain **MSYS2 UCRT64** (`mingw-w64-ucrt-x86_64-gcc`) và trỏ `CC`/`CXX` tới `ucrt64/bin/gcc.exe` khi link `cmd/executor`. Toolchain MSVCRT (`D:\mingw64\bin\gcc.exe`, `D:\msys64\mingw64\bin\gcc.exe`) sẽ gặp lỗi undefined reference cho `std::codecvt<wchar_t, char, _Mbstatet>` và `std::basic_streambuf::seekpos(std::fpos<_Mbstatet>, ...)`.
- **Linux AMD64**: Module đóng gói sẵn `libs/linux_amd64/*.a` (`libautolang_cabi.a`, `libautolang_lib.a`, `libcurl.a`). Cờ liên kết trong `cgo_bridge.go`: `-lautolang_cabi -lautolang_lib -lcurl -lstdc++ -lpthread -lm -ldl`. Khi build và chạy trên Linux AMD64 cần `CGO_ENABLED=1`, `gcc`/`g++`, `libstdc++6`, `libc6` (`lpthread`, `lm`, `ldl`) và `ca-certificates` nếu dùng HTTPS qua `libcurl`.

## Khoảng trống tích hợp executor còn lại

- Chưa nối `ProcessExecutor` vào vòng lặp worker gọi `ClaimNextQueuedRun` và chưa có vòng lặp lập lịch tự động đưa tác vụ `delay`, `at`, `interval`, `cron` tới hạn vào hàng đợi.
- Chưa kết nối lưu trữ PostgreSQL / Supabase theo `migrations/001_scheduler_schema.sql` (hiện chỉ dùng bộ nhớ trong `MemoryStore`).
- Chưa có cơ chế áp dụng kiểm tra `permissions` hoặc xác thực JSON Schema `input`/`output` ở phía Go.

## Chạy và kiểm thử

```bash
cd server
go test ./...
go build -o bin/scheduler-server ./cmd/server
```

## Triển khai trên Render

- Build command: `go build -o bin/scheduler-server ./cmd/server`
- Start command: `./bin/scheduler-server`
- Health check path: `/health`
- Biến môi trường:
  - `PORT` (mặc định `8787`)
  - `SCHEDULER_API_TOKEN`
  - `SCHEDULER_OWNER_ID`
