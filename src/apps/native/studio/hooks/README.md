
### Thay đổi từ bên ngoài

Studio đọc lại file đang mở khi cửa sổ lấy lại tiêu điểm hoặc khi hệ thống file báo thay đổi. Nếu có bản nháp khác với cả bản đã lưu và bản ngoài, Studio yêu cầu giải quyết xung đột trước khi lưu. Khi đóng Studio với xung đột, bản nháp được lưu riêng thành `~/Documents/*.draft.txt`. Lưu các bản nháp liên quan trước khi kéo Git, nhập lại dự án hoặc chạy lại app.

Đóng một tab còn nội dung chưa lưu sẽ lưu tệp trước (`saveAndCloseTab`). Nếu lưu thất bại hoặc có xung đột, tab vẫn mở để không mất bản nháp. `closeTab` chỉ dùng khi tệp đã bị xóa hoặc gỡ khỏi dự án.

Khi tệp hoặc thư mục được đổi tên hay di chuyển, ở Studio, Tệp tin hoặc Terminal, sự kiện `movedTo` của `osFs` đưa tab, bản nháp và thư mục dự án sang đường dẫn mới (`moveOpenBuffers`, `movedPath` trong `studio-state.ts`). Khi tệp bị xóa từ bên ngoài, tab không có bản nháp tự đóng (`cleanBuffersUnder`), tab còn bản nháp vẫn mở.

Tải lại hoặc đóng trang khi còn bản nháp chưa lưu thì trình duyệt hỏi lại. Đóng cửa sổ Studio vẫn tự lưu như trước.

### Tự lưu và lưu tất cả

`saveAllFiles` lưu tiếp các tệp còn lại khi một tệp lỗi hoặc xung đột, rồi trả `false` và giữ thông báo lỗi. `decideSave` trong `studio-state.ts` quyết định ghi, báo xung đột hay báo tệp đã bị xóa.

Khi tệp đã bị xóa ở nơi khác, tự lưu không tạo lại tệp. Ctrl+S trong tab đó, hoặc đóng tab, ghi bản nháp thành tệp mới. Chọn "giữ bản của tôi" trong hộp thoại xung đột sẽ hẹn lại tự lưu.
