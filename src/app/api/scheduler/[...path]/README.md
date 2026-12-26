# `src/app/api/scheduler/[...path]/` — proxy Scheduler Server

Chuyển tiếp công khai `/health` và kiểm tra xác thực cho các yêu cầu `/v1/*` tới Scheduler Server với token backend chỉ lưu phía server.

## Hợp đồng và giới hạn

- Các yêu cầu `v1` yêu cầu phiên Supabase có UUID trùng `SCHEDULER_OWNER_ID`. Phiên được kiểm tra bằng `getClaims()` để xác minh chữ ký ngay tại máy chủ web; phiên vừa bị thu hồi vẫn dùng được tới khi access token hết hạn.
- Thời gian chờ mặc định: `25` giây. Riêng `POST v1/deployments` chờ tối đa `115` giây vì máy chủ chạy thử từng lịch trước khi nhận bản mới.
- Với AI: chỉ cho phép `POST v1/ai/ask` (chờ tối đa `50` giây, giới hạn nội dung `256 KB`, quá hạn trả `413` `AI_INPUT_TOO_LARGE`) và `GET v1/ai/usage`. Khi trình duyệt ngắt kết nối, gateway hủy request tới máy chủ. Nhật ký đường dẫn AI chỉ ghi mã trạng thái và đường dẫn, không ghi nội dung. Quá thời gian hoặc lỗi kết nối trả `504` `AI_TIMEOUT` hoặc `502` `AI_UNAVAILABLE`.
- Với thông báo thiết bị: chỉ cho phép `GET v1/notify/config`, `GET v1/notify/inbox`, `POST v1/notify/subscribe`, `POST v1/notify/unsubscribe`, `POST v1/notify/test`, `POST v1/notify/read`, `POST v1/notify/clear`. Giới hạn nội dung `16 KB` (vượt trả `413` `NOTIFY_INVALID`). Nhật ký không ghi nội dung phản hồi cho `v1/notify/*`.
- Mọi phản hồi không phải luồng sự kiện (`v1/events`) đều trả `Cache-Control: private, no-store`.

## Cấu hình

- `SCHEDULER_BASE_URL`: URL gốc của Scheduler Server.
- `SCHEDULER_API_TOKEN`: token xác thực backend.
- `SCHEDULER_OWNER_ID`: UUID chủ sở hữu được phép gọi các endpoint `v1`.
