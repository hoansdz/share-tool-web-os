# `server/migrations/` — Migration cơ sở dữ liệu cho Scheduler Server

Thư mục này chứa các tệp SQL khởi tạo và nâng cấp bảng PostgreSQL dành riêng cho dịch vụ Scheduler Go.

## Nội dung

- `all_scheduler_migrations.sql`: Tệp gộp đầy đủ `001`–`008`, có thể chạy an toàn nhiều lần.
- `001_scheduler_schema.sql`: Bảng lõi (`scheduler_deployments`, `scheduler_scripts`, `scheduler_tasks`, `scheduler_runs`, `scheduler_logs`, `scheduler_task_counters`, `scheduler_results`, `scheduler_storage_usage`).
- `002_scheduler_engine.sql`: Bổ sung `shared_modules`, `delete_after_at`, `source_hash` và chỉ mục `idx_scheduler_tasks_due`.
- `003_scheduler_server_modules.sql`: Bổ sung cột `server_modules` trên `scheduler_scripts`.
- `004_scheduler_upgrade.sql`: Mở rộng trạng thái (`WAITING_CHILDREN`, `RETRY_WAIT`), chính sách phục hồi, `lease_token`, cây parent–child, `idempotency_key`, `misfire_policy` và bảng `scheduler_execution_metrics`.
- `005_scheduler_hardening.sql`: Bổ sung các chỉ mục từng phần/phức hợp (gồm `idx_scheduler_logs_run_sequence`); giữ nguyên output cũ thiếu thông tin TTL.
- `006_scheduler_ai_usage.sql`: Bảng `scheduler_ai_usage` đếm hạn mức gọi AI theo ngày.
- `007_scheduler_notify.sql`: Bảng thông báo đẩy Web Push (`scheduler_notify_keys`, `scheduler_notify_devices`, `scheduler_notify_inbox`, `scheduler_notify_deliveries`) với RLS bật sẵn và không có policy.
- `008_scheduler_exports.sql`: Link gọi từ ngoài của lịch có `export` (`scheduler_exports`), RLS bật sẵn và không có policy.

## Hợp đồng và giới hạn

- Chỉ cấp quyền truy cập các bảng scheduler cho backend.
- Chạy `all_scheduler_migrations.sql` (hoặc lần lượt `001`–`008`) trước khi bật `SCHEDULER_STORE=postgres`.
- Máy chủ cũng tự tạo các bảng của migration `007` khi khởi động qua `EnsureNotifySchema` và `008` qua `EnsureExportSchema`.
