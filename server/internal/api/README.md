# api

API ánh xạ token sang owner. Khi lưu deployment thất bại, API trả HTTP 500.

- `POST /v1/deployments` nhận thêm `serverModules` và `sourceHash`, chạy kiểm tra ranh giới `boundaries.ValidateServerDeployment` (trả HTTP `422` kèm `diagnostics` khi vi phạm), kiểm tra `retentionDays <= 7` và tự tính lại SHA-256 `sourceHash` chuẩn hóa trên server.
- `GET /v1/deployments/{id}` trả chi tiết deployment thuộc đúng `ownerId` kèm danh sách tên lịch chạy (`scripts`) và mô tả, quyền của từng lịch (`scriptDetails`).
- Sau kiểm tra ranh giới, `POST /v1/deployments` chạy thử mọi lịch qua [trial](../trial/README.md). Có lịch lỗi thì trả HTTP `422` kèm `error` và `failures` (`schedule`, `error`), bản đang chạy được giữ nguyên. Đạt hết thì bản mới thay hẳn bản cũ. Không có quay lui hay so sánh phiên bản.
- `POST /v1/call` thực thi đồng bộ theo kiểu yêu cầu/phản hồi (chờ tối đa 60 giây và tự hủy nếu quá hạn).
- `GET /v1/metrics` trả chỉ số vận hành theo thời gian thực (số worker, số tác vụ chờ/đang chạy/hoàn tất/lỗi, dung lượng cache/tệp tạm, thời gian hoạt động).
- `GET /v1/cache`, `GET /v1/cache/usage`, `DELETE /v1/cache` cho phép kiểm tra và xóa cache theo phạm vi `(ownerId, projectId)`.

`notify.go` có các đường dẫn `/v1/notify`: `GET config`, `GET inbox`, `POST subscribe`, `unsubscribe`, `test`, `read`, `clear`. Mọi yêu cầu chỉ thấy dữ liệu của chủ tài khoản trong token.
- `GET /v1/tasks/{id}/runs` trả 100 lần chạy mới nhất, có `startedAt` và `finishedAt`.
