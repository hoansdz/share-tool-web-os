# api

API ánh xạ token sang owner. Khi lưu deployment thất bại, API trả HTTP 500.

- `POST /v1/deployments` nhận thêm `serverModules` và `sourceHash`, chạy kiểm tra ranh giới `boundaries.ValidateServerDeployment` (trả HTTP `422` kèm `diagnostics` khi vi phạm), kiểm tra `retentionDays <= 7` và tự tính lại SHA-256 `sourceHash` chuẩn hóa trên server.
- `GET /v1/deployments/{id}` trả chi tiết deployment thuộc đúng `ownerId` kèm danh sách tên lịch chạy.
- `POST /v1/deployments/{id}/activate` kích hoạt lại (rollback) một phiên bản triển khai cũ thuộc cùng dự án.
- `DELETE /v1/deployments/{id}` xóa phiên bản triển khai không còn hoạt động và không được tác vụ nào tham chiếu (trả HTTP `409` nếu đang dùng).
- `GET /v1/deployments/compare?from={id}&to={id}` so sánh kịch bản thêm, xóa, thay đổi giữa hai phiên bản.
- `POST /v1/call` thực thi đồng bộ theo kiểu yêu cầu/phản hồi (chờ tối đa 60 giây và tự hủy nếu quá hạn).
- `GET /v1/metrics` trả chỉ số vận hành theo thời gian thực (số worker, số tác vụ chờ/đang chạy/hoàn tất/lỗi, dung lượng cache/tệp tạm, thời gian hoạt động).
- `GET /v1/cache`, `GET /v1/cache/usage`, `DELETE /v1/cache` cho phép kiểm tra và xóa cache theo phạm vi `(ownerId, projectId)`.
