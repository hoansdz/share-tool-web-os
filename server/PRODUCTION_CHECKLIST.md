# WebOS Scheduler Server — Production Checklist

## Bản cá nhân dùng một tài khoản

1. Sao lưu PostgreSQL và các dự án trong App Studio. Nếu đang chạy bằng RAM, lưu lại mã nguồn cùng cấu hình lịch trước khi đổi store. Chuyển sang PostgreSQL không tự nhập các lịch đang nằm trong RAM.
2. Chạy [SQL gộp](migrations/all_scheduler_migrations.sql) trên database dành cho Scheduler. Cấu hình Render với `DATABASE_URL`, `SCHEDULER_STORE=postgres`, `SCHEDULER_OWNER_ID` và `SCHEDULER_API_TOKEN`. Dùng một instance và hai worker làm điểm khởi đầu.
3. Trên Next.js đặt cùng UUID Supabase và token, đặt `SCHEDULER_BASE_URL` là URL dịch vụ Scheduler của bạn, không kèm `/v1`. Giữ token ở phía máy chủ.
4. Xác nhận `GET /health/ready` trả 200. Trong Studio chạy một tác vụ có output, ghi lại ID rồi khởi động lại Scheduler. Kiểm tra lại cùng ID, output và lịch chạy kế tiếp. Chỉ dùng dịch vụ luôn hoạt động nếu cần chạy lịch khi không mở WebOS.
5. Thử ngoại tuyến với tệp nháp. Lưu A, chuyển A sang B, tạo lại A với nội dung khác rồi kết nối lại. Xác nhận cả hai phiên bản sau khi đồng bộ và tải lại.

## 1. Cơ sở dữ liệu & Migration
- [ ] Áp dụng lần lượt toàn bộ migration theo thứ tự:
  - `migrations/001_scheduler_schema.sql`
  - `migrations/002_scheduler_engine.sql`
  - `migrations/003_scheduler_server_modules.sql`
  - `migrations/004_scheduler_upgrade.sql`
  - `migrations/005_scheduler_hardening.sql` (chỉ bổ sung chỉ mục, giữ nguyên output cũ thiếu thông tin TTL)
- [ ] Đảm bảo `DATABASE_URL` trỏ tới cơ sở dữ liệu sản xuất tách biệt, không dùng chung DB kiểm thử.
- [ ] Cấu hình backup tự động và kiểm tra phục hồi định kỳ.

## 2. An toàn & Cô lập Thực thi
- [ ] Thiết lập `SCHEDULER_API_TOKEN` ngẫu nhiên độ dài lớn (không dùng giá trị mặc định, không commit vào Git).
- [ ] Giới hạn `SCHEDULER_CORS_ORIGINS` theo danh sách origin thực tế thay vì `*`.
- [ ] Xác minh `autolang-executor` chạy với môi trường cô lập (không truyền token máy chủ, không truyền chuỗi kết nối DB xuống tiến trình con).
- [ ] Xác minh giới hạn `stderr` (64 KiB), giới hạn dòng log thu thập và `WaitDelay` khi hủy/timeout tiến trình con.

## 3. Lease Fencing & Khôi phục Lỗi
- [ ] Mọi ghi nhận tiến độ, checkpoint, kết quả hoàn tất, lỗi và chuyển sang chờ tác vụ con từ worker đều sử dụng khóa thuê (`leaseToken`) bắt buộc không rỗng.
- [ ] Worker bị mất quyền sở hữu (stale worker) không ghi đè trạng thái, không phát sự kiện sai, không ghi chỉ số sai.
- [ ] Quy tắc dọn dẹp kết quả hết hạn cập nhật đồng thời `scheduler_results`, `scheduler_runs.output = NULL` (giữ `has_output = TRUE`) và hoàn trả dung lượng `scheduler_storage_usage`.
- [ ] Tác vụ định kỳ (`interval`, `cron`) không bao giờ bị tự xóa theo chính sách `auto_delete`.

## 4. Giám sát & Kiểm tra Sức khỏe
- [ ] Cấu hình liveness probe: `GET /health/live` (200 khi tiến trình HTTP hoạt động).
- [ ] Cấu hình readiness probe: `GET /health/ready` (200 khi kết nối DB sẵn sàng, 503 khi mất kết nối DB mà không lộ thông tin nội bộ).
- [ ] Giữ `GET /health` tương thích ngược cho cấu hình Render hiện tại.
- [ ] Theo dõi `GET /v1/system/resources`, `GET /v1/metrics`, `GET /v1/metrics/scripts`.

## 5. CI & Kiểm thử trước triển khai
- [ ] Kích hoạt workflow `.github/workflows/postgres-integration.yml` để chạy toàn bộ migration `001`–`005` và kiểm thử `go test -tags netgo -race -count=1 ./...` trên PostgreSQL 16 tạm thời.
- [ ] Chạy `npm run typecheck`, `npm run test:autolang`, `npm test`, `npm run build` và rà soát `server/BENCHMARK.md`.
