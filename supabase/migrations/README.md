# `supabase/migrations/` — Migration cơ sở dữ liệu WebOS

Thư mục này chứa các tệp migration SQL của WebOS trên Supabase, phải chạy theo đúng thứ tự số.

## Nội dung

- `0001_webos_core.sql`: Bảng lõi, chỉ mục phân loại, bucket `users` và RLS theo người dùng.
- `0002_webos_users_apps_sharing.sql`: Mở rộng hồ sơ/app, bản phát hành, cài đặt, chia sẻ và storage bucket `app-shares`.
- `0003_webos_admin_autolang.sql`: Gán quyền quản trị viên và cập nhật tác giả Autolang cho `note`.
- `0004_webos_default_apps_autolang.sql`: Chuyển các app mặc định (`notepad-pro`, `calculator`, `markdown-preview`, `focus-clock`) sang Autolang và gắn tác giả quản trị viên.
- `0005_webos_scheduled_tasks.sql`: Hàng đợi tác vụ hẹn giờ (`scheduled_tasks`), nhật ký chạy (`scheduled_task_runs`), RPC `claim_due_scheduled_tasks` và lịch quét `pg_cron`.
- `0006_webos_app_cloud_storage.sql`: Khởi tạo bucket riêng tư `webos-app-storage` (giới hạn `20971520` byte/tệp) cùng các bảng và chính sách RLS cho `OsCloud`.
- `0007_app_records_access.sql`: Cấp `SELECT`, `INSERT`, `UPDATE`, `DELETE` trên `public.app_records` cho vai trò `authenticated` (giữ RLS theo chủ sở hữu từ `0001`, không cấp cho `anon`).
- `0008_app_cloud_access.sql`: Cấp quyền bảng cho `OsCloud` (`webos_app_cloud_kv`, `webos_app_cloud_usage`). Thiếu `0008`, mọi lệnh key-value báo `permission denied for table`.
- `0009_user_files_meta_access.sql`: Cấp quyền trên `user_files_meta` (chỉ mục phân loại tệp). Thiếu `0009`, tệp vẫn đồng bộ nhưng chỉ mục chỉ có trên máy.

## Hợp đồng và giới hạn

- Có thể kiểm tra quyền sau khi áp dụng bằng `has_table_privilege` và kiểm tra chính sách trong `pg_policies`.
- Trên hệ thống đã triển khai, chỉ chạy các migration còn thiếu.
