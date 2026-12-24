# migrations

- Tệp gộp dùng ngay: `all_scheduler_migrations.sql` (gồm đầy đủ `001` + `002` + `003` + `004` + `005` + `006` + `007`, chạy an toàn nhiều lần).
- Hoặc chạy lần lượt `001_scheduler_schema.sql`, `002_scheduler_engine.sql`, `003_scheduler_server_modules.sql`, `004_scheduler_upgrade.sql`, `005_scheduler_hardening.sql`, `006_scheduler_ai_usage.sql` và `007_scheduler_notify.sql` trước khi bật `SCHEDULER_STORE=postgres`.
- Migration `007` tạo các bảng thông báo đẩy Web Push (`scheduler_notify_keys`, `scheduler_notify_devices`, `scheduler_notify_inbox`, `scheduler_notify_deliveries`) với RLS bật sẵn và không có policy. Máy chủ cũng tự tạo các bảng này khi khởi động.
- Migration `004` bổ sung trạng thái `WAITING_CHILDREN` và `RETRY_WAIT`, cơ chế phục hồi sau restart, `lease_token`, cây parent–child microtask, `idempotency_key`, `misfire_policy` và bảng `scheduler_execution_metrics`.
- Chỉ cấp quyền truy cập các bảng scheduler cho backend.

- Migration `005` chỉ bổ sung chỉ mục. Giữ nguyên output cũ thiếu thông tin TTL. Chỉ mục `idx_scheduler_logs_run_sequence` hỗ trợ phân trang theo run_id và id.
