# `public/apps/assistant/` — ứng dụng Trợ lý

Theo dõi danh sách việc hằng ngày ở tab **Hôm nay** (tick việc trong ngày, xem 14 ngày qua, nhắc buổi tối) và giao việc bằng ngôn ngữ tự nhiên để đặt lịch nhắc việc hoặc tìm chủ đề đọc mỗi ngày.

## Nội dung

- `main.atl`: trạng thái, bốn tab (**Hôm nay**, **Giao việc**, **Lịch của tôi**, **Chủ đề**) và xử lý kết quả bất đồng bộ.
- `lib/habits.atl`: đồng bộ giờ máy chủ và tải danh sách/dấu tick cùng lúc (chỉ tải lại nếu ngày của máy chủ khác máy), lưu kế hoạch và lịch nhắc buổi tối.
- `lib/habit-views.atl`: giao diện tab **Hôm nay**.
- `lib/week.atl` (`WeekDesk`): đọc số liệu `shared/week-stats.json` của Nhật ký qua `cloud.readShared` và tính toán tổng hợp tuần (so cùng số ngày với tuần trước, lỗi lặp từ 2 ngày trở lên, gợi ý theo luật ưu tiên).
- `lib/week-views.atl`: thẻ **Tuần này** (hoặc **Tuần trước** vào thứ Hai) trong tab **Hôm nay**.
- `lib/ai.atl`: câu lệnh hệ thống và đọc câu trả lời của AI.
- `lib/clock.atl`: giờ Việt Nam.
- `lib/views.atl`: ba tab **Giao việc**, **Lịch của tôi**, **Chủ đề**.
- `shared/habits.atl`: kiểu dữ liệu, kiểm tra `plan.json` (kể cả liên kết Nhật ký) và logic lịch sử dùng chung cho app và schedule `habitRemind`.
- `shared/models.atl`: kiểu dữ liệu và luật kiểm tra, dùng chung cho app và schedule.
- `schedule/`: ba việc chạy trên máy chủ (`assistantRemind`, `assistantTopic`, `habitRemind`).

## Cách hoạt động

- Ở tab **Hôm nay**, khi thêm hoặc sửa việc có thể chọn tự tick theo một trong ba lựa chọn: **Không**, **Nhật ký hôm nay** (`journal`), hoặc **Bài luyện TOEIC** (`practice` — nhãn "Tự tick khi làm xong bài luyện TOEIC trong Nhật ký"). Mỗi việc gắn tối đa một liên kết.
- Trợ lý chỉ đọc thư mục tương ứng khi có việc dùng liên kết đó, qua quyền `cloud.readShared`:
  - `shared/done/YYYY-MM/DD.txt` cho **Nhật ký hôm nay**.
  - `shared/practice-done/YYYY-MM/DD.txt` cho **Bài luyện TOEIC**.
- Lỗi đọc một nguồn không ảnh hưởng nguồn còn lại; trong `habitRemind`, mỗi nguồn được kiểm tra tối đa một lần và dấu không đọc được được xem là chưa rõ (`unknown`).
- Ở tab **Chủ đề**, bấm **Viết về chủ đề này** để ghi chủ đề vào `shared/journal-topic.json` rồi mở ứng dụng Nhật ký.
- Trong tab **Hôm nay**, khi dữ liệu 14 ngày đã nạp xong, thẻ **Tuần này** (thứ Hai là **Tuần trước**) hiện ngay dưới **Việc cần làm hôm nay** và trên **14 ngày qua**. Nếu thiếu hoặc cũ số liệu từ Nhật ký, thẻ hiển thị thông báo và nút **Mở Nhật ký**.

## Hợp đồng và giới hạn

- AI chỉ chọn trong hai loại việc có sẵn, không viết mã chạy trên máy chủ: `assistantRemind` (gửi thông báo nhắc, tối đa `20` lịch) và `assistantTopic` (tìm chủ đề, lưu `topics/<ngày>/<taskName>.json` rồi báo, tối đa `3` lịch).
- Danh sách việc nằm ở `habits/plan.json`; mỗi lần tick là một tệp `habits/ticks/<YYYY-MM>/<DD>-<mã việc>.txt` nên hai máy không ghi đè nhau.
- Ngày lấy theo giờ máy chủ và chỉ tick được hôm nay; ngày đến lịch mà không có tệp tick được tính là bỏ lỡ.
- `habitRemind` chỉ đọc dữ liệu và báo buổi tối nếu còn việc chưa tick.
- `assistantTopic` có quyền `ai.public`: chỉ gửi sở thích đã nhập cho việc đó và tên chủ đề cũ, có thể tới nhà cung cấp miễn phí.

## Cấu hình

1. Mở app trong App Studio và triển khai ba schedule `assistantRemind`, `assistantTopic`, `habitRemind`.
2. Loại **Tìm chủ đề** và nút **Đề xuất lịch** cần máy chủ có `AI_API_KEY`. Nhắc việc bằng **Tự đặt lịch** và tab **Hôm nay** không cần khóa này.
