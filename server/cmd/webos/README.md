# `server/cmd/webos/` — CLI điều khiển WebOS

Điểm vào của tệp thực thi `webos` trong môi trường Linux của WebOS Terminal. Tệp này khởi tạo cấu hình mặc định và ủy quyền toàn bộ xử lý lệnh cho `internal/weboscli`.

## Nội dung

- `main.go`: Gọi `weboscli.DefaultConfig()` rồi chuyển tiếp đối số dòng lệnh vào `weboscli.Run` và trả nguyên mã thoát.

## Kiểm thử

Xây dựng từ thư mục `server/`:

```bash
go build -tags netgo ./cmd/webos
```
