# `server/` — Máy chủ Autolang Scheduler và dịch vụ Terminal (Go)

Module Go `webos-autolang-scheduler` (Go `1.23.0`) cung cấp backend độc lập cho bộ lập lịch Autolang (`schedule/*.atl`) và dịch vụ Linux Terminal trên Render.

## Nội dung

### Điểm vào (`cmd/`)

- `main.go` và [`cmd/server/`](cmd/server/README.md): Khởi động HTTP API và bộ lập lịch qua `internal/serverapp.Run`.
- [`cmd/executor/`](cmd/executor/README.md): Binary `autolang-executor` thực thi kịch bản Autolang cô lập trong tiến trình con.
- [`cmd/terminal/`](cmd/terminal/README.md): Dịch vụ HTTP và WebSocket độc lập cho WebOS Linux Terminal.
- [`cmd/webos/`](cmd/webos/README.md): Tệp thực thi `/usr/local/bin/webos` bên trong môi trường Linux của Terminal.
- [`cmd/atl/`](cmd/atl/README.md): Tệp thực thi cầu nối `/usr/local/bin/atl` cho Autolang (`compile`, `check`, `run`, `version`).

### Các gói nội bộ (`internal/`)

| Gói | Vai trò |
| --- | --- |
| [`internal/serverapp/`](internal/serverapp/README.md) | Khởi tạo cấu hình, store, worker pool, dịch vụ phụ trợ và HTTP API |
| [`internal/api/`](internal/api/README.md) | REST API, SSE, xác thực Bearer token và kiểm thử hợp đồng OpenAPI |
| [`internal/store/`](internal/store/README.md) | Giao diện `Store`, `MemoryStore`, `PostgresStore`, phục hồi và lưu lỗi |
| [`internal/scheduler/`](internal/scheduler/README.md) | Vòng lặp `EnqueueDueTasks`, khôi phục lease, dọn dẹp và SSE dispatcher |
| [`internal/worker/`](internal/worker/README.md) | Worker pool, heartbeat, lease fencing và `NewTaskBridge` cho `OsTask` |
| [`internal/executor/`](internal/executor/README.md) | Thực thi Autolang qua CGO (`autolang-compiler v0.0.9`) và RPC JSONL hai chiều |
| [`internal/trial/`](internal/trial/README.md) | Chạy thử mọi lịch trước khi nhận bản triển khai mới |
| [`internal/boundaries/`](internal/boundaries/README.md) | Kiểm tra ranh giới import và cô lập SDK (`ENV001`–`ENV007`) |
| [`internal/cron/`](internal/cron/README.md) | Tính lịch chạy kế tiếp (`immediate`, `delay`, `at`, `interval`, `cron`) |
| [`internal/cache/`](internal/cache/README.md) | Bộ nhớ đệm TTL an toàn đa luồng cho `OsCache` |
| [`internal/tempfs/`](internal/tempfs/README.md) | Vùng tệp tạm cô lập theo lượt chạy cho `OsTemp` |
| [`internal/cloud/`](internal/cloud/README.md) | Cầu nối `SupabaseBridge` cho `OsCloud` (Storage và PostgREST) |
| [`internal/httpguard/`](internal/httpguard/README.md) | HTTP client chống SSRF cho `OsHttp` và Web Push |
| [`internal/ai/`](internal/ai/README.md) | Bộ định tuyến nhiều cổng OpenAI-compatible cho `OsAi` và `/v1/ai/*` |
| [`internal/notify/`](internal/notify/README.md) | Thông báo đẩy Web Push (VAPID + `aes128gcm`) cho `OsNotify` |
| [`internal/monitor/`](internal/monitor/README.md) | Theo dõi RAM container (cgroup v2/v1) và điều chỉnh số worker động |
| [`internal/container/`](internal/container/README.md) | Driver `DockerManager` và `local-process` PTY Linux cho Terminal |
| [`internal/terminal/`](internal/terminal/README.md) | Xác thực HMAC-SHA256, WebSocket RFC 6455 và API đồng bộ workspace |
| [`internal/workspace/`](internal/workspace/README.md) | Quét, băm SHA-256 và bảo vệ đường dẫn khi đồng bộ workspace |
| [`internal/weboscli/`](internal/weboscli/README.md) | Cây lệnh CLI dùng chung cho `webos` và `atl` |

### Tệp liên quan khác

- `openapi.json`: Đặc tả OpenAPI 3.0.3 cho toàn bộ REST API của Scheduler.
- [`migrations/`](migrations/README.md): Kịch bản SQL PostgreSQL (`001`–`008` và `all_scheduler_migrations.sql`).
- `Dockerfile`, `.dockerignore`, `.env.example`: Cấu hình container và biến môi trường cho Scheduler.
- `Dockerfile.terminal`, `Dockerfile.render-terminal`, `docker-compose.terminal.yml`, `terminal-runtime/`: Cấu hình build và runtime cho dịch vụ Terminal.
- [`PRODUCTION_CHECKLIST.md`](PRODUCTION_CHECKLIST.md): Danh sách kiểm tra trước khi vận hành.
- [`BENCHMARK.md`](BENCHMARK.md): Kết quả đo thông lượng worker pool trên `MemoryStore`.

## Hợp đồng OpenAPI và yêu cầu native

- `openapi.json` (OpenAPI 3.0.3) mô tả xác thực Bearer (`SCHEDULER_API_TOKEN`); riêng `GET /health`, `GET /health/live` và `GET /health/ready` không yêu cầu xác thực.
- Xác thực Bearer duyệt toàn bộ token bằng `crypto/subtle.ConstantTimeCompare` không thoát sớm. Thân yêu cầu HTTP được giới hạn dung lượng (`4 MB` cho `POST /v1/deployments`, `256 KB` cho `POST /v1/tasks`, `POST /v1/execute`, `POST /v1/call`, `POST /v1/ai/ask`) và trả HTTP `413` khi vượt ngưỡng.
- Các đường dẫn trong đặc tả bao phủ toàn bộ 45 route (42 path): `/health`, `/health/live`, `/health/ready`, `/v1/execute`, `/v1/call`, `/v1/storage/usage`, `/v1/metrics`, `/v1/metrics/scripts`, `/v1/system/resources`, `/v1/scheduler/wake`, `/v1/deployments`, `/v1/deployments/{id}`, `/v1/cache`, `/v1/cache/usage`, `/v1/tasks`, `/v1/tasks/{id}`, `/v1/tasks/{id}/{cancel,restart,enable,disable,runs}`, `/v1/runs/tree`, `/v1/runs/{id}`, `/v1/runs/{id}/cancel-tree`, `/v1/runs/{id}/{logs,output}`, `/v1/events`, `/v1/ai/{ask,usage}`, `/v1/notify/{config,subscribe,unsubscribe,test,inbox,read,clear}`, `/v1/exports`, `/v1/exports/{enable,disable,rotate}`, `/v1/public/{id}`.
- Các endpoint tác vụ theo `{id}` hỗ trợ `?projectId=` tùy chọn để giới hạn phạm vi sở hữu theo dự án (trả `404` nếu không khớp). `POST /v1/ai/ask` nhận thêm `projectId` tùy chọn và không ghi nhật ký nội dung `prompt`/`system`.
- `POST /v1/tasks` trả `201` khi tạo mới và `200` khi trả về tác vụ hiện có (`onDuplicate: "returnExisting"`).
- `POST /v1/deployments` từ chối lịch có `name` rỗng (`400`), từ chối vi phạm ranh giới hoặc lỗi chạy thử (`422`), và trả `500` khi không ghi được vào cơ sở dữ liệu.
- Phụ thuộc chính trong `go.mod`: `github.com/hoansdz/autolang-compiler v0.0.9`, `github.com/jackc/pgx/v5 v5.7.6`, `github.com/SherClockHolmes/webpush-go v1.4.0`.
- Build native có CGO (`CGO_ENABLED=1`) cần `gcc`/`g++` trên Linux AMD64 (kèm `libstdc++6`, `libc6`, `ca-certificates` nếu dùng HTTPS qua `libcurl`) hoặc MinGW-w64 trên Windows AMD64. Khi build có CGO, máy chủ có thể tự gọi lại chính nó làm tiến trình con nếu không có tệp tại `SCHEDULER_EXECUTOR_PATH`. Build `CGO_ENABLED=0` vẫn được nhưng bắt buộc phải có `autolang-executor` riêng.
- Xác thực JSON Schema `input`/`output` đệ quy được áp dụng phía Go (`internal/store/validate.go` cho đầu vào và `internal/worker/worker.go` cho đầu ra, từ chối kết quả thiếu hoặc không phải đối tượng khi manifest khai báo `output`). Khoảng trống tích hợp executor còn lại: chưa áp dụng kiểm tra `permissions`.

## Cơ sở dữ liệu PostgreSQL

1. Sao lưu dữ liệu hiện có rồi chạy [`migrations/all_scheduler_migrations.sql`](migrations/all_scheduler_migrations.sql) (`001`–`008`) trên PostgreSQL hoặc Supabase SQL Editor.
2. Driver `pgx` đã được đăng ký sẵn trong `internal/serverapp/run.go` (yêu cầu Go `1.23+`).
3. Đặt `DATABASE_URL=<connection string>`; máy chủ tự chọn `postgres` khi có `DATABASE_URL` (chỉ cần đặt `SCHEDULER_STORE=memory` nếu muốn ép dùng RAM).

## Triển khai Scheduler trên Docker và Render

- **Cách 1 (Docker blueprint — khuyến nghị)**: Dùng [`../render.yaml`](../render.yaml) với `runtime: docker`, `rootDir: server`, `dockerfilePath: ./Dockerfile`, `healthCheckPath: /health/ready`. `Dockerfile` build multi-stage Linux AMD64 cả `scheduler-server` (`CGO_ENABLED=0`) và `autolang-executor` (`CGO_ENABLED=1`).
- **Cách 2 (Go native)**: Root Directory là `server`, Build Command là `go build -tags netgo -ldflags '-s -w' -o app .`, Start Command là `./app`, health check `/health/ready`. Cần CGO và `gcc`/`g++` lúc build.

### Biến môi trường Scheduler

| Biến | Mặc định trong mã | Ghi chú |
| --- | --- | --- |
| `PORT` | `8787` | Cổng HTTP (Render tự cấp) |
| `SCHEDULER_API_TOKEN` | — | Bắt buộc |
| `SCHEDULER_OWNER_ID` | `default-owner` | UUID chủ tài khoản khớp với Next.js |
| `SCHEDULER_API_TOKENS` | — | Tùy chọn nhiều tenant dạng `tok1:owner1,tok2:owner2` |
| `SCHEDULER_PUBLIC_URL` | `RENDER_EXTERNAL_URL` hoặc host của yêu cầu | Địa chỉ gốc ghi vào link API của lịch có `export` |
| `SCHEDULER_STORE` | tự động | `postgres` khi có `DATABASE_URL`, ngược lại `memory`; `render.yaml` đặt `postgres` |
| `DATABASE_URL` | — | Chuỗi kết nối PostgreSQL |
| `SCHEDULER_PG_DRIVER` | `pgx` | Driver SQL |
| `SCHEDULER_WORKERS` | `3` | Số worker khởi đầu (`.env.example` và `render.yaml` đặt `2`) |
| `SCHEDULER_MAX_WORKERS` | `4` | Số worker tối đa |
| `SCHEDULER_MAX_USER_CONCURRENCY` | `3` | Số lượt chạy cùng lúc của mỗi người dùng |
| `SCHEDULER_MAX_CHILD_CONCURRENCY` | `3` | Số tác vụ con chạy cùng lúc |
| `SCHEDULER_MAX_CPU_HEAVY_TASKS` | `1` | Số tác vụ nặng CPU chạy cùng lúc |
| `SCHEDULER_EXECUTOR_PATH` | `./bin/autolang-executor` | Thiếu tệp thì tự dùng lại binary máy chủ nếu có CGO |
| `SCHEDULER_POLL_INTERVAL_MS` | `1000` | Chu kỳ quét lịch đến hạn |
| `SCHEDULER_LEASE_SECONDS` | `60` | Thời hạn lease mỗi lượt chạy |
| `SCHEDULER_HEARTBEAT_SECONDS` | `15` | Chu kỳ gia hạn lease |
| `SCHEDULER_CLEANUP_INTERVAL_SECONDS` | `60` | Chu kỳ dọn dẹp |
| `SCHEDULER_SHUTDOWN_GRACE_SECONDS` | `10` | Thời gian chờ tắt an toàn |
| `SCHEDULER_CORS_ORIGINS` | `*` | Danh sách origin cách nhau bằng dấu phẩy (khuyến nghị cấu hình rõ trong môi trường vận hành thực tế) |
| `SCHEDULER_QUOTA_BYTES` | `104857600` | Hạn mức kết quả `100 MB` |
| `SCHEDULER_TEMP_ROOT` | `<os.TempDir()>/webos-scheduler-temp` | Thư mục gốc cho `OsTemp` |
| `SCHEDULER_TEMP_QUOTA_BYTES` | `52428800` | Hạn mức tệp tạm (`50 MiB`) |
| `SCHEDULER_TEMP_MAX_FILES` | `500` | Số tệp tạm tối đa mỗi lượt chạy |
| `SCHEDULER_CACHE_QUOTA_BYTES` | `10485760` | Hạn mức bộ nhớ đệm (`10 MiB`) |
| `SCHEDULER_CACHE_MAX_TTL_SECONDS` | `86400` | TTL tối đa của bộ nhớ đệm |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | — | Cấu hình `OsCloud` phía máy chủ |
| `WEBOS_CLOUD_BUCKET` | `webos-app-storage` | Bucket Supabase Storage |
| `WEBOS_CLOUD_QUOTA_MB` | `200` | Hạn mức `OsCloud` mỗi ứng dụng |
| `WEBOS_CLOUD_MAX_FILE_MB` | `20` | Kích thước tệp tối đa trên `OsCloud` |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_PROVIDERS`, `AI_GEMINI_API_KEY`, `AI_DAILY_LIMIT` | xem [`internal/ai/`](internal/ai/README.md) | Cấu hình `OsAi` |
| `SCHEDULER_NOTIFY_SUBJECT` | — | Định danh VAPID `sub` cho Web Push |

## Dịch vụ WebOS Native Linux Terminal

Dịch vụ tách biệt khỏi Scheduler Executor nhưng dùng chung Go module `webos-autolang-scheduler`.

- Dùng Blueprint riêng [`../render-terminal.yaml`](../render-terminal.yaml) với `Dockerfile.render-terminal` (build `terminal`, `webos`, `atl` và cài Google Antigravity CLI vào `~/.local/bin/agy` bằng user `webos`). Blueprint này chạy Bash trên PTY Linux qua `TERMINAL_CONTAINER_DRIVER=local-process`, không cần Docker socket và tắt tự động deploy (`autoDeployTrigger: "off"`).
- Cấu hình bắt buộc: `TERMINAL_AUTH_SECRET` (khóa ngẫu nhiên tối thiểu `32` ký tự, trùng với Next.js, không đưa vào `NEXT_PUBLIC_` hay Git) và `TERMINAL_ALLOWED_ORIGINS` (origin WebOS chính xác, cách nhau bằng dấu phẩy). Không sao chép biến môi trường của Scheduler sang dịch vụ này.
- Biến mặc định trong blueprint: `TERMINAL_MAX_SESSIONS_PER_USER=3`, `TERMINAL_RECONNECT_TIMEOUT_SECONDS=300`.
- Sau khi triển khai, xác minh `GET /health` trả `200` và `GET /v1/terminal/sessions` không có token trả `401`, rồi đặt `TERMINAL_SERVICE_URL` phía Next.js bằng URL HTTPS của dịch vụ (không kèm `/v1`).
- Chế độ `local-process` chỉ dành cho một chủ tài khoản quản trị; chỉ các tệp đã đồng bộ về Studio mới là bản lưu lâu dài.
- `docker-compose.terminal.yml` chạy cục bộ chỉ bind `127.0.0.1:8788`. Driver Docker cần socket Docker của host.

## Kiểm thử và xây dựng

```bash
cd server

# Kiểm thử toàn bộ
go test -tags netgo ./...

# Build Scheduler Server và executor riêng
go build -tags netgo -ldflags "-s -w" -o bin/scheduler-server ./cmd/server
go build -tags netgo -ldflags "-s -w" -o app .
CGO_ENABLED=1 go build -o bin/autolang-executor ./cmd/executor

# Kiểm thử, kiểm tra tĩnh và build các gói Terminal
go test -tags netgo -count=1 ./internal/container ./internal/terminal ./internal/workspace ./internal/weboscli
go vet -tags netgo ./internal/container ./internal/terminal ./internal/workspace ./internal/weboscli ./cmd/terminal ./cmd/webos ./cmd/atl
go build -tags netgo ./cmd/terminal ./cmd/webos ./cmd/atl
```
