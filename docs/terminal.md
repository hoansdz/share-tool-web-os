# `docs/terminal.md` — dịch vụ Terminal Linux (Go)

Kiến trúc, thành phần, API cầu nối trình duyệt và cách triển khai dịch vụ Terminal Linux độc lập cho ứng dụng Terminal của WebOS.

## Thành phần

| Thành phần | Vị trí | Vai trò |
| --- | --- | --- |
| Giao diện Terminal | `src/apps/native/terminal/` | Dùng `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-search`, kết nối WebSocket |
| API & cầu nối trình duyệt | `src/app/api/terminal/` | `/api/terminal/session`, `/api/terminal/cli`, `/api/terminal/bridge` (SSE) |
| Go Terminal Service | `server/cmd/terminal/` | HTTP + WebSocket server độc lập |
| Quản lý container & PTY | `server/internal/container/` | `DockerManager` (non-root `1000:1000`, `--cap-drop ALL`, `no-new-privileges:true`) và PTY Linux |
| Phiên & WebSocket | `server/internal/terminal/` | Xác thực HMAC-SHA256, kiểm tra Origin, RFC 6455 WebSocket, ring buffer `64 KiB` cho reconnect |
| Đồng bộ workspace | `server/internal/workspace/` | Chống path traversal/symlink escape, loại trừ thư mục/tệp nhạy cảm, SHA-256, ghi nguyên tử |
| WebOS CLI | `server/cmd/webos/`, `server/internal/weboscli/` | Binary `/usr/local/bin/webos` |
| Autolang CLI | `server/cmd/atl/` | Binary `/usr/local/bin/atl` (`compile`, `check`, `run`, `version`) |
| Linux Runtime | `server/terminal-runtime/` | Image Ubuntu 24.04 LTS non-root và script cài CLI |

## Cách hoạt động

- Terminal yêu cầu phiên Supabase. Trên cloud, chỉ tài khoản chủ hệ thống được cấp phiên từ API; tài khoản khác nhận `403`.
- Chế độ **Docker cục bộ** (`server/docker-compose.terminal.yml`) cô lập mỗi người dùng trong container riêng, không mount docker socket và không truyền secret của host. Hỗ trợ `TERMINAL_HOST_WORKSPACE_ROOT` để ánh xạ bind mount khi Terminal Service chạy trong Docker.
- Chế độ **Cloud** (`render-terminal.yaml`, `server/Dockerfile.render-terminal`) chạy trực tiếp Bash trên PTY Linux với driver `local-process`, không cần Docker socket.
- Đồng bộ workspace loại trừ các thư mục runtime và tệp nhạy cảm: `.cache`, `.config`, `.local`, `node_modules`, `.venv`, `.git`, `.next`, `__pycache__`, `.ssh`, `.agy`, `.env`, `*.pem`, `*.key`.

## Hợp đồng và giới hạn

- Các endpoint chính của Go Terminal Service:
  - `GET /health`
  - `POST|GET /v1/terminal/sessions`
  - `GET|DELETE /v1/terminal/sessions/{id}`
  - `POST /v1/terminal/sessions/{id}/attach` và `/detach`
  - `POST /v1/terminal/sessions/revoke-all`
  - `GET /v1/terminal/sessions/{id}/ws`
- Chế độ `local-process` dành riêng cho một người dùng: các tab dùng chung quyền user `webos`. Chỉ chạy lệnh và dự án tin cậy.
- Dữ liệu trên môi trường container tạm chỉ nên coi là bền vững khi đã đồng bộ về App Studio; xóa tệp từ Studio nếu muốn xóa lâu dài.

## Cấu hình

- `TERMINAL_SERVICE_URL` (phía Next.js): URL HTTPS của Terminal Service, không thêm `/v1`.
- `TERMINAL_AUTH_SECRET` (cả Next.js và Go Service): chuỗi ngẫu nhiên tối thiểu 32 ký tự. Không đưa vào Git, `NEXT_PUBLIC_` hay build args.
- `TERMINAL_ALLOWED_ORIGINS` (Go Service): origin WebOS được phép kết nối WebSocket.
- `TERMINAL_CONTAINER_DRIVER`: `docker` (cục bộ) hoặc `local-process` (`render-terminal.yaml`).
- `TERMINAL_MAX_SESSIONS_PER_USER`: mặc định `3` trong `render-terminal.yaml`.
- `TERMINAL_RECONNECT_TIMEOUT_SECONDS`: mặc định `300` trong `render-terminal.yaml`.

## Chạy cục bộ và kiểm thử

```bash
docker compose -f server/docker-compose.terminal.yml up --build
```

```bash
cd server
go test -tags netgo -count=1 ./internal/container ./internal/terminal ./internal/workspace ./internal/weboscli
go vet -tags netgo ./internal/container ./internal/terminal ./internal/workspace ./internal/weboscli ./cmd/terminal ./cmd/webos ./cmd/atl
go build -tags netgo ./cmd/terminal ./cmd/webos ./cmd/atl
```

Chi tiết từng gói xem tại [server/README.md](../server/README.md) và các README dưới `server/internal/`.
