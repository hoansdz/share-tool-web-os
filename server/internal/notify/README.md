# `server/internal/notify/` — Dịch vụ thông báo đẩy Web Push

Gói này gửi thông báo đẩy Web Push tới thiết bị của chủ tài khoản cho các lịch trình WebOS và dịch vụ `OsNotify`.

## Nội dung

- `notify.go`: Dịch vụ tạo khóa VAPID, gửi thông báo qua outbox, kiểm tra an toàn mạng và quản lý hộp thư.
- `fake.go`: Bản giả `notify.Fake` dùng cho bước chạy thử khi triển khai.
- `notify_test.go`: Bộ kiểm thử gửi thông báo, kiểm tra quy tắc và hạn mức.

## Cách hoạt động

- Sử dụng `github.com/SherClockHolmes/webpush-go` để ký VAPID và mã hóa `aes128gcm`.
- Khi khởi động lần đầu, máy chủ tự tạo và lưu một cặp khóa VAPID duy nhất trong `scheduler_notify_keys` (`INSERT ... ON CONFLICT DO NOTHING`, sau đó `SELECT`). Khóa riêng không bao giờ được ghi log hoặc trả qua HTTP.
- Sử dụng `http.Client` riêng: từ chối redirect, hết thời gian chờ sau `10` giây và chặn các dải IP không công cộng ngay tầng dial thông qua `internal/httpguard`.
- Gửi bất đồng bộ qua hàng đợi `scheduler_notify_deliveries` (tối đa `4` lượt gửi đồng thời, lease `60` giây, thử lại theo mốc `1/5/30/120` phút, tối đa `5` lần thử hoặc tuổi thọ `24` giờ). Mã phản hồi HTTP `404`/`410` sẽ tự xóa thiết bị.
- Xóa hộp thư là xóa mềm (`cleared_at`). Bản ghi được giữ `30` ngày để kiểm tra hạn mức ngày (`100`/ngày) và khử trùng lặp khóa trên toàn dự án.

## Hợp đồng và giới hạn

- Không bao giờ ghi log hoặc trả về endpoint push, khóa mã hóa hoặc nội dung phản hồi của dịch vụ push.
- Trong bước chạy thử (`trial`), `notify.Fake` chỉ kiểm tra quy tắc thông điệp, không gửi hay lưu gì và trả về `true`.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/notify
```
