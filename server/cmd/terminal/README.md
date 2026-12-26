# `server/cmd/terminal/` — Dịch vụ WebOS Terminal độc lập

Điểm vào HTTP và WebSocket cho dịch vụ Linux Terminal của WebOS, tách biệt với Scheduler Server.

## Nội dung

- `main.go`: Đọc cấu hình cổng, driver và bảo mật để khởi động dịch vụ `internal/terminal`.

## Cấu hình

- Đọc `PORT` trước `TERMINAL_PORT`.
- Đặt `TERMINAL_CONTAINER_DRIVER=local-process` trên service Linux riêng chạy bằng user `webos`.
- `TERMINAL_AUTH_SECRET`: Khóa ngẫu nhiên tối thiểu `32` ký tự, trùng với biến phía Next.js.
- `TERMINAL_ALLOWED_ORIGINS`: Danh sách origin chính xác, cách nhau bằng dấu phẩy.
- Không đặt biến bí mật của Scheduler ở dịch vụ này.

## Kiểm thử

```bash
cd server
go build -tags netgo ./cmd/terminal
```
