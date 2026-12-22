# Báo cáo kiểm toán ứng dụng Non-Native

## 1. Uptime Monitor (`public/apps/uptime-monitor/`)

### Các lỗi P0 đã xác nhận và đã sửa
1. **Timestamp và Incident ID (`schedule/checkMonitor.atl`, `schedule/libs/IncidentManager.atl`)**
   - Trước đây: `checkedAt` truyền `0`, `checkedAtStr` dùng `runId`, và `incidentId` có thể trùng khi `timestampMs == 0`.
   - Nguyên nhân: `OsTask` ở target `schedule` chưa cung cấp API lấy thời gian thực của server.
   - Đã sửa: Bổ sung `OsTask.now(): Int` (Unix ms UTC) và `OsTask.iso(): String` (RFC3339) trên cả SDK TypeScript (`os-task.ts`) lẫn Go executor (`runner.go`). `checkMonitor.atl` truyền đúng `checkedAtMs`, `checkedAtStr`; `IncidentManager.atl` sinh `incId` gồm cả `timestampMs` và `runId`.
2. **Nguy cơ ghi đè lịch sử sự cố khi lỗi đọc Cloud (`schedule/libs/IncidentManager.atl`)**
   - Trước đây: `loadServerIncidents()` trả về `[]` trong khối `catch`, sau đó `updateIncidentForCheck()` ghi đè toàn bộ `uptime/incidents.json`.
   - Đã sửa: Tách rõ kết quả qua `LoadIncidentsResult(ok, items, error)`. Khi `!loaded.ok`, bỏ qua thao tác ghi để bảo toàn dữ liệu hiện có.
   - Tận dụng `std/json` trên `0.0.36`, bỏ đoạn sao chép từng trường bằng `+ ""`.
3. **Retention và `cleanedAt` (`schedule/cleanupHistory.atl`)**
   - Trước đây: Bỏ qua tham số `incidentRetentionDays`, dùng giới hạn cứng `maxKept = 200` và trả `cleanedAt = runId`.
   - Đã sửa: Tính ngưỡng `cutoffMs` theo `incidentRetentionDays`, giữ nguyên mọi sự cố `OPEN`, dùng `for (r in decoded)` và trả `cleanedAt = OsTask.iso()`.

### Trạng thái đồng bộ bundle
- Đã chạy `npm run sync:bundles` và `npm run check:bundles` để đồng bộ `uptime-monitor.webos-project.json`.

### Hạng mục còn lại
- Kiểm thử tích hợp với live Scheduler Server và Supabase Cloud để xác nhận xử lý cập nhật đồng thời (concurrent update) giữa nhiều tác vụ Schedule.
- Kiểm tra phần dự án cá nhân trong `~/Apps/uptime-monitor` nếu có phiên WebOS đang đăng nhập.

## 2. Calculator & Focus Clock

- Cả hai template trong Studio đã biên dịch và chạy pass trong bộ kiểm thử `npm run test:autolang` trên `autolang-compiler@0.0.36` (bao gồm GUI và CLI cho Calculator, GUI + lưu AppData cho Focus Clock).
- Trong môi trường hiện tại không có phiên đăng nhập trình duyệt để ghi trực tiếp vào `~/Apps/calculator` và `~/Apps/focus-clock`. Cần thực hiện refactor chi tiết trực tiếp trên source mới nhất của người dùng khi có quyền truy cập `~/Apps`.
