# `src/apps/native/studio/hooks/` — hook quản lý bộ đệm và lưu tệp trong App Studio

Các hook React xử lý tải lại tệp khi thay đổi từ bên ngoài, đóng tab an toàn, tự lưu và lưu toàn bộ tệp đang mở.

## Cách hoạt động

### Thay đổi từ bên ngoài

- Studio đọc lại tệp đang mở khi cửa sổ lấy lại tiêu điểm hoặc khi hệ thống tệp báo thay đổi.
- Nếu có bản nháp khác với cả bản đã lưu và bản ngoài, Studio yêu cầu giải quyết xung đột trước khi lưu. Khi đóng Studio với xung đột, bản nháp được lưu riêng thành `~/Documents/*.draft.txt`.
- Đóng một tab còn nội dung chưa lưu sẽ lưu tệp trước (`saveAndCloseTab`). Nếu lưu thất bại hoặc có xung đột, tab vẫn mở để không mất bản nháp. `closeTab` chỉ dùng khi tệp đã bị xóa hoặc gỡ khỏi dự án.
- Khi tệp hoặc thư mục được đổi tên hay di chuyển ở Studio, Tệp tin hoặc Terminal, sự kiện `movedTo` của `osFs` đưa tab, bản nháp và thư mục dự án sang đường dẫn mới (`moveOpenBuffers`, `movedPath` trong `studio-state.ts`). Khi tệp bị xóa từ bên ngoài, tab không có bản nháp tự đóng (`cleanBuffersUnder`), tab còn bản nháp vẫn mở.
- Tải lại hoặc đóng trang khi còn bản nháp chưa lưu thì trình duyệt hỏi lại; đóng cửa sổ Studio vẫn tự lưu.

### Tự lưu và lưu tất cả

- `saveAllFiles` lưu tiếp các tệp còn lại khi một tệp lỗi hoặc xung đột, rồi trả `false` và giữ thông báo lỗi. `decideSave` trong `studio-state.ts` quyết định ghi, báo xung đột hay báo tệp đã bị xóa.
- Khi tệp đã bị xóa ở nơi khác, tự lưu không tạo lại tệp. `Ctrl+S` trong tab đó hoặc đóng tab ghi bản nháp thành tệp mới. Chọn "giữ bản của tôi" trong hộp thoại xung đột sẽ hẹn lại tự lưu.
- `use-studio-compiler.ts` chạy kiểm tra cú pháp/kiểu trong Web Worker; khi không có lỗi biên dịch, hook tự chạy thêm kiểm tra tĩnh `AL_LINT_*` qua `lintAutolangInWorker` và gộp vào danh sách chẩn đoán của Studio.
