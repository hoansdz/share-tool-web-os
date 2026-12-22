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

### Các lỗi P0 bổ sung đã sửa trong đợt này
4. **Chống ghi trùng `runId` và giới hạn kích thước lịch sử theo từng monitor (`schedule/checkMonitor.atl`)**
   - Kiểm tra trùng `runId` trước khi thêm bản ghi mới để đảm bảo retry không tạo bản ghi lặp.
   - Giới hạn tối đa 500 bản ghi gần nhất cho mỗi tệp `uptime/checks/<monitorId>.json`.
5. **Đồng bộ đường dẫn dọn dẹp lịch sử (`schedule/cleanupHistory.atl`)**
   - Trước đây chỉ dọn tệp cũ `uptime/checks.json` trong khi `checkMonitor.atl` ghi vào `uptime/checks/<monitorId>.json`.
   - Đã cập nhật để dọn cả tệp cũ lẫn từng tệp trong `uptime/checks/` thông qua `OsCloud.list("uptime/checks")` (giải mã chuỗi JSON trả về), bỏ qua an toàn nếu dữ liệu hỏng.

### Trạng thái đồng bộ bundle
- Đã chạy `npm run sync:bundles` và `npm run check:bundles` để đồng bộ `uptime-monitor.webos-project.json`.

### Hạng mục còn lại
- Chưa có cơ chế atomic append / transaction phía server cho trường hợp nhiều execution cùng cập nhật đồng thời một monitor hoặc `uptime/incidents.json`.
- Chưa kiểm thử tích hợp với live Scheduler Server và Supabase Cloud.
- Không có phiên đăng nhập trình duyệt để đọc/sửa trực tiếp `~/Apps/calculator` và `~/Apps/focus-clock`, do đó giữ nguyên mã nguồn cá nhân và không dựng lại từ snapshot cũ.

## 2. Calculator & Focus Clock

- Cả hai template trong Studio đã biên dịch và chạy pass trong bộ kiểm thử `npm run test:autolang` trên `autolang-compiler@0.0.36` (bao gồm GUI và CLI cho Calculator, GUI + lưu AppData cho Focus Clock).
- Trong môi trường hiện tại không có phiên đăng nhập trình duyệt để ghi trực tiếp vào `~/Apps/calculator` và `~/Apps/focus-clock`. Cần thực hiện refactor chi tiết trực tiếp trên source mới nhất của người dùng khi có quyền truy cập `~/Apps`.
