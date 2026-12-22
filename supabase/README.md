# Thư mục Supabase cho WebOS

Thư mục này tổ chức cấu trúc bảng, phân loại, lưu trữ, danh mục ứng dụng và liên kết chia sẻ của WebOS.

## Cấu trúc thư mục

- `config.toml`: cấu hình dự án và cổng dịch vụ cục bộ.
- `migrations/0001_webos_core.sql`: bảng chính, chỉ mục phân loại, bucket `users` và RLS theo người dùng.
- `migrations/0002_webos_users_apps_sharing.sql`: mở rộng hồ sơ/app, bản phát hành, cài đặt, chia sẻ và storage bucket `app-shares`.
- `migrations/0003_webos_admin_autolang.sql`: gán quyền quản trị viên và cập nhật tác giả AutoLang cho `note`.
- `migrations/0004_webos_default_apps_autolang.sql`: chuyển các app mặc định (`notepad-pro`, `calculator`, `markdown-preview`, `focus-clock`) sang Autolang và gắn tác giả quản trị viên.
- `migrations/0005_webos_scheduled_tasks.sql`: hàng đợi tác vụ hẹn giờ (`scheduled_tasks`), nhật ký chạy (`scheduled_task_runs`), RPC lấy việc đến hạn (`claim_due_scheduled_tasks`) và lịch quét `pg_cron`.
- `functions/task-dispatcher/index.ts`: Edge Function thực thi tác vụ (`notify`, `webhook`, `telegram`) theo lịch hoặc chạy ngay.
- `seed.sql`: mẫu danh mục app hệ thống, app App Studio, bản phát hành và cài đặt mặc định.

## Các bảng lưu trữ và phân loại

1. `public.profiles`: thông tin tài khoản (`username`, `avatar_url`, `locale`, `bio`, `settings`, `last_seen_at`), vai trò (`admin`, `editor`, `developer`, `member`, `viewer`) và tùy chọn cá nhân. Trigger `on_auth_user_created` tạo hồ sơ khi có người dùng Auth mới.
2. `public.user_files_meta`: chỉ mục phân loại tệp người dùng theo thư mục, phần mở rộng và nhóm nội dung (`code`, `markdown`, `config`, `web`, `sql`, `text`, `asset`).
3. `public.app_packages`: danh mục ứng dụng — engine (`native`/`quickjs`/`autolang`), `entry`, `icon`, `supports_mobile`, `is_default`, `install_count`, `rating`, `metadata`. Tác giả (`author_id`) được phép CRUD gói của mình; mọi người đều đọc được gói đã xuất bản.
4. `public.app_releases`: ảnh chụp manifest/files/checksum theo từng phiên bản; public đọc bản đã xuất bản, tác giả ghi. Dùng để phân phối gói App Studio.
5. `public.app_installs`: app đã cài theo từng người dùng — `source` (`store`/`default`/`sideload`/`shared`), `enabled`, `settings`, `last_opened_at`. Trigger đồng bộ `install_count` trên `app_packages`.
6. `public.app_records`: bảng lưu trữ tổng quát phân loại theo ứng dụng, tên bảng, nhóm phân loại và thẻ để các app tạo từ App Studio lưu/truy vấn có cấu trúc.
7. `public.app_shares`: liên kết chia sẻ dạng `/share/<appId>` kèm `token`, snapshot, `allow_data_write`, `expires_at`, `revoked`, `view_count`. Chủ sở hữu CRUD qua RLS; người nhận dùng RPC `public.get_app_share(token)` (security definer) để tra cứu và tự động tăng lượt xem.

## Storage

- Bucket `users`: tệp cá nhân; policy `users_bucket_owner_all` giới hạn thư mục đầu tiên của key bằng `auth.uid()`.
- Bucket `app-shares`: tệp đính kèm của liên kết chia sẻ; policy `app_shares_bucket_owner_all` áp cùng quy tắc theo `(storage.foldername(name))[1]`.

## Áp dụng lên Supabase

**Cài đặt đầy đủ** — Chạy [webos.sql](webos.sql) một lần trong Supabase SQL Editor. File gồm ba migration và dữ liệu mẫu trong cùng một giao dịch. Chạy lại sẽ cập nhật thông tin app mẫu và cài lại các app mặc định đã gỡ.

**Đã chạy 0001 và 0002** — Chỉ cần chạy [0003](migrations/0003_webos_admin_autolang.sql) để cấp quyền admin và cập nhật tác giả AutoLang. Tài khoản phải tồn tại trong Supabase Auth khi chạy bước này. Đăng nhập lại để nhận quyền mới.

Supabase CLI vẫn dùng thư mục `migrations/` và `seed.sql`. Sau khi sửa các file nguồn, chạy `python supabase/bundle.py` từ thư mục gốc để tạo lại `webos.sql`.

## Liên quan đến WebOS runtime

- App khai báo `supportsMobile: true` trong manifest mới hiển thị/mở được trên điện thoại (≤ 767px); cột `app_packages.supports_mobile` phản ánh khai báo này.
- App từ App Studio được seed sẵn (`is_default = true`) nhưng vẫn gỡ được trong App Store; app native hệ thống có `metadata->>'builtIn' = true`.
- Chế độ chia sẻ dùng `/share/<appId>` hoặc `/?shared=<appId>` để chạy app toàn màn hình, không có chrome của OS; dữ liệu app vẫn lưu trong AppData/FS theo tài khoản hiện tại.
- Giới hạn C5: chưa có TypeScript engine hay dependency manager trong App Studio; app chỉ dùng Autolang hoặc JavaScript thuần cho QuickJS.

## Triển khai Edge Function `task-dispatcher`

1. Đẩy Edge Function lên Supabase: `supabase functions deploy task-dispatcher`.
2. Cấu hình các biến bảo mật nếu dùng Telegram hoặc kích hoạt định kỳ từ bên ngoài:
   - `TELEGRAM_BOT_TOKEN`: mã bot Telegram để gửi thông báo.
   - `TASK_DISPATCHER_SECRET`: khóa dùng chung khi `pg_cron` hoặc máy chủ gọi `dispatch_due`. Đặt cùng giá trị ở Next.js: API tác vụ nhận khóa này qua header `x-dispatcher-secret`.
3. Ở phía Next.js, đặt `WEBOS_USE_SUPABASE_EDGE=true` (hoặc `SUPABASE_EDGE_DISPATCHER_URL`) để chuyển tiếp hàng đợi sang Edge Function; khi không cấu hình, WebOS tự dùng chế độ hàng đợi và quét tác vụ cục bộ.

Migration 0007_app_records_access.sql cấp SELECT, INSERT, UPDATE và DELETE trên public.app_records cho authenticated. Bảng phải có chính sách app_records_owner_all từ 0001 để giới hạn dữ liệu theo auth.uid(). Không cấp quyền cho anon. Trên hệ thống đã triển khai, chỉ chạy migration còn thiếu.

Migration 0008_app_cloud_access.sql cấp quyền trên `webos_app_cloud_kv` và `webos_app_cloud_usage`. Bắt buộc để `OsCloud.set/get` hoạt động.

Migration 0009_user_files_meta_access.sql cấp quyền trên `user_files_meta` (chỉ mục phân loại tệp). Thiếu nó tệp vẫn đồng bộ, chỉ mục chỉ có trên máy.
