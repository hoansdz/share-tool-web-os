# `server/internal/cron/` — Tính lịch chạy kế tiếp

Gói này tính thời điểm thực thi UTC tiếp theo cho các loại trigger của bộ lập lịch Autolang.

## Nội dung

- `cron.go`: Kiểu `TriggerSpec`, hàm `ComputeNextRunAt` và `ComputeNextCronRun`.

## Hợp đồng và giới hạn

- Hỗ trợ các loại trigger: `immediate`, `delay`, `at` (định dạng `RFC3339`), `interval` và `cron` (biểu thức 5 trường: phút, giờ, ngày trong tháng, tháng, thứ trong tuần `0`–`6`).
- Trường cron hỗ trợ `*`, danh sách `,`, khoảng `-` và bước `*/n`.
- Với `interval`, nếu `IntervalSeconds < 1` thì mặc định thành `60` giây.
- Với `delay`, nếu `DelaySeconds < 0` thì đặt về `0`.
- `ComputeNextCronRun` quét tối đa `366 * 24 * 60` phút tính từ phút kế tiếp; không tìm thấy thời điểm khớp thì trả `nil`.
- Múi giờ rỗng mặc định là `UTC`. Nếu không tải được `tzdata` cho `Asia/Ho_Chi_Minh`, mã dùng múi giờ cố định `ICT` (`UTC+7`).
