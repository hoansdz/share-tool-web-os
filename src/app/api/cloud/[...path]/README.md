# `src/app/api/cloud/[...path]/` — proxy Cloud Storage và KV

Cổng trung gian cho `OsCloud` và các ứng dụng hệ thống truy cập tệp lưu trữ (Supabase Storage bucket) và khóa/giá trị (`webos_app_cloud_kv`) theo tài khoản đã đăng nhập.

## Đường dẫn hỗ trợ

| Phương thức | Đường dẫn | Chức năng |
| --- | --- | --- |
| `GET` | `/api/cloud/apps` | Liệt kê danh sách `appId` có tệp hoặc dữ liệu KV của tài khoản hiện tại |
| `GET` | `/api/cloud/usage?appId=...` | Trả dung lượng tệp, KV, tổng `usedBytes` và `quotaBytes` |
| `GET` | `/api/cloud/files?appId=...&path=...&encoding=utf8\|base64` | Đọc nội dung tệp |
| `GET` | `/api/cloud/files/meta?appId=...&path=...` | Kiểm tra tồn tại, kích thước, thời gian cập nhật của tệp |
| `GET` | `/api/cloud/files/list?appId=...&path=...` | Liệt kê thư mục |
| `POST` | `/api/cloud/files` | Ghi hoặc cập nhật tệp (kiểm tra giới hạn tệp và hạn mức ứng dụng) |
| `POST` | `/api/cloud/files/copy` | Sao chép tệp trong cùng `appId` (có kiểm tra hạn mức) |
| `POST` | `/api/cloud/files/move` | Di chuyển/đổi tên tệp trong cùng `appId` |
| `DELETE` | `/api/cloud/files?appId=...&path=...` | Xóa tệp |
| `GET` | `/api/cloud/kv?appId=...&key=...` | Đọc một khóa KV |
| `GET` | `/api/cloud/kv/keys?appId=...` | Liệt kê toàn bộ khóa KV của ứng dụng |
| `POST` | `/api/cloud/kv` | Lưu/cập nhật khóa KV (kiểm tra hạn mức) |
| `DELETE` | `/api/cloud/kv?appId=...&key=...` | Xóa khóa KV |

## Hạn mức và cấu hình

- `WEBOS_CLOUD_BUCKET`: tên bucket (mặc định `webos-app-storage`).
- `WEBOS_CLOUD_QUOTA_MB`: hạn mức dung lượng mỗi ứng dụng (mặc định `200 MB`).
- `WEBOS_CLOUD_MAX_FILE_MB`: kích thước tối đa mỗi tệp (mặc định `20 MB`).
- Đường dẫn tương đối được chuẩn hóa và chặn `..`, `\0`, ký tự ổ đĩa hoặc đường dẫn tuyệt đối.

## Giới hạn phạm vi theo ứng dụng

Khi yêu cầu có tiêu đề `x-webos-app-id` (slug `/^[a-z0-9][a-z0-9-]{1,63}$/`, sai trả `400`):

- Chặn `GET /api/cloud/apps` với `403`.
- Với `GET` trên `files`, `files/meta`, `files/list` khi `appId` đích khác `x-webos-app-id`: chỉ cho phép đường dẫn đã chuẩn hóa bắt đầu bằng `shared/` (riêng `files/list` cho phép cả `shared`). Các trường hợp khác trả `403` `PERMISSION_DENIED`.
- Với `GET` trên `usage`, `kv`, `kv/keys` và toàn bộ yêu cầu `POST`/`DELETE`: bắt buộc `appId` đích trùng `x-webos-app-id` (khác trả `403`).

## Bộ nhớ đệm dung lượng

- Gateway giữ cache dung lượng trong tiến trình (`Map`, TTL `30 s`, tối đa `500` mục) theo khóa `${userId}:${appId}` để tránh quét lại toàn bộ bucket và bảng KV sau mỗi lần ghi.
- Khi ghi/xóa/sao chép/di chuyển tệp hoặc KV thành công, kích thước và `usedBytes` được cập nhật tại chỗ; khi có lỗi lưu trữ, mục cache của ứng dụng đó bị hủy để đọc lại ở lần kế tiếp.
- Mỗi lần đọc nội dung tệp dùng một địa chỉ riêng (`cacheNonce`), vì CDN của Supabase Storage còn trả bản cũ một lúc sau khi tệp bị ghi đè.
