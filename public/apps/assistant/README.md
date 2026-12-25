# Trợ lý

Theo dõi danh sách việc hằng ngày ở tab **Hôm nay** (tick việc trong ngày, xem 14 ngày qua, nhắc buổi tối) và giao việc bằng ngôn ngữ tự nhiên để đặt lịch nhắc việc hoặc tìm chủ đề đọc mỗi ngày.

## Dùng lần đầu

1. Mở app trong App Studio và triển khai ba schedule `assistantRemind`, `assistantTopic`, `habitRemind`.
2. Loại "Tìm chủ đề" và nút **Đề xuất lịch** cần máy chủ có `AI_API_KEY`. Nhắc việc bằng **Tự đặt lịch** và tab **Hôm nay** thì không cần.

## Tệp

- `main.atl`: trạng thái, bốn tab (`Hôm nay`, `Giao việc`, `Lịch của tôi`, `Chủ đề`) và xử lý kết quả bất đồng bộ.
- `lib/habits.atl`: đồng bộ giờ máy chủ, tải danh sách/dấu tick, lưu kế hoạch và lịch nhắc buổi tối.
- `lib/habit-views.atl`: giao diện tab **Hôm nay**.
- `lib/ai.atl`: câu lệnh hệ thống và đọc câu trả lời của AI.
- `lib/clock.atl`: giờ Việt Nam. `lib/views.atl`: ba tab Giao việc, Lịch của tôi, Chủ đề.
- `shared/habits.atl`: kiểu dữ liệu, kiểm tra `plan.json` (kể cả liên kết Nhật ký) và logic lịch sử dùng chung cho app và schedule `habitRemind`.
- `shared/models.atl`: kiểu dữ liệu và luật kiểm tra, dùng chung cho app và schedule.
- `schedule/`: ba việc chạy trên máy chủ (`assistantRemind`, `assistantTopic`, `habitRemind`).

## Liên kết với Nhật ký

- Ở tab **Hôm nay**, có thể bật **Tự tick khi viết xong Nhật ký** khi thêm hoặc sửa việc (hoặc bấm **Thêm việc Viết nhật ký** khi chưa có việc nào).
- Trợ lý đọc dấu hoàn thành ở `shared/done/YYYY-MM/DD.txt` của ứng dụng Nhật ký (cần quyền `cloud.readShared`).
- Ở tab **Chủ đề**, bấm **Viết về chủ đề này** để ghi chủ đề vào `shared/journal-topic.json` rồi mở ứng dụng Nhật ký.
