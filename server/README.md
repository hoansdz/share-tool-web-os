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

- **Windows AMD64**: `github.com/hoansdz/autolang-compiler v0.0.2` nhúng `autolang_cabi.dll` vào executor. Build với `CGO_ENABLED=1` và MinGW-w64. Khi chạy, tài khoản dịch vụ cần quyền ghi vào thư mục tạm để giải nén DLL. Không cần sao chép DLL thủ công.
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
- `migrations/003_scheduler_server_modules.sql`: Migration bổ sung cột `server_modules JSONB NOT NULL DEFAULT '{}'::jsonb` trên bảng `scheduler_scripts` (an toàn cho các deployment cũ).
- `migrations/004_scheduler_upgrade.sql`: Migration mở rộng trạng thái (`WAITING_CHILDREN`, `RETRY_WAIT`), chính sách phục hồi (`recovery_policy`, `retry_at`, `lease_token`), cây parent–child (`parent_run_id`, `root_run_id`, `depth`, `child_key`, `child_concurrency`, `wait_mode`, `wait_target_id`), `idempotency_key`, `misfire_policy` và bảng `scheduler_execution_metrics`.
- `migrations/005_scheduler_hardening.sql`: Migration bổ sung các index từng phần/phức hợp phục vụ claim hàng đợi, khôi phục lease, `RETRY_WAIT`, dọn dẹp theo lô, phân trang log. Giữ nguyên output cũ thiếu thông tin TTL.
- `PRODUCTION_CHECKLIST.md` và `BENCHMARK.md`: Danh sách kiểm tra sẵn sàng vận hành và kết quả đo hiệu năng worker pool có thể tái lập.
- Kiểm tra sức khỏe bổ sung: `GET /health/live` (liveness) và `GET /health/ready` (readiness, kiểm tra kết nối cơ sở dữ liệu với timeout 2s).
- `internal/monitor/monitor.go`: Theo dõi RAM container qua cgroup v2/v1 (fallback runtime Go) và điều chỉnh động số worker theo ngưỡng bộ nhớ (`200 / 300 / 380 / 450 MiB`) kèm hysteresis.
- `internal/store/upgrade.go` và `internal/store/postgres_upgrade.go`: Đồng nhất logic phục hồi sau restart (`restart`, `resume`, `manual`, `none`), exponential backoff, `RETRY_WAIT`, giới hạn đồng thời (3 child/parent, 3 run/user, độ sâu 3, tối đa 50 child trực tiếp, 100 task/cây), hủy cả cây và tổng hợp chỉ số P50/P95.
- `internal/executor/deps.go`: Phân tích phụ thuộc `@import("os/cache|temp|cloud|http")` để đăng ký SDK theo nhu cầu (có tương thích ngược với script cũ) và hàm rút gọn mã nguồn an toàn cho chuỗi ký tự khi deploy.
- Endpoint mới: `GET /v1/runs/tree`, `POST /v1/runs/{id}/cancel-tree`, `GET /v1/metrics/scripts`, `GET /v1/system/resources`, `POST /v1/scheduler/wake`.

## Đồng bộ Deployment, Server SDK và App Studio

- `internal/executor/rpc.go` và `internal/executor/sdk_sources.go`: Giao thức RPC JSONL hai chiều qua stdin/stdout giữa `ProcessExecutor` và tiến trình `autolang-executor` cho `OsCache`, `OsTemp`, `OsCloud` (gồm `readShared`, `existsShared`, `listShared` chỉ đọc thư mục `shared/` của ứng dụng khác cùng chủ sở hữu với quyền riêng `cloud.readShared`), `OsHttp`, kiểm tra quyền (`cache`, `temp`, `cloud.read`, `cloud.write`, `cloud.readShared`, `network`) và cách ly `(ownerId, projectId)` ngay tại tiến trình cha. Lỗi `OsCloud` được ném thành exception Autolang nên script dừng lại (hoặc tự bắt), không chạy tiếp như thể tệp không tồn tại.
- `internal/httpguard`: HTTP client bảo vệ SSRF cho `OsHttp` (chỉ `GET`/`HEAD`, chỉ `http`/`https`, kiểm tra IP sau phân giải DNS, chặn loopback/private/link-local/metadata, tắt redirect mặc định, giới hạn timeout và dung lượng phản hồi, chỉ trả nội dung khi script gọi `getText` và nội dung là văn bản, phân loại lỗi `TIMEOUT`/`DNS_ERROR`/`TLS_ERROR`/`CONNECTION_ERROR`/`RESTRICTED_DESTINATION`).
- `internal/ai`: Bộ định tuyến nhiều cổng OpenAI-compatible (`AI_PROVIDERS`, tự chuyển cổng khi lỗi, nội dung riêng tư chỉ tới cổng tin cậy) cho `OsAi` và các endpoint `POST /v1/ai/ask`, `GET /v1/ai/usage`. Đếm hạn mức theo ngày qua `scheduler_ai_usage` (`migrations/006_scheduler_ai_usage.sql`), trừ lượt trước khi gọi gateway, không theo redirect, giới hạn phản hồi 1 MB và không bao giờ ghi prompt hay nội dung trả lời vào lỗi/log. Xem [ai](internal/ai/README.md).
- `internal/notify`: Dịch vụ thông báo đẩy Web Push (VAPID + `aes128gcm`) cho `OsNotify` và các endpoint `/v1/notify/{config,subscribe,unsubscribe,test,inbox,read,clear}`. Tự tạo bảng và cặp khóa VAPID khi khởi động (`migrations/007_scheduler_notify.sql`), gửi bất đồng bộ qua outbox với retry, chặn IP nội bộ ở tầng dial và không bao giờ ghi log endpoint/khóa/nội dung phản hồi push. Xem [notify](internal/notify/README.md).
- `internal/serverapp/run.go`: Khởi tạo `cache.MemoryCache` dùng chung giữa worker và API `/v1/cache`, cấu hình `tempfs`, dọn thư mục tạm tồn đọng khi khởi động và định kỳ.
- `manifest.serverSdk` trong `POST /v1/deployments` chứa mã `getInput()`/`setOutput()` do App Studio sinh. Không có `serverSdk`, script nhận `getInput(): Json` và gán thẳng vào lớp `@json` của mình. Sau khi nâng cấp máy chủ, triển khai lại các lịch có khai báo `input` hoặc `output`.
- `internal/trial`: `POST /v1/deployments` chạy thử từng lịch với `manifest.test.input` trước khi nhận. Đạt hết thì bản mới thay bản cũ cho mọi tác vụ, có lịch lỗi thì trả `422` và giữ bản đang chạy. Xem [trial](internal/trial/README.md).
- Khi không ghi được vào PostgreSQL, `POST /v1/deployments` trả `500` kèm nguyên nhân: thiếu bảng hoặc cột (kèm tên, cần chạy migration), thiếu quyền ghi, mất kết nối hoặc mã lỗi SQL. Câu trả lời không chứa địa chỉ hay câu lệnh SQL (`internal/store/save_error.go`).
- Kiểm thử tích hợp mới: `internal/api/deployment_validation_test.go` và `internal/executor/services_integration_test.go`.

## Sửa lỗi đã thực hiện

- Sửa `store/execute.go` và `store/store.go`: các trigger `delay`, `at`, `interval`, `cron` không còn bị enqueue chạy ngay khi tạo; chỉ enqueue khi `EnqueueDueTasks` xác nhận `NextRunAt <= now` và `Enabled == true`.
- Danh sách và chi tiết tác vụ trả kèm `input` và `triggerConfig`, để app hiển thị lại lịch chỉ từ máy chủ. Bật lại một lịch lặp đã qua giờ trong lúc tạm dừng sẽ chờ lần kế tiếp thay vì chạy bù ngay.
- Thêm regression test `internal/store/execute_regression_test.go` và test worker pool `internal/worker/pool_test.go`.
- Autolang được gói vào máy chủ khi build có CGO (`//go:build cgo`). Không có tệp ở `SCHEDULER_EXECUTOR_PATH` thì máy chủ tự gọi lại chính nó làm tiến trình con, nên chỉ cần `app` là chạy được lịch. Build với `CGO_ENABLED=0` vẫn được nhưng phải có `autolang-executor` riêng.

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

1. Sao lưu dữ liệu hiện có rồi chạy `migrations/all_scheduler_migrations.sql` (001–005) trên PostgreSQL hoặc Supabase SQL Editor.
2. Driver PostgreSQL `pgx` đã được đăng ký trong `internal/serverapp`. Dùng Go 1.23 trở lên.
3. Cấu hình biến môi trường `DATABASE_URL=<connection string>` (máy chủ tự chuyển sang PostgreSQL khi có `DATABASE_URL`; chỉ cần đặt `SCHEDULER_STORE=memory` nếu muốn ép dùng RAM). `SCHEDULER_PG_DRIVER` mặc định là `pgx`.

## Triển khai trên Render

- Cách 1 (khuyến nghị): Dùng `render.yaml` với `runtime: docker`, `rootDir: server`, `dockerfilePath: ./Dockerfile`.
- Cách 2 (Go native):
  - Root Directory: `server`
  - Build Command: `go build -tags netgo -ldflags '-s -w' -o app .`
  - Cần CGO và `gcc`/`g++` lúc build (Render có sẵn). Log khởi động ghi `schedules run with …` khi chạy được lịch, `ERROR schedules cannot run` khi không.
  - Start Command: `./app`
  - Health check path: `/health/ready`
- Biến môi trường chính:
  - `PORT` (mặc định `8787`, Render tự cấp)
  - `SCHEDULER_API_TOKEN` (bắt buộc)
  - `SCHEDULER_OWNER_ID` (nhập UUID Supabase của chủ tài khoản, khớp với Next.js)
  - `SCHEDULER_API_TOKENS` (tùy chọn nhiều tenant dạng `tok1:owner1,tok2:owner2`)
  - `SCHEDULER_STORE=postgres` trong blueprint Render. Chế độ `memory` chỉ dành cho dữ liệu tạm và sẽ mất lịch khi tiến trình khởi động lại.
  - `DATABASE_URL`
  - `SCHEDULER_WORKERS` (mặc định `2`)
  - `SCHEDULER_EXECUTOR_PATH` (mặc định `./bin/autolang-executor`; thiếu tệp thì dùng bộ chạy gói sẵn trong máy chủ)
  - `SCHEDULER_CORS_ORIGINS` (mặc định `*`)
  - `SCHEDULER_QUOTA_BYTES` (mặc định `104857600`, tức 100 MB)
  - `SCHEDULER_TEMP_ROOT` (tùy chọn, mặc định thư mục tạm hệ điều hành)
  - `SCHEDULER_TEMP_QUOTA_MB` (mặc định `50`)
  - `SCHEDULER_TEMP_MAX_FILES` (mặc định `500`)
  - `SCHEDULER_CACHE_QUOTA_MB` (mặc định `10`)
  - `SCHEDULER_CACHE_MAX_TTL_SECONDS` (mặc định `86400`)

## Các package nội bộ mới

- `internal/boundaries`: Kiểm tra độc lập ranh giới import và SDK isolation (`ENV001`–`ENV007`) trên server.
- `internal/tempfs`: Vùng lưu trữ tạm cô lập `{TEMP_ROOT}/{ownerId}/{appId}/{taskId}/{runId}/`, chặn path traversal và symlink escape, kiểm tra quota và dọn thư mục cũ.
- `internal/cache`: Interface `Store` (sẵn sàng thay bằng Redis) và `MemoryCache` thread-safe theo `(ownerId, appId)` kèm TTL, eviction và cleanup.
- `internal/cloud`: Bộ kết nối `SupabaseBridge` triển khai `executor.CloudBridge` cho `OsCloud` qua Supabase Storage và PostgREST, đọc `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WEBOS_CLOUD_BUCKET`, `WEBOS_CLOUD_QUOTA_MB`, `WEBOS_CLOUD_MAX_FILE_MB` chỉ ở tiến trình máy chủ Go (không truyền xuống tiến trình chạy kịch bản). `storage_key.go` mã hóa tên tệp có ký tự Supabase từ chối; phải khớp với `src/lib/storage-key.ts`. `usage.go` liệt kê đủ mọi trang, cộng kích thước thật của tệp và key, và từ chối `writeText`/`writeBase64`/`copy`/`set` vượt hạn mức bằng `QUOTA_EXCEEDED` (thu nhỏ luôn được phép). Mỗi lần ghi vì vậy tốn thêm yêu cầu liệt kê; script nhiều kết quả nhỏ nên gộp thành ít tệp.

## WebOS Native Linux Terminal Service

### Cloud Terminal dành cho chủ hệ thống trên Render Free

1. Dùng Blueprint riêng [render-terminal.yaml](../render-terminal.yaml) từ nhánh đã có mã Terminal. Giữ nguyên Blueprint Scheduler. Dockerfile.render-terminal build ba binary Go và cài AGY từ Google bằng user webos. Service chạy trực tiếp Bash trên PTY Linux, không cần Docker socket.
2. Đặt TERMINAL_ALLOWED_ORIGINS bằng origin WebOS thực tế, ví dụ https://webos.example.org. Thêm http://localhost:3000 nếu cần dùng giao diện dev. Đặt TERMINAL_AUTH_SECRET ngẫu nhiên riêng, tối thiểu 32 ký tự, trùng với Next.js. Không đưa vào Git, NEXT_PUBLIC_ hoặc build args. Không sao chép biến môi trường của Scheduler.
3. Sau deploy, kiểm tra GET /health và GET /v1/terminal/sessions không có token lần lượt trả 200 và 401. Đặt TERMINAL_SERVICE_URL trên Next.js bằng URL HTTPS thực do Render cấp, không thêm /v1, rồi khởi động lại Next.js. Blueprint tắt tự động deploy.
4. Đăng nhập WebOS bằng tài khoản có UUID a41439fe-3096-402b-873b-6c577daf454c. Mở dự án trong ~/Apps và chọn AGY. Kiểm tra pwd, agy --version, webos --help, atl --version. Thử xác thực Google theo hướng dẫn của CLI, sửa tệp thử rồi kiểm tra Studio nhận thay đổi. Tài khoản khác phải nhận 403 từ API cấp phiên.

Các tab dùng chung quyền của user webos. Chỉ chạy lệnh và dự án tin cậy. Chế độ local-process dành riêng cho một người. Render Free có thể ngủ, mất file và phiên đăng nhập AGY khi khởi động lại. Chỉ coi các file đã đồng bộ về Studio là bản lưu. Xóa file từ Studio nếu muốn xóa lâu dài. Hai service Free dùng chung ngân sách giờ của workspace. Theo dõi [hạn mức Render](https://render.com/docs/free) và dừng Terminal nếu cần ưu tiên Scheduler.

Để tắt Terminal, suspend riêng service webos-terminal và gỡ TERMINAL_SERVICE_URL trên Next.js.

Tách biệt hoàn toàn khỏi Scheduler Executor nhưng dùng chung Go module `webos-autolang-scheduler`.

- `cmd/terminal/main.go`: Service HTTP + WebSocket độc lập (`GET /health`, `POST|GET /v1/terminal/sessions`, `GET|DELETE /v1/terminal/sessions/{id}`, `POST /v1/terminal/sessions/{id}/attach|detach`, `POST /v1/terminal/sessions/revoke-all`, `GET /v1/terminal/sessions/{id}/ws`).
- `cmd/webos/main.go` và `internal/weboscli/`: Executable Linux `/usr/local/bin/webos` hỗ trợ `--json`, `--help`, `version`, `whoami`, `system`, `project`, `compile`, `app`, `schedule`, `sdk`, `open`, `studio`, `run`, `install`, `notify`, `clipboard`, `window`, `settings`, `cloud`, `logs`, `completion bash`.
- `cmd/atl/main.go`: Executable cầu nối `/usr/local/bin/atl` cho Autolang (`compile`, `check`, `run`, `version`).
- `internal/container/`: `DockerManager` quản lý vòng đời container cô lập theo từng user (non-root `1000:1000`, `--cap-drop ALL`, `no-new-privileges:true`, không mount docker socket, không truyền host secret, giới hạn CPU/RAM/PIDs). Hỗ trợ `TERMINAL_HOST_WORKSPACE_ROOT` để ánh xạ đúng đường dẫn bind mount khi Terminal Service chạy trong Docker. Bao gồm `pty_linux.go` (PTY gốc qua `/dev/ptmx` và `TIOCSWINSZ`) và `stripVietnameseAccents` để chuẩn hóa tên hiển thị tiếng Việt có dấu.
- `internal/terminal/`: Xác thực HMAC-SHA256 ngắn hạn, kiểm tra Origin, RFC 6455 WebSocket thuần Go (binary frame cho PTY + JSON control frame), ring buffer 64 KiB cho reconnect, giới hạn số session mỗi user, thu hồi session khi logout và API đồng bộ workspace (`workspace_handlers.go`: `scan?root=`, `GET/PUT/DELETE file`, `POST mkdir`, `POST rename`, hỗ trợ `utf8`/`base64` và kiểm tra `expectedHash`).
- `internal/workspace/`: Cầu nối đồng bộ workspace có kiểm tra path traversal và symlink escape, loại trừ thư mục runtime và tệp nhạy cảm (`.cache`, `.config`, `.local`, `node_modules`, `.venv`, `.git`, `.next`, `__pycache__`, `.ssh`, `.agy`, `.env`, `*.pem`, `*.key`), hash SHA-256, `ScanScoped`, `MkdirSafe`, `RenameSafe` và ghi nguyên tử (`WriteAtomic` với tệp tạm duy nhất).
- `internal/weboscli/`: Bổ sung nhóm lệnh `agent` (`list|status|install|update|launch`), `project validate|tree`, `docs`, `preview` và `schedule validate`.
- `terminal-runtime/`: `Dockerfile` Ubuntu 24.04 LTS, `entrypoint.sh`, `bashrc`, `profile` và `scripts/install-agy.sh` (cài đặt Google Antigravity CLI chính thức vào `~/.local/bin/agy`).
- `Dockerfile.terminal` và `docker-compose.terminal.yml`: Build và chạy Terminal Service cục bộ.

### Kiểm thử Terminal packages

```bash
cd server
go test -tags netgo -count=1 ./internal/container ./internal/terminal ./internal/workspace ./internal/weboscli
go vet -tags netgo ./internal/container ./internal/terminal ./internal/workspace ./internal/weboscli ./cmd/terminal ./cmd/webos ./cmd/atl
go build -tags netgo ./cmd/terminal ./cmd/webos ./cmd/atl
```

Docker Compose cho Terminal chỉ bind 127.0.0.1:8788 và yêu cầu TERMINAL_AUTH_SECRET trùng với biến phía Next.js. Không đặt khóa này vào biến NEXT_PUBLIC_. Driver Docker cần socket Docker của host. Blueprint Scheduler trên Render chưa cung cấp môi trường này. Tích hợp Render Sandboxes cần thêm driver quản lý phiên, PTY và file.
