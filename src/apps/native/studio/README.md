
### Xác nhận kết quả biên dịch

Studio và Vitest báo lỗi nếu thiếu file khởi động, `compile()` trả về false hoặc `hasCompilerError()` trả về true, kể cả khi compiler không gửi chi tiết lỗi.

### Kiểm tra app đã lưu

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

### Thay đổi từ bên ngoài

Studio đọc lại file đang mở khi cửa sổ lấy lại tiêu điểm hoặc khi hệ thống file báo thay đổi. Nếu có bản nháp khác với cả bản đã lưu và bản ngoài, Studio yêu cầu giải quyết xung đột trước khi lưu. Khi đóng Studio với xung đột, bản nháp được lưu riêng thành `~/Documents/*.draft.txt`. Lưu các bản nháp liên quan trước khi kéo Git, nhập lại dự án hoặc chạy lại app.


### Tích hợp Schedule trong Studio

- `autolang-check.ts` tự động nhận diện thư mục `schedule/` và `shared/` trong dự án: xác thực manifest và JSON Schema, kiểm tra ranh giới import trực tiếp và gián tiếp, biên dịch riêng từng file `schedule/*.atl` theo target `schedule` (không có UI SDK) và sinh Client SDK (`Scheduler`, `OsScheduler`, `ScheduleTrigger`) trong bộ nhớ khi kiểm tra ứng dụng UI.
- Dự án không có `schedule/` và `shared/` tiếp tục biên dịch như trước.
- Module `src/apps/native/studio/scheduler/` cung cấp mẫu script/manifest mặc định, gợi ý mã theo target (`Scheduler.*`, `getInput().*`, `OsTask.*`), dịch vụ triển khai (`deploy-service.ts`), hộp thoại chạy Schedule sinh form từ schema (`RunScheduleDialog.tsx`) và bảng quản lý tác vụ realtime SSE (`StudioScheduleDashboard.tsx`).
- Thanh bảng dưới (`StudioBottomPanel.tsx`) bổ sung tab **Schedule** hiển thị danh sách tác vụ, trạng thái, tiến độ, dung lượng lưu trữ, nhật ký, lịch sử, kết quả và các thao tác hủy/chạy lại/xóa.
- Ứng dụng mẫu đầy đủ đặt tại `scheduler-demo/` (gồm `main.atl`, `schedule/calculate.atl`, `schedule/dailyReport.atl`, `shared/utils.atl` và các manifest).
- Explorer tự động nhận diện thư mục đang thao tác chuột phải (`schedule`, `shared`, `components`) chỉ khi thư mục nằm trong dự án (có `manifest.json`) để hiển thị thao tác tạo phù hợp; riêng thư mục `schedule` có thao tác tạo nhanh cả 2 tệp mẫu (`<ten>.atl` và `<ten>.manifest.json`).

### Kiểm tra lỗi dự án trong Studio

- Thanh công cụ trên cùng và bảng lệnh (`Ctrl+Shift+P`) có nút/lệnh **Kiểm tra lỗi** để kiểm tra xem thư mục hiện tại có nằm trong dự án (có `manifest.json`) hay không và chạy biên dịch kiểm tra toàn bộ dự án.
- Cây thư mục Explorer hiển thị trạng thái dự án hiện tại (**Dự án: `<id>`** hoặc **Ngoài dự án**), đồng thời đánh dấu đỏ các tệp và thư mục chứa lỗi (màu vàng cho cảnh báo) kèm số lượng lỗi.
- Khi không ở trong dự án nào, mục **Vấn đề** và thông báo kiểm tra sẽ nêu rõ cần mở thư mục có `manifest.json` hoặc tạo ứng dụng mới.


## Scheduler

Tab Schedule lưu lựa chọn giữa các phiên. Nâng cấp Notepad++ chỉ thay workspace khớp bản mẫu đã biết.
