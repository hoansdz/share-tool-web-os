# api

API ánh xạ token sang owner. Khi lưu deployment thất bại, API trả HTTP 500.

- `POST /v1/deployments` nhận thêm `serverModules` và `sourceHash`, chạy kiểm tra ranh giới `boundaries.ValidateServerDeployment` (trả HTTP `422` kèm `diagnostics` khi vi phạm), kiểm tra `retentionDays <= 7` và tự tính lại SHA-256 `sourceHash` chuẩn hóa trên server.
- `GET /v1/deployments/{id}` trả chi tiết deployment thuộc đúng `ownerId`.
- `GET /v1/cache`, `GET /v1/cache/usage`, `DELETE /v1/cache` cho phép kiểm tra và xóa cache theo phạm vi `(ownerId, projectId)`.
