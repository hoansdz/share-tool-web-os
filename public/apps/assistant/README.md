# Trợ lý

Gõ việc cần làm, AI đề xuất một lịch, bạn xem lại và bấm **Đồng ý** thì lịch mới được tạo trên máy chủ. Có thể bấm **Tự đặt lịch** để không dùng AI.

## Dùng lần đầu

1. Mở app trong App Studio và triển khai hai schedule `assistantRemind`, `assistantTopic`.
2. Loại "Tìm chủ đề" và nút **Đề xuất lịch** cần máy chủ có `AI_API_KEY`. Nhắc việc bằng **Tự đặt lịch** thì không cần.

## Tệp

- `main.atl`: trạng thái và xử lý kết quả bất đồng bộ.
- `lib/ai.atl`: câu lệnh hệ thống và đọc câu trả lời của AI.
- `lib/clock.atl`: giờ Việt Nam. `lib/views.atl`: ba tab Giao việc, Lịch của tôi, Chủ đề.
- `shared/models.atl`: kiểu dữ liệu và luật kiểm tra, dùng chung cho app và schedule.
- `schedule/`: hai việc chạy trên máy chủ.
