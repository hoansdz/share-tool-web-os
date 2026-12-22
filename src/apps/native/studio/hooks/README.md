
### Thay đổi từ bên ngoài

Studio đọc lại file đang mở khi cửa sổ lấy lại tiêu điểm hoặc khi hệ thống file báo thay đổi. Nếu có bản nháp khác với cả bản đã lưu và bản ngoài, Studio yêu cầu giải quyết xung đột trước khi lưu. Khi đóng Studio với xung đột, bản nháp được lưu riêng thành `~/Documents/*.draft.txt`. Lưu các bản nháp liên quan trước khi kéo Git, nhập lại dự án hoặc chạy lại app.

Đóng một tab còn nội dung chưa lưu sẽ lưu tệp trước (`saveAndCloseTab`). Nếu lưu thất bại hoặc có xung đột, tab vẫn mở để không mất bản nháp. `closeTab` chỉ dùng khi tệp đã bị xóa hoặc gỡ khỏi dự án.

Khi tệp hoặc thư mục được đổi tên hay di chuyển, ở Studio, Tệp tin hoặc Terminal, sự kiện `movedTo` của `osFs` đưa tab, bản nháp và thư mục dự án sang đường dẫn mới (`moveOpenBuffers`, `movedPath` trong `studio-state.ts`). Khi tệp bị xóa từ bên ngoài, tab không có bản nháp tự đóng (`cleanBuffersUnder`), tab còn bản nháp vẫn mở.

Tải lại hoặc đóng trang khi còn bản nháp chưa lưu thì trình duyệt hỏi lại. Đóng cửa sổ Studio vẫn tự lưu như trước.
