# `server/cmd/server/` — Điểm vào Scheduler API

Điểm vào khởi động dịch vụ REST API và bộ lập lịch Autolang. Tệp này dùng chung hàm `serverapp.Run` với `server/main.go`.

## Nội dung

- `main.go`: Gọi `serverapp.Run()`.

## Kiểm thử

Chạy cục bộ từ thư mục `server/`:

```bash
go run ./cmd/server
```

Hoặc dùng `go run .`. Xem [cấu hình máy chủ](../../README.md).
