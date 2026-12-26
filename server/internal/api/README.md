# `server/internal/api/` — Tầng REST API và SSE của Scheduler Server

Gói này đăng ký các đường dẫn HTTP, xác thực Bearer token theo chủ sở hữu và chuyển tiếp yêu cầu sang tầng lưu trữ, bộ nhớ đệm, AI, thông báo và chạy thử triển khai.

## Nội dung

- `server.go`: Đăng ký route chính, middleware xác thực `Authorization: Bearer <token>`, CORS và các endpoint quản lý deployment, task, run, cache, metric và SSE (`/v1/events`).
- `ai.go`: Các endpoint `POST /v1/ai/ask` và `GET /v1/ai/usage`.
- `notify.go`: Các endpoint `/v1/notify/{config,inbox,subscribe,unsubscribe,test,read,clear}`.
- `*_test.go`: Bộ kiểm thử API, hợp đồng `openapi.json`, vòng đời task, AI, thông báo và xác thực triển khai.

## Hợp đồng và giới hạn

- Mọi yêu cầu được xác thực đều ánh xạ token sang `ownerId` và chỉ truy cập dữ liệu của chủ sở hữu đó.
- `POST /v1/deployments` nhận thêm `serverModules` và `sourceHash`, kiểm tra ranh giới qua `boundaries.ValidateServerDeployment` (trả HTTP `422` kèm `diagnostics` khi vi phạm), kiểm tra `retentionDays <= 7`, tự tính lại SHA-256 `sourceHash` chuẩn hóa và chạy thử mọi lịch qua [trial](../trial/README.md). Có lịch lỗi thì trả HTTP `422` kèm `error` và `failures` (`schedule`, `error`) và giữ nguyên bản đang chạy. Lưu vào kho thất bại trả HTTP `500`.
- `GET /v1/deployments/{id}` trả chi tiết deployment thuộc đúng `ownerId` kèm danh sách tên lịch (`scripts`) và mô tả, quyền từng lịch (`scriptDetails`).
- `POST /v1/call` thực thi đồng bộ theo kiểu yêu cầu/phản hồi (chờ tối đa `60` giây và tự hủy nếu quá hạn).
- `GET /v1/tasks/{id}/runs` trả `100` lần chạy mới nhất, kèm `startedAt` và `finishedAt`.
- `GET /v1/metrics` trả chỉ số vận hành theo thời gian thực (số worker, số tác vụ chờ/đang chạy/hoàn tất/lỗi, dung lượng cache/tệp tạm, thời gian hoạt động).
- `GET /v1/cache`, `GET /v1/cache/usage`, `DELETE /v1/cache` kiểm tra và xóa cache theo phạm vi `(ownerId, projectId)`.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/api
```
