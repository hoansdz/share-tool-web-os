# migrations

- Tệp gộp dùng ngay: `all_scheduler_migrations.sql` (gồm đầy đủ `001` + `002` + `003` + `004`, chạy an toàn nhiều lần).
- Hoặc chạy lần lượt `001_scheduler_schema.sql`, `002_scheduler_engine.sql`, `003_scheduler_server_modules.sql` và `004_scheduler_upgrade.sql` trước khi bật `SCHEDULER_STORE=postgres`.
- Migration `004` bổ sung trạng thái `WAITING_CHILDREN` và `RETRY_WAIT`, cơ chế phục hồi sau restart, `lease_token`, cây parent–child microtask, `idempotency_key`, `misfire_policy` và bảng `scheduler_execution_metrics`.
- Chỉ cấp quyền truy cập các bảng scheduler cho backend.
