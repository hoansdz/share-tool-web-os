# [...path]

Gateway chuyển tiếp /health công khai. Các request v1 cần phiên Supabase với UUID trùng SCHEDULER_OWNER_ID. Token backend chỉ lưu phía server. Phiên được kiểm tra bằng `getClaims()`: xác minh chữ ký ngay tại máy chủ web, không hỏi Supabase mỗi lần; phiên vừa bị thu hồi vẫn dùng được tới khi access token hết hạn.

Mỗi request chờ tối đa 25 giây. Riêng `POST v1/deployments` chờ 115 giây vì máy chủ chạy thử từng lịch trước khi nhận bản mới.

Với AI, gateway chỉ cho phép đúng `POST v1/ai/ask` (chờ tối đa 50 giây, giới hạn nội dung 256 KB, quá hạn trả 413 `AI_INPUT_TOO_LARGE`) và `GET v1/ai/usage`. Khi trình duyệt ngắt kết nối, gateway hủy request tới máy chủ. Nhật ký với đường dẫn AI chỉ ghi mã trạng thái và đường dẫn, không ghi nội dung. Khi quá thời gian hoặc lỗi kết nối, gateway trả 504 `AI_TIMEOUT` hoặc 502 `AI_UNAVAILABLE`.

Với thông báo thiết bị, gateway chỉ cho phép đúng `GET v1/notify/config`, `GET v1/notify/inbox`, `POST v1/notify/subscribe`, `POST v1/notify/unsubscribe`, `POST v1/notify/test`, `POST v1/notify/read`, `POST v1/notify/clear`. Giới hạn nội dung 16 KB (vượt trả 413 `NOTIFY_INVALID`). Nhật ký không bao giờ ghi nội dung phản hồi cho các đường dẫn `v1/notify/*`. Mọi phản hồi không phải luồng sự kiện (`v1/events`) đều trả `Cache-Control: private, no-store`.
