# GET và POST /api/autolang/user-snapshot

Trong development trên localhost, GET trả mã yêu cầu Vitest. POST kiểm tra origin, phiên Supabase và mã yêu cầu trước khi ghi file tạm. GET không trả mã nguồn.

### Kiểm tra app đã lưu

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

GET dùng `X-WebOS-Test: 2` để yêu cầu dữ liệu có cả `schedule/*.manifest.json`. Tab cũ dùng phiên bản 1 nhận HTTP 204 để tránh gửi thiếu cấu hình Scheduler sau khi tải lại mã trong môi trường phát triển.
