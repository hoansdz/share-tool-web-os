# `public/apps/uptime-monitor/` — ứng dụng Uptime Monitor

Ứng dụng Autolang quản lý, kiểm tra và giám sát trạng thái website, API và server theo chu kỳ thông qua **WebOS Scheduler**.

## Nội dung

```text
public/apps/uptime-monitor/
├── manifest.json
├── main.atl
├── lib/
│   ├── store.atl
│   └── views.atl
├── shared/
│   ├── models.atl
│   ├── formatting.atl
│   ├── statistics.atl
│   ├── alerts.atl
│   └── report.atl
└── schedule/
    ├── checkMonitor.atl
    ├── checkMonitor.manifest.json
    ├── cleanupHistory.atl
    ├── cleanupHistory.manifest.json
    ├── weeklyReport.atl
    ├── weeklyReport.manifest.json
    └── libs/
        ├── HttpChecker.atl
        └── IncidentManager.atl
```

## Cách hoạt động

- Quản lý monitor (thêm, sửa, tạm dừng, tiếp tục, xóa) không chặn giao diện qua các lệnh `*Async` của `OsScheduler` và `Scheduler`.
- Trạng thái kết nối Scheduler (`Đang kết nối`, `Đã kết nối`, `Chưa kết nối`) và thời điểm đồng bộ gần nhất được giữ qua `rememberSaveable`; khi mở ứng dụng sẽ hiển thị dữ liệu cục bộ ngay và làm mới ở nền (tối đa 8 yêu cầu lấy kết quả cùng lúc).
- Lịch chạy trên máy chủ cả khi app đóng. Khi mở app hoặc có lượt mới, app tải danh sách monitor từ `uptime/monitors.json`, nhật ký `uptime/checks/<monitorId>.json` (mặc định 500 lượt mỗi monitor) và `uptime/incidents.json` từ `OsCloud` rồi gộp vào dữ liệu trên máy (tối đa 2.000 lượt). Khi khôi phục từ Cloud, các mục đang chờ tạo/sửa/xóa trên máy (`PENDING_CREATE`, `PENDING_UPDATE`, `PENDING_DELETE`) luôn được giữ nguyên.
- Mọi thay đổi monitor (tạo, sửa, tạm dừng, tiếp tục, xóa) được ghi lên `uptime/monitors.json` theo cơ chế gộp lượt ghi (`monitorsDirty`) để tránh ghi đè dữ liệu mới hơn.
- Khi làm mới hoặc đồng bộ lại Scheduler, app phân tích danh sách tác vụ `checkMonitor` từ Scheduler: tự dựng lại monitor còn thiếu ngay cả khi chưa có `uptime/monitors.json` trên Cloud (bỏ qua tác vụ kiểm tra thử), và đồng bộ trạng thái bật/tắt (`enabled`) cho các monitor `SYNCED` khi bị thay đổi từ ứng dụng Lịch chạy.
- Tab **Monitors** được tách riêng khỏi **Tổng quan**, chỉ tập trung vào quản lý monitor (số lượng tóm tắt, bộ lọc trạng thái và danh sách thao tác).
- Khi mở **Cài đặt**, app kiểm tra trạng thái tác vụ `cleanupHistory` (`uptime-cleanup-daily`) và hiển thị trực tiếp (`Đã bật hằng ngày`, `Chưa bật`, `Không rõ` hoặc `Đang kiểm tra`).
- Bật `"keepAlive": true` trong `manifest.json` (phiên bản `1.2.0`) để giữ ứng dụng sống giữa các sự kiện và giảm chi phí dựng lại giao diện; không lưu `Widget` trong trường của ứng dụng.
- App luôn mở ở **Tổng quan** nếu lần trước đóng ở **Cài đặt**; các trang khác được nhớ lại.
- **Cài đặt > Lưu lịch sử kiểm tra** bật/tắt việc lưu từng lượt và chọn giữ 50–1.000 lượt gần nhất cho mỗi monitor. Lựa chọn cùng quy tắc cảnh báo (`notifyOnDegraded`, `remindMinutes`, `alerts`) được ghi vào `uptime/settings.json` trên `OsCloud` mỗi khi lưu cài đặt, tạo/sửa/xóa monitor hoặc chạy **Đồng bộ lịch** / **Đồng bộ lại Scheduler**, để các tác vụ `checkMonitor` hiện có áp dụng ngay mà không cần tạo lại lịch.
- **Quy tắc cảnh báo phía máy chủ**: `checkMonitor` tuân thủ `notifyDown`, `notifyRecovery` và ngưỡng **Báo sau số lượt lỗi liên tiếp** (1/2/3 lượt, mặc định 1) của từng monitor. Sự cố vẫn mở ngay từ lượt lỗi đầu tiên để tính đúng thời gian gián đoạn; chỉ thông báo mới chờ đủ ngưỡng.
- **Nhắc lại khi vẫn còn lỗi** (toàn cục: Tắt / 30 phút / 1 giờ / 3 giờ / 6 giờ): khi monitor vẫn lỗi và đã từng báo trước đó, máy chủ gửi nhắc lại sau mỗi chu kỳ (dung sai 30 giây). Không gửi nhắc lại khi `notifyDown` đang tắt.
- **Phục hồi & phản hồi chậm**: thông báo phục hồi chỉ gửi khi `notifyRecovery` bật và sự cố đã được báo hoặc đã đạt ngưỡng lỗi. Thông báo phản hồi chậm (`DEGRADED`) chỉ gửi khi `notifyOnDegraded` bật, ngay lúc chuyển sang `DEGRADED` và không trùng với lượt đóng sự cố.
- Logic quyết định cảnh báo được đặt trong module thuần `shared/alerts.atl`, dùng chung giữa `checkMonitor` và thông báo trong ứng dụng (ứng dụng không tự gửi nhắc lại).
- Mỗi monitor tự thử lại 0–3 lần (mặc định 2) ngay trong cùng một lượt trước khi báo ngừng hoạt động.
- Khi đóng biểu mẫu hoặc đổi URL, yêu cầu kiểm tra kết nối đang chờ sẽ được hủy.
- Báo URL sai ngay khi nhập trong biểu mẫu monitor.
- Kiểm tra kết nối trực tiếp từ **Scheduler Server** trước khi lưu (không gọi từ trình duyệt).
- Chu kỳ **Chỉ khi tôi bấm** không tạo tác vụ định kỳ; app chỉ gửi yêu cầu khi bạn bấm **Kiểm tra ngay**, nên không có độ phủ và máy chủ không tự báo khi trang ngừng hoạt động.
- Sau **Kiểm tra ngay** hoặc **Kiểm tra kết nối**, app hỏi kết quả mỗi 2 giây đến khi có, hoặc quá thời gian chờ của monitor cộng 30 giây.
- Giám sát định kỳ bằng tác vụ nền `schedule/checkMonitor.atl` với tên ổn định `uptime-<monitorId>`.
- Thống kê uptime 24 giờ, 7 ngày, 30 ngày, độ trễ trung bình, P50, P95 và độ phủ giám sát (monitoring coverage).
- Quản lý sự cố tự động (mở khi xác nhận ngừng hoạt động, gộp số lần lỗi liên tiếp, đóng khi phục hồi).
- Biểu đồ phản hồi (`Chart(ChartType.AREA)`) và dải trạng thái uptime (`Sparkline`).
- Báo tới điện thoại và máy tính đã bật thông báo khi một sự cố mở ra và khi dịch vụ chạy lại, kể cả lúc WebOS đang đóng (`OsNotify`, mỗi sự cố chỉ báo một lần cho mỗi thay đổi).
- **Kiểm tra chữ trong trang (tùy chọn)**: với phương thức `GET`, monitor có thể yêu cầu nội dung phản hồi (trong 256 KB đầu) phải chứa một chuỗi chữ (không phân biệt hoa thường, tối đa 200 ký tự). Không lưu và không ghi nhật ký nội dung trang. Thiếu chữ báo `TEXT_MISSING` (thử lại như lỗi khác); nội dung không phải văn bản báo `UNSUPPORTED_CONTENT` (không thử lại).
- **Thống kê ngày và báo cáo tuần**: mỗi lượt `checkMonitor` (không phải gửi thử) cập nhật `uptime/daily/<monitorId>.json` (21 ngày gần nhất theo giờ Việt Nam, luôn ghi kể cả khi tắt lưu từng lượt, tự khởi tạo từ `uptime/checks/<monitorId>.json` nếu chưa có). Lịch `schedule/weeklyReport.atl` chạy lúc 8:00 sáng thứ Hai (hoặc chạy thử từ Cài đặt) ghi `uptime/reports/weekly.json` (bản thử ghi `uptime/reports/trial.json`) và gửi một thông báo tóm tắt.
- Tích hợp Notification Center của WebOS và lưu lịch sử thông báo cục bộ.

### Tính toán uptime và sự cố

- Công thức ưu tiên theo thời lượng quan sát được: chỉ tính các mẫu `UP`, `DEGRADED`, `DOWN`.
- `DEGRADED` (phản hồi chậm hơn ngưỡng cấu hình) vẫn được tính là truy cập được.
- `PAUSED` và `UNKNOWN` không bị tính sai thành thành công hoặc thất bại.
- Độ phủ giám sát (coverage) phản ánh tỷ lệ mẫu thực tế so với số lần kiểm tra kỳ vọng trong 24 giờ.

### Mở trong App Studio

Ứng dụng có cấu trúc dự án chuẩn (`manifest.json`, `main.atl`, `lib/`, `shared/`, `schedule/`), có thể mở trực tiếp trong App Studio để chỉnh sửa, biên dịch kiểm tra và triển khai lại lịch chạy.

## Hợp đồng và giới hạn

### Quyền và bảo mật

- `ui`, `notifications`: hiển thị giao diện và thông báo sự cố/phục hồi.
- `cloud.read`, `cloud.write`: lưu trạng thái và lịch sử sự cố qua `OsCloud` khi backend cấu hình Supabase.
- `network` (trong `schedule/checkMonitor.manifest.json`): cho phép Scheduler Server gửi yêu cầu GET/HEAD qua `OsHttp`.
- `cache` (trong `schedule/checkMonitor.manifest.json`): lưu trạng thái gần nhất vào `OsCache`.
- `notify` (trong `schedule/checkMonitor.manifest.json`): gửi thông báo tới thiết bị của bạn.
- Bảo vệ SSRF phía server qua `OsHttp` (`internal/httpguard`): chỉ cho phép HTTP/HTTPS, kiểm tra IP sau phân giải DNS, chặn địa chỉ nội bộ/metadata, giới hạn thời gian và dung lượng phản hồi.

### Chính sách lưu trữ dữ liệu

- Kết quả kiểm tra chi tiết: không quá số lượt đã chọn trong Cài đặt.
- Cấu hình monitor: giữ đến khi người dùng xóa.
- Nút **Bật dọn dẹp hằng ngày** kích hoạt tác vụ `schedule/cleanupHistory.atl` (`uptime-cleanup-daily`) để xóa lượt kiểm tra cũ hơn 7 ngày và sự cố đã đóng cũ hơn 90 ngày; trạng thái được kiểm tra tự động mỗi khi mở **Cài đặt**.

## Cấu hình

### Giám sát bên ngoài

- Endpoint công khai: `GET /health` (mặc định cấu hình trong project: `https://share-tool-web-os.onrender.com/health`).
- Có thể dùng dịch vụ bên ngoài kiểm tra `GET /health` để nhận cảnh báo khi Scheduler ngừng phản hồi.
- Thông tin vận hành chi tiết (worker, pending task, uptime server) nằm tại endpoint có xác thực `GET /v1/metrics`.

### Xử lý sự cố thường gặp

- **Scheduler chưa kết nối**: kiểm tra cấu hình URL/token của Scheduler Server và nhấn **Đồng bộ lịch**.
- **Yêu cầu bị từ chối (`RESTRICTED_DESTINATION`)**: URL đích là địa chỉ nội bộ, localhost hoặc metadata endpoint nên bị chặn bởi `OsHttp`.
- **Tệp dữ liệu không đọc được**: nội dung gốc được `OsData.readJson`/`readJsonList` chép sang `<tên tệp>.unreadable` trong `OsData` trước khi app bắt đầu lại từ danh sách trống.
- **Thiếu quyền `network`**: đảm bảo `schedule/checkMonitor.manifest.json` có khai báo `"permissions": ["network", ...]`.
- **Không lưu được lên `OsCloud`**: kiểm tra biến môi trường `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` trên Scheduler Server; ứng dụng vẫn lưu cục bộ qua `OsData`.
