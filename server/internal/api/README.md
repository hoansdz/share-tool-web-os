# `server/internal/api/` — Tầng REST API và SSE của Scheduler Server

Gói này đăng ký các đường dẫn HTTP, xác thực Bearer token theo chủ sở hữu và chuyển tiếp yêu cầu sang tầng lưu trữ, bộ nhớ đệm, AI, thông báo và chạy thử triển khai.

## Nội dung

- `server.go`: Đăng ký route chính, middleware xác thực `Authorization: Bearer <token>`, CORS và các endpoint quản lý deployment, task, run, cache, metric và SSE (`/v1/events`).
- `ai.go`: Các endpoint `POST /v1/ai/ask` và `GET /v1/ai/usage`.
- `notify.go`: Các endpoint `/v1/notify/{config,inbox,subscribe,unsubscribe,test,read,clear}`.
- `exports.go`: Các endpoint quản lý link `/v1/exports`, `/v1/exports/{enable,disable,rotate}` và endpoint cho bên ngoài `POST /v1/public/{id}`.
- `run_wait.go`: Chờ một lượt chạy kết thúc cho các lệnh gọi đồng bộ. Nghe sự kiện từ worker và hỏi lại kho mỗi giây phòng khi lỡ sự kiện.
- `*_test.go`: Bộ kiểm thử API, hợp đồng `openapi.json`, vòng đời task, AI, thông báo và xác thực triển khai.

## Hợp đồng và giới hạn

- Mọi yêu cầu được xác thực đều ánh xạ token sang `ownerId` bằng phép so sánh thời gian hằng (`crypto/subtle.ConstantTimeCompare`) duyệt toàn bộ danh sách token không thoát sớm, và chỉ truy cập dữ liệu của chủ sở hữu đó.
- Giới hạn kích thước thân yêu cầu HTTP (`http.MaxBytesReader`, trả HTTP `413` khi vượt ngưỡng): `POST /v1/deployments` tối đa `4 MB`; `POST /v1/tasks`, `POST /v1/execute`, `POST /v1/call` và `POST /v1/ai/ask` tối đa `256 KB`.
- `POST /v1/deployments` nhận thêm `serverModules` và `sourceHash`, kiểm tra ranh giới qua `boundaries.ValidateServerDeployment` (trả HTTP `422` kèm `diagnostics` khi vi phạm), kiểm tra `retentionDays <= 7`, tự tính lại SHA-256 `sourceHash` chuẩn hóa và chạy thử mọi lịch qua [trial](../trial/README.md). Có lịch lỗi thì trả HTTP `422` kèm `error` và `failures` (`schedule`, `error`) và giữ nguyên bản đang chạy. Lưu vào kho thất bại trả HTTP `500`.
- `GET /v1/deployments/{id}` trả chi tiết deployment thuộc đúng `ownerId` kèm danh sách tên lịch (`scripts`) và mô tả, quyền từng lịch (`scriptDetails`).
- `POST /v1/public/{id}` chạy lịch có `export` cho chương trình ngoài WebOS. Khóa của link nằm trong `Authorization: Bearer`, body là JSON object `input` (tối đa `256 KB`), thành công trả `{"output": ...}`, lỗi trả `{"code", "error"}`:
  - Cho mọi origin. Link sai và khóa sai trả cùng một lỗi `401`. Chi tiết lỗi của script chỉ chủ tài khoản xem được.
  - Giới hạn `export.rateLimitPerMinute` lượt mỗi phút cho mỗi link (`429` kèm `Retry-After`; đếm trong RAM nên đặt lại khi máy chủ khởi động lại). Tổng số lượt chạy cùng lúc từ bên ngoài là số worker khởi đầu trừ 1, tối thiểu 1.
  - Chờ tối đa `30` giây rồi hủy lượt chạy (`504`). Lượt thành công được trả lời trước rồi mới xóa và ghi số lần gọi; lượt lỗi giữ 5 phút để xem nhật ký.
- Link giữ nguyên qua các lần triển khai, ngừng chạy khi bản mới bỏ `export`, và không tự mở lại sau khi chủ tài khoản tắt.
- Tạo, chạy lại hoặc thực thi tác vụ sẽ gọi `WakeWorkers` để worker rảnh nhận việc ngay.
- `POST /v1/call` thực thi đồng bộ theo kiểu yêu cầu/phản hồi (chờ tối đa `60` giây và tự hủy nếu quá hạn).
- Các endpoint tác vụ (`GET/DELETE /v1/tasks/{id}`, `POST /v1/tasks/{id}/{cancel,restart,enable,disable}`, `GET /v1/tasks/{id}/runs`) hỗ trợ tham số truy vấn tùy chọn `?projectId=` để giới hạn phạm vi theo dự án; nếu tác vụ không tồn tại hoặc khác `projectId` sẽ trả HTTP `404`.
- `GET /v1/tasks/{id}/runs` trả `100` lần chạy mới nhất, kèm `startedAt` và `finishedAt`.
- `POST /v1/ai/ask` chấp nhận trường tùy chọn `projectId` trong thân JSON và không ghi nhật ký nội dung `prompt`/`system`.
- `GET /v1/metrics`, `GET /v1/metrics/scripts`, `GET /v1/system/resources`, `POST /v1/scheduler/wake`, `GET /v1/runs/tree`, `POST /v1/runs/{id}/cancel-tree` cung cấp giám sát, điều khiển hàng đợi và quản lý cây lượt chạy.
- `GET /v1/cache`, `GET /v1/cache/usage`, `DELETE /v1/cache` kiểm tra và xóa cache theo phạm vi `(ownerId, projectId)`.
- Biến `SCHEDULER_CORS_ORIGINS` mặc định là `*` để tương thích cục bộ; khuyến nghị cấu hình danh sách origin chính xác khi vận hành thực tế.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/api
```
