# `supabase/` — Cấu trúc cơ sở dữ liệu và Edge Function WebOS

Thư mục này tổ chức cấu trúc bảng, phân loại, lưu trữ, danh mục ứng dụng, liên kết chia sẻ và Edge Function của WebOS trên Supabase.

## Nội dung

- `config.toml`: Cấu hình dự án và cổng dịch vụ cục bộ.
- [`migrations/`](migrations/README.md): Các tệp SQL khởi tạo và nâng cấp (`0001`–`0009`).
- `functions/task-dispatcher/index.ts`: Edge Function thực thi tác vụ (`notify`, `webhook`, `telegram`) theo lịch hoặc chạy ngay.
- `seed.sql`: Mẫu danh mục app hệ thống, app App Studio, bản phát hành và cài đặt mặc định.

## Cách hoạt động

### Các bảng lưu trữ chính

1. `public.profiles`: Thông tin tài khoản (`username`, `avatar_url`, `locale`, `bio`, `settings`, `last_seen_at`), vai trò (`admin`, `editor`, `developer`, `member`, `viewer`) và tùy chọn cá nhân. Trigger `on_auth_user_created` tạo hồ sơ khi có người dùng Auth mới.
2. `public.user_files_meta`: Chỉ mục phân loại tệp người dùng theo thư mục, phần mở rộng và nhóm nội dung (`code`, `markdown`, `config`, `web`, `sql`, `text`, `asset`).
3. `public.app_packages`: Danh mục ứng dụng — engine (`native`/`quickjs`/`autolang`), `entry`, `icon`, `supports_mobile`, `is_default`, `install_count`, `rating`, `metadata`. Tác giả (`author_id`) được phép CRUD gói của mình; mọi người đọc được gói đã xuất bản.
4. `public.app_releases`: Ảnh chụp manifest/files/checksum theo từng phiên bản; public đọc bản đã xuất bản, tác giả ghi.
5. `public.app_installs`: App đã cài theo từng người dùng — `source` (`store`/`default`/`sideload`/`shared`), `enabled`, `settings`, `last_opened_at`. Trigger đồng bộ `install_count` trên `app_packages`.
6. `public.app_records`: Bảng lưu trữ tổng quát phân loại theo ứng dụng, tên bảng, nhóm phân loại và thẻ để các app từ App Studio lưu/truy vấn có cấu trúc.
7. `public.app_shares`: Liên kết chia sẻ dạng `/share/<appId>` kèm `token`, snapshot, `allow_data_write`, `expires_at`, `revoked`, `view_count`. Chủ sở hữu CRUD qua RLS; người nhận dùng RPC `public.get_app_share(token)` (`security definer`) để tra cứu và tự động tăng lượt xem.

### Storage

- Bucket `users`: Tệp cá nhân; policy `users_bucket_owner_all` giới hạn thư mục đầu tiên của key bằng `auth.uid()`.
- Bucket `app-shares`: Tệp đính kèm của liên kết chia sẻ; policy `app_shares_bucket_owner_all` áp cùng quy tắc theo `(storage.foldername(name))[1]`.
- Bucket `webos-app-storage`: Bucket riêng tư cho `OsCloud` (giới hạn `20971520` byte mỗi tệp, tạo ở migration `0006`).

### Liên quan đến WebOS runtime

- App khai báo `supportsMobile: true` trong manifest mới hiển thị/mở được trên điện thoại (`<= 767px`); cột `app_packages.supports_mobile` phản ánh khai báo này.
- App từ App Studio được seed sẵn (`is_default = true`) nhưng vẫn gỡ được trong App Store; app native hệ thống có `metadata->>'builtIn' = true`.
- Chế độ chia sẻ dùng `/share/<appId>` hoặc `/?shared=<appId>` để chạy app toàn màn hình, không có chrome của OS; dữ liệu app vẫn lưu trong AppData/FS theo tài khoản hiện tại.
- Giới hạn: chưa có TypeScript engine hay dependency manager trong App Studio; app chỉ dùng Autolang hoặc JavaScript thuần cho QuickJS.

## Cấu hình

### Áp dụng lên Supabase

- **Cài đặt đầy đủ**: Chạy `webos.sql` một lần trong Supabase SQL Editor. Sau khi sửa các tệp nguồn trong `migrations/` hoặc `seed.sql`, chạy `python supabase/bundle.py` từ thư mục gốc để tạo lại `webos.sql`.
- **Áp dụng tăng dần**: Xem [`migrations/README.md`](migrations/README.md) để chạy đúng các migration còn thiếu theo thứ tự số. Riêng [`0003`](migrations/0003_webos_admin_autolang.sql) yêu cầu tài khoản đã tồn tại trong Supabase Auth khi chạy và cần đăng nhập lại để nhận quyền mới.

### Triển khai Edge Function `task-dispatcher`

1. Đẩy Edge Function lên Supabase: `supabase functions deploy task-dispatcher`.
2. Cấu hình các biến bảo mật khi dùng Telegram hoặc kích hoạt định kỳ từ bên ngoài:
   - `TELEGRAM_BOT_TOKEN`: Mã bot Telegram để gửi thông báo.
   - `TASK_DISPATCHER_SECRET`: Khóa dùng chung khi `pg_cron` hoặc máy chủ gọi `dispatch_due`. Đặt cùng giá trị ở Next.js (API tác vụ nhận khóa này qua header `x-dispatcher-secret`).
3. Ở phía Next.js, đặt `WEBOS_USE_SUPABASE_EDGE=true` (hoặc `SUPABASE_EDGE_DISPATCHER_URL`) để chuyển tiếp hàng đợi sang Edge Function; khi không cấu hình, WebOS tự dùng hàng đợi và quét tác vụ cục bộ.
