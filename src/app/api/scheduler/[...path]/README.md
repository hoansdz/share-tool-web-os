# [...path]

Gateway chuyển tiếp /health công khai. Các request v1 cần phiên Supabase với UUID trùng SCHEDULER_OWNER_ID. Token backend chỉ lưu phía server.

Mỗi request chờ tối đa 25 giây. Riêng `POST v1/deployments` chờ 115 giây vì máy chủ chạy thử từng lịch trước khi nhận bản mới.
