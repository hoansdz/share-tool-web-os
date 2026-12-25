# App Studio Scheduler & Resources Integration

- `deploy-service.ts`: Khám phá, kiểm tra boundary (`ENV001`–`ENV007`), băm nội dung gồm `schedules`, `sharedModules`, `serverModules` và triển khai qua `/api/scheduler/v1/deployments`. Mỗi manifest gửi kèm `serverSdk` chứa mã `getInput()`/`setOutput()` đã sinh để máy chủ Go biên dịch được lịch có khai báo kiểu. Trước khi gửi, kiểm tra `test.input` khớp `input` của manifest (`SCH013`). Máy chủ trả lỗi `422` nếu có lịch chạy thử không đạt.
- `RunScheduleDialog.tsx`: Form chạy thử và lên lịch sinh tự động từ manifest input schema.
- `StudioScheduleDashboard.tsx`: Dashboard quản lý tác vụ, lịch sử, nhật ký, kết quả và kết nối realtime SSE kèm fallback polling.
- `StudioResourcesPanel.tsx`: Panel quản lý Cloud Storage, Cloud Variables (`webos_app_cloud_kv`), Cache (`/api/scheduler/v1/cache`) và Storage Usage qua `/api/cloud/*`, tự xóa dữ liệu cũ khi chuyển project.
- `autocomplete.ts`: Autocomplete nhận diện ngữ cảnh file (`client`, `shared/`, `schedule/*.atl`, `schedule/libs/**/*.atl`), gợi ý `Scheduler`, `OsScheduler`, `OsTask`, `OsTemp`, `OsCache`, `OsCloud` (gồm `readShared`, `existsShared`, `listShared` với quyền `cloud.readShared`) kèm thông tin quyền.
