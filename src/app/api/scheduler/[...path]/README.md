# [...path]

Gateway chuyển tiếp /health công khai. Các request v1 cần phiên Supabase với UUID trùng SCHEDULER_OWNER_ID. Token backend chỉ lưu phía server.

Mỗi request chờ tối đa 25 giây. Riêng `POST v1/deployments` chờ 115 giây vì máy chủ chạy thử từng lịch trước khi nhận bản mới.

Với AI, gateway chỉ cho phép đúng `POST v1/ai/ask` (chờ tối đa 50 giây, giới hạn nội dung 256 KB, quá hạn trả 413 `AI_INPUT_TOO_LARGE`) và `GET v1/ai/usage`. Khi trình duyệt ngắt kết nối, gateway hủy request tới máy chủ. Nhật ký với đường dẫn AI chỉ ghi mã trạng thái và đường dẫn, không ghi nội dung. Khi quá thời gian hoặc lỗi kết nối, gateway trả 504 `AI_TIMEOUT` hoặc 502 `AI_UNAVAILABLE`.
