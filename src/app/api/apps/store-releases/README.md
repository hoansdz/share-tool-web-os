# `src/app/api/apps/store-releases/` — Đọc gói phát hành Kho ứng dụng

Endpoint chỉ đọc phục vụ danh sách và tệp gói `.webos-project.json` của các ứng dụng đã phát hành qua `/api/apps/publish`.

## Nguồn dữ liệu

Đọc qua lớp lưu trữ chung `src/lib/store-release-storage.ts`, tự động chọn giữa bucket Supabase và thư mục cục bộ:

- `WEBOS_STORE_BACKEND`: đặt `"local"` để ép đọc từ ổ đĩa. Mặc định chọn `"supabase"` khi có đồng thời `SUPABASE_URL` (hoặc `NEXT_PUBLIC_SUPABASE_URL`) và `SUPABASE_SERVICE_ROLE_KEY`; ngược lại dùng `"local"`.
- `WEBOS_STORE_BUCKET`: tên bucket Supabase (mặc định `webos-store-releases`).
- `WEBOS_STORE_DIR`: thư mục lưu trữ dự phòng cục bộ (mặc định `.webos-data/store-releases`).
- Cấu trúc tệp:
  - `index.json`: danh mục ứng dụng (`StoreIndexEntry`)
  - `releases/<appId>/<version>/<appId>.webos-project.json`: gói ứng dụng bất biến

## Giao thức

- `GET /api/apps/store-releases`: trả `{ apps: StoreIndexEntry[] }` sắp xếp theo `id`, kèm header `Cache-Control: no-store`. Khi chưa có `index.json`, trả `{ apps: [] }`.
- `GET /api/apps/store-releases?id=<appId>[&version=<ver>]`: kiểm tra định dạng `id` (`/^[a-z0-9][a-z0-9-]{1,63}$/`) và `version` (`/^[a-zA-Z0-9._-]{1,32}$/`, loại bỏ `.` và `..`), kiểm tra đường dẫn nằm trong thư mục gốc và trả về nội dung JSON gốc với `Content-Type: application/json; charset=utf-8` cùng `Cache-Control: no-store`.

## Mã phản hồi

- `200`: Thành công
- `400`: Mã ứng dụng, phiên bản hoặc đường dẫn không hợp lệ
- `404`: Không tìm thấy ứng dụng hoặc tệp gói cho phiên bản yêu cầu

## Kiểm thử

- `src/app/api/apps/store-releases/route.test.ts`
