# `server/internal/cloud/` — Bộ kết nối `OsCloud` qua Supabase

Gói này cung cấp cầu nối `SupabaseBridge` triển khai lưu trữ tệp và cặp khóa–giá trị cho `OsCloud` thông qua Supabase Storage và PostgREST, kèm bản cài đặt giả trong bộ nhớ phục vụ kiểm thử và chạy thử.

## Nội dung

- `supabase.go`: `SupabaseBridge`, `Config`, `NewSupabaseBridge`, `NewSupabaseBridgeFromEnv` và các kiểm tra hợp lệ `appId`/đường dẫn tương đối.
- `usage.go`: Liệt kê đầy đủ nhiều trang trên Supabase Storage và PostgREST để tính dung lượng thực tế (`appUsage`).
- `storage_key.go`: Mã hóa/giải mã tên tệp chứa ký tự ngoài tập ASCII được Supabase chấp nhận (`encodeStorageKey`, `encodeStorageName`, `decodeStorageName`).
- `memory.go`: Kho lưu trữ trong bộ nhớ phục vụ chạy thử và kiểm thử.
- `*_test.go`: Bộ kiểm thử cho `SupabaseBridge`, mã hóa khóa, tính dung lượng và bộ nhớ tạm.

## Cách hoạt động

- Mọi thao tác đều giới hạn trong phạm vi `(ownerID, projectID)` tại tiến trình máy chủ; khóa dịch vụ không bao giờ được truyền xuống tiến trình con chạy kịch bản.
- Đường dẫn tương đối bị chuẩn hóa và chặn ký tự null, đường dẫn tuyệt đối và `..`.
- `storage_key.go` dùng tiền tố `=u=` và mã hóa theo từng byte `=%02X`. Quy tắc này phải đồng bộ với `src/lib/storage-key.ts`.
- Mỗi lần đọc nội dung, kích thước hoặc kiểm tra tồn tại dùng một địa chỉ riêng (`freshObjectURL`), vì CDN của Supabase Storage còn trả bản cũ một lúc sau khi tệp bị ghi đè hoặc xóa.
- Khi liệt kê dung lượng, `listFolder` phân trang `500` mục mỗi lượt và `listKV` phân trang `1000` hàng mỗi lượt trên bảng `webos_app_cloud_kv`.

## Hợp đồng và giới hạn

- Bucket mặc định: `DefaultBucket` (`webos-app-storage`).
- Hạn mức mặc định mỗi ứng dụng: `DefaultQuotaMB` (`200` MiB).
- Kích thước tệp tối đa mặc định: `DefaultMaxFileMB` (`20` MiB).
- `appId` phải khớp mẫu `^[a-z0-9][a-z0-9-]{1,63}$`.
- Hết thời gian chờ HTTP client mặc định: `25` giây.

## Cấu hình

Đọc tại máy chủ qua `NewSupabaseBridgeFromEnv()` (trả `(nil, nil)` nếu thiếu URL hoặc khóa dịch vụ):

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `WEBOS_CLOUD_BUCKET` (mặc định `webos-app-storage`)
- `WEBOS_CLOUD_QUOTA_MB` (mặc định `200`)
- `WEBOS_CLOUD_MAX_FILE_MB` (mặc định `20`)

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/cloud
```
