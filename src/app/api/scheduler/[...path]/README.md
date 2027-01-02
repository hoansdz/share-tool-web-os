# `src/app/api/scheduler/[...path]/` — proxy Scheduler Server

Chuyển tiếp công khai `/health` và kiểm tra xác thực cho các yêu cầu `/v1/*` tới Scheduler Server với token backend chỉ lưu phía server.

## Hợp đồng và giới hạn

- Các yêu cầu `v1` yêu cầu phiên Supabase có UUID trùng `SCHEDULER_OWNER_ID`. Phiên được kiểm tra bằng `getClaims()` để xác minh chữ ký ngay tại máy chủ web; phiên vừa bị thu hồi vẫn dùng được tới khi access token hết hạn.
- Thời gian chờ mặc định: `25` giây. Riêng `POST v1/deployments` chờ tối đa `115` giây vì máy chủ chạy thử từng lịch trước khi nhận bản mới.
- Với AI: chỉ cho phép `POST v1/ai/ask` (chờ tối đa `95` giây, giới hạn nội dung `256 KB`, quá hạn trả `413` `AI_INPUT_TOO_LARGE`) và `GET v1/ai/usage`. Khi trình duyệt ngắt kết nối, gateway hủy request tới máy chủ. Nhật ký đường dẫn AI chỉ ghi mã trạng thái và đường dẫn, không ghi nội dung. Quá thời gian hoặc lỗi kết nối trả `504` `AI_TIMEOUT` hoặc `502` `AI_UNAVAILABLE`.
- Với thông báo thiết bị: chỉ cho phép `GET v1/notify/config`, `GET v1/notify/inbox`, `POST v1/notify/subscribe`, `POST v1/notify/unsubscribe`, `POST v1/notify/test`, `POST v1/notify/read`, `POST v1/notify/clear`. Giới hạn nội dung `16 KB` (vượt trả `413` `NOTIFY_INVALID`). Nhật ký không ghi nội dung phản hồi cho `v1/notify/*`.
- Với lịch mở API: chỉ cho phép `GET v1/exports` và `POST v1/exports/{enable,disable,rotate}`. `v1/public/*` bị từ chối vì bên ngoài gọi thẳng Scheduler bằng khóa của link, không qua token của chủ tài khoản.
- Mọi phản hồi không phải luồng sự kiện (`v1/events`) đều trả `Cache-Control: private, no-store`.
- Khi có tiêu đề `x-webos-app-id` (từ cầu nối Worker của ứng dụng), gateway kiểm tra định dạng slug (`/^[a-z0-9][a-z0-9-]{1,63}$/`, sai trả `400`) và giới hạn phạm vi theo ứng dụng:
  - Chặn bằng `403` các đường dẫn quản trị hệ thống: `v1/notify/*`, `v1/exports/*`, `v1/deployments`, `v1/metrics`, `v1/metrics/scripts`, `v1/system/resources`, `v1/scheduler/wake`, `v1/storage/usage`, `v1/cache`, `v1/cache/usage`, `v1/runs/tree`.
  - Với `GET v1/tasks` và mọi yêu cầu `/v1/tasks/:id...`: trả `403` nếu `projectId` khác `x-webos-app-id`, ngược lại ép gắn `projectId` bằng `x-webos-app-id`.
  - Với `POST v1/execute`, `POST v1/call`, `POST v1/tasks`: bắt buộc `projectId` trong body trùng `x-webos-app-id` (`403` nếu thiếu hoặc khác).
  - Với `POST v1/ai/ask`: nếu body có `projectId` khác `x-webos-app-id` thì trả `403`.
  - Không gửi `x-webos-app-id` (ứng dụng hệ thống như Lịch, App Studio) giữ nguyên hành vi hiện tại.
- Lưu ý bảo mật: Worker trình duyệt dùng chung phiên cùng nguồn với shell nên cơ chế `x-webos-app-id` là lớp phòng thủ chiều sâu tại ranh giới Worker/gateway, kết hợp cùng kiểm tra `SCHEDULER_OWNER_ID`.

## Cấu hình

- `SCHEDULER_BASE_URL`: URL gốc của Scheduler Server.
- `SCHEDULER_API_TOKEN`: token xác thực backend.
- `SCHEDULER_OWNER_ID`: UUID chủ sở hữu được phép gọi các endpoint `v1`.
