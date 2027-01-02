# `src/apps/native/studio/scheduler/` — tích hợp Scheduler và tài nguyên trong App Studio

Cung cấp dịch vụ triển khai Schedule, hộp thoại chạy thử, bảng điều khiển tác vụ, bảng quản lý tài nguyên đám mây và gợi ý mã theo ngữ cảnh.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `deploy-service.ts` | Khám phá, kiểm tra boundary (`ENV001`–`ENV007`), băm nội dung gồm `schedules`, `sharedModules`, `serverModules` và triển khai qua `/api/scheduler/v1/deployments` |
| `RunScheduleDialog.tsx` | Form chạy thử và lên lịch sinh tự động từ input schema trong manifest |
| `ExportLinkDialog.tsx` | Hộp thoại **Lấy link API**: mở, tắt, đổi khóa, sao chép link, mã mẫu và gọi thử cho lịch khai báo `export` |
| `export-link-ui.tsx` | Nút, nút sao chép và ô sao chép dùng chung giữa hộp thoại này và **Link API** của app Lịch chạy |
| `export-link.ts` | Trạng thái link, input mẫu, mã mẫu Flutter/curl và lượt gọi thử; không phụ thuộc React |
| `StudioScheduleDashboard.tsx` | Bảng quản lý tác vụ, lịch sử, nhật ký, kết quả và kết nối realtime SSE kèm fallback polling |
| `StudioResourcesPanel.tsx` | Bảng quản lý Cloud Storage, Cloud Variables (`webos_app_cloud_kv`), Cache (`/api/scheduler/v1/cache`) và Storage Usage qua `/api/cloud/*`, tự xóa dữ liệu cũ khi chuyển project |
| `autocomplete.ts` | Gợi ý mã nhận diện ngữ cảnh tệp (`client`, `shared/`, `schedule/*.atl`, `schedule/libs/**/*.atl`), gợi ý `Scheduler`, `OsScheduler`, `OsTask`, `OsTemp`, `OsCache`, `OsCloud` (gồm `readShared`, `existsShared`, `listShared` với quyền `cloud.readShared`) kèm thông tin quyền |

## Hợp đồng và giới hạn

- Mỗi manifest gửi kèm `serverSdk` chứa mã `getInput()`/`setOutput()` đã sinh để máy chủ Go biên dịch được lịch có khai báo kiểu.
- Trạng thái link lấy theo bản đang chạy trên máy chủ. Manifest trong dự án chỉ quyết định khi máy chủ chưa có `export`: đã khai báo thì mời triển khai, chưa thì chỉ dòng cần thêm.
- Gọi thử đi thẳng từ trình duyệt tới link công khai như chương trình ngoài, nên lịch chạy thật và được tính vào số lượt gọi.
- Trước khi gửi, kiểm tra `test.input` khớp `input` của manifest (`SCH013`). Máy chủ trả lỗi `422` nếu có lịch chạy thử không đạt.
