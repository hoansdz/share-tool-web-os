# migrations

- Tệp gộp dùng ngay: `all_scheduler_migrations.sql` (gồm đầy đủ `001` + `002` + `003`, chạy an toàn nhiều lần).
- Hoặc chạy lần lượt `001_scheduler_schema.sql`, `002_scheduler_engine.sql` và `003_scheduler_server_modules.sql` trước khi bật `SCHEDULER_STORE=postgres`.
- Chỉ cấp quyền truy cập các bảng scheduler cho backend.
