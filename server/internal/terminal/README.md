# `server/internal/terminal/` — API HTTP và WebSocket cho Terminal

Gói này xác thực phiên Terminal, quản lý kết nối WebSocket nối tới PTY và cung cấp API đồng bộ workspace giữa Linux và trình duyệt.

## Nội dung

- `service.go`, `manager.go`, `protocol.go`: Dịch vụ HTTP, quản lý phiên và giao thức thông điệp.
- `auth.go`: Xác thực HMAC-SHA256 ngắn hạn và kiểm tra Origin.
- `session.go`: Đọc PTY và bộ đệm vòng `64 KiB` hỗ trợ kết nối lại.
- `websocket.go`: WebSocket RFC 6455 thuần Go (binary frame cho PTY và JSON control frame).
- `workspace_handlers.go`: API đồng bộ workspace (`scan?root=`, `GET/PUT/DELETE file`, `POST mkdir`, `POST rename`, hỗ trợ `utf8`/`base64` và kiểm tra `expectedHash`).
- `session_test.go`: Bộ kiểm thử quản lý phiên.

## Hợp đồng và giới hạn

- Ngoài health check và CORS preflight, mọi API REST và WebSocket yêu cầu token hợp lệ mang đúng `OwnerID`.
- Mỗi phiên giữ một goroutine đọc PTY và một trình xem WebSocket hiện tại; khi đổi tab, dữ liệu được giữ trong bộ đệm vòng.
- REST `scan` trả `ephemeral=true` cho driver `local-process`.

## Kiểm thử

```bash
cd server
go test -tags netgo -count=1 ./internal/terminal
```
