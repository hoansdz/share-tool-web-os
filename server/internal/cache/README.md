# `server/internal/cache/` — Bộ nhớ đệm TTL cho `OsCache`

Gói này cung cấp giao diện `Store` và bản cài đặt `MemoryCache` an toàn đa luồng để lưu cặp khóa–giá trị có thời hạn (TTL), cô lập theo `(ownerID, appId)`.

## Nội dung

- `cache.go`: Giao diện `Store`, kiểu `EntryMeta`, `MemoryCache`, các hàm `NewMemoryCache` và hằng số mặc định.
- `cache_test.go`: Bộ kiểm thử TTL, hạn mức và cô lập namespace.

## Cách hoạt động

- Mỗi cặp `(ownerID, appID)` được tách riêng thành một namespace (nối bằng byte `\x00`).
- Mọi thao tác đọc/ghi/liệt kê đều dọn trước các mục đã hết hạn trong namespace tương ứng.
- Khi ghi vượt hạn mức của ứng dụng, bộ nhớ đệm lần lượt xóa mục có `expiresAt` sớm nhất trước khi trả `ErrQuotaExceeded`.

## Hợp đồng và giới hạn

- Hạn mức mặc định mỗi ứng dụng: `DefaultQuotaBytes` (`10 * 1024 * 1024` byte, tức 10 MiB).
- TTL tối đa mặc định: `DefaultMaxTTLSecond` (`86400` giây).
- Giá trị TTL `<= 0` được đặt mặc định thành `300` giây; giá trị lớn hơn `maxTTL` được giới hạn về `maxTTL`.
- `MemoryCache` chỉ nằm trên một tiến trình đơn lẻ và bị xóa khi tiến trình khởi động lại.
- Kích thước mỗi mục tính bằng `len(key) + len(value)`.

## Cấu hình

Khởi tạo trong `internal/serverapp/run.go` qua các biến môi trường:

- `SCHEDULER_CACHE_QUOTA_BYTES` (mặc định `10485760` byte).
- `SCHEDULER_CACHE_MAX_TTL_SECONDS` (mặc định `86400` giây).

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/cache
```
