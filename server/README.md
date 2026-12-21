# WebOS Autolang Scheduler Server (Go)

Backend Go độc lập triển khai trên Render để quản lý và cung cấp REST API cho các chương trình nền Autolang (`schedule/*.atl`).

## Cấu trúc

- `main.go` và `cmd/server/main.go` cùng gọi `internal/serverapp.Run` để khởi động HTTP API và khôi phục lease hết hạn.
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

- **Windows AMD64**: Module `github.com/hoansdz/autolang-compiler` (`v0.0.0-20261220105952-f66db4bb2e7a`) đóng gói sẵn `libs/windows_amd64/*.a` biên dịch bằng **MinGW-Builds UCRT `x86_64-posix-seh-rev1` GCC 15.2.0** (sử dụng `emutls`).
  - Toolchain MSVCRT (`D:\mingw64\bin\gcc.exe` 12.1.0, `D:\msys64\mingw64\bin\gcc.exe` 15.2.0) lỗi undefined reference (`std::codecvt<wchar_t, char, _Mbstatet>`, `std::basic_streambuf::seekpos`).
  - Toolchain MSYS2 UCRT64 **GCC 16.2.0** chuyển `libstdc++` `std::call_once` sang native Windows TLS (`.tls$$_ZSt11__once_call`), lệch ABI với `emutls` trong `.a` (thiếu `__emutls_v._ZSt11__once_call` và `__emutls_v._ZSt15__once_callable`).
  - Để link và chạy ổn định trên Windows local, cần đúng **MinGW-Builds UCRT `x86_64-posix-seh-rev1` GCC 15.2.0** hoặc biên dịch lại thư viện tĩnh C++ trong repo `autolang-compiler` bằng toolchain cục bộ.
- **Linux AMD64**: Module đóng gói sẵn `libs/linux_amd64/*.a` (`libautolang_cabi.a`, `libautolang_lib.a`, `libcurl.a`). Cờ liên kết trong `cgo_bridge.go`: `-lautolang_cabi -lautolang_lib -lcurl -lstdc++ -lpthread -lm -ldl`. Khi build và chạy trên Linux AMD64 cần `CGO_ENABLED=1`, `gcc`/`g++`, `libstdc++6`, `libc6` (`lpthread`, `lm`, `ldl`) và `ca-certificates` nếu dùng HTTPS qua `libcurl`.

## Khoảng trống tích hợp executor còn lại

- Chưa có cơ chế áp dụng kiểm tra `permissions` hoặc xác thực JSON Schema `input`/`output` ở phía Go.

## Chạy và kiểm thử

```bash
cd server
go test ./...
go build -o bin/scheduler-server ./cmd/server
```

## Triển khai Docker & Render

- `Dockerfile`: Multi-stage Linux AMD64 build cả `scheduler-server` (`CGO_ENABLED=0`) và `autolang-executor` (`CGO_ENABLED=1` với `gcc`, `g++`, `libstdc++6`, `ca-certificates`, `tzdata`).
- `.dockerignore`: Loại trừ binary local (`bin/`, `*.exe`, `.env`, `tmp/`).
- `.env.example`: Danh sách đầy đủ biến môi trường cần thiết.
- `../render.yaml`: Cấu hình deploy Render (Docker runtime, `rootDir: server`, health check `/health`).
- **Lưu ý gói Render Free**: Render đưa service vào trạng thái ngủ (sleep) khi không có lưu lượng HTTP. Khi service đang sleep, các lịch chạy nền (`interval`/`cron`) sẽ không kích hoạt cho tới khi có request đánh thức lại. Để chạy lịch nền liên tục 24/7, cần gói hosting luôn bật hoặc bộ đánh thức định kỳ.

## Kiến trúc Engine & Worker Pool mới

- `internal/store/interface.go`: Interface `Store` dùng chung cho `MemoryStore` và `PostgresStore`.
- `internal/store/validate.go`: Xác thực `input`/`output` cơ bản theo JSON Schema (`required`, kiểu nguyên thủy) trong manifest.
- `internal/store/postgres.go`: Adapter PostgreSQL / Supabase sử dụng `database/sql` (`FOR UPDATE SKIP LOCKED`, transaction cho bộ đếm `none<N>`, lease fencing, `EnqueueDueTasks`).
- `internal/scheduler/scheduler.go`: Vòng lặp kiểm tra lịch đến hạn (`EnqueueDueTasks`), khôi phục lease hết hạn (`RecoverExpiredLeases`) và dọn dẹp tự động (`cleanup.go`).
- `internal/scheduler/dispatcher.go`: Fan-out sự kiện realtime SSE theo từng `ownerId` (`GET /v1/events`).
- `internal/worker/worker.go` và `internal/worker/pool.go`: Worker pool cấu hình bằng `SCHEDULER_WORKERS`, claim nguyên tử, gọi `ProcessExecutor` (môi trường con cô lập không truyền secret của server), heartbeat gia hạn lease, hủy theo yêu cầu, lease fencing và graceful shutdown.
- `migrations/002_scheduler_engine.sql`: Migration bổ sung cột `shared_modules`, `delete_after_at`, `source_hash` và index `idx_scheduler_tasks_due`.

## Sửa lỗi đã thực hiện

- Sửa `store/execute.go` và `store/store.go`: các trigger `delay`, `at`, `interval`, `cron` không còn bị enqueue chạy ngay khi tạo; chỉ enqueue khi `EnqueueDueTasks` xác nhận `NextRunAt <= now` và `Enabled == true`.
- Thêm regression test `internal/store/execute_regression_test.go` và test worker pool `internal/worker/pool_test.go`.
- Tách build tag `//go:build cgo && !netgo` cho `internal/executor/runner.go` để `scheduler-server` build thuần Go trên mọi nền tảng (bao gồm Windows không có GCC 15.2.0), trong khi `cmd/executor` vẫn link đầy đủ CGO `autolang-compiler`.

## Chạy và kiểm thử

```bash
cd server
go test -tags netgo ./...
go build -tags netgo -ldflags "-s -w" -o bin/scheduler-server ./cmd/server
go build -tags netgo -ldflags "-s -w" -o app .
# Build native executor trên Linux AMD64 (hoặc Windows với GCC UCRT 15.2.0):
CGO_ENABLED=1 go build -o bin/autolang-executor ./cmd/executor
```

## Cấu hình PostgreSQL / Supabase

1. Chạy lần lượt `migrations/001_scheduler_schema.sql` và `migrations/002_scheduler_engine.sql` trên Supabase SQL Editor.
2. Driver PostgreSQL `pgx` đã được đăng ký trong `internal/serverapp`. Dùng Go 1.23 trở lên.
3. Cấu hình biến môi trường `SCHEDULER_STORE=postgres`, `DATABASE_URL=<connection string>`, `SCHEDULER_PG_DRIVER=pgx`.

## Triển khai trên Render

- Cách 1 (khuyến nghị): Dùng `render.yaml` với `runtime: docker`, `rootDir: server`, `dockerfilePath: ./Dockerfile`.
- Cách 2 (Go native):
  - Root Directory: `server`
  - Build Command: `go build -tags netgo -ldflags '-s -w' -o app .`
  - Start Command: `./app`
  - Health check path: `/health`
- Biến môi trường chính:
  - `PORT` (mặc định `8787`, Render tự cấp)
  - `SCHEDULER_API_TOKEN` (bắt buộc)
  - `SCHEDULER_OWNER_ID` (mặc định `default-owner`)
  - `SCHEDULER_API_TOKENS` (tùy chọn nhiều tenant dạng `tok1:owner1,tok2:owner2`)
  - `SCHEDULER_STORE` (`memory` | `postgres`)
  - `DATABASE_URL`
  - `SCHEDULER_WORKERS` (mặc định `2`)
  - `SCHEDULER_EXECUTOR_PATH` (mặc định `./bin/autolang-executor`)
  - `SCHEDULER_CORS_ORIGINS` (mặc định `*`)
  - `SCHEDULER_QUOTA_BYTES` (mặc định `104857600`, tức 100 MB)
