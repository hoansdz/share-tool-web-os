# `src/components/launcher/` — Spotlight launcher

`Launcher.tsx` là overlay (`launcherOpen` trong store) phỏng Spotlight của macOS:

- Ô tìm kiếm lớn căn giữa phía trên, nền tối mờ overlay, card bo góc kính mờ nền sáng.
- Danh sách lấy từ `listBuiltInApps()`; tên/mô tả lấy từ manifest đã đăng ký (fallback nhãn tĩnh).
- Mỗi dòng có icon gradient, tên app, mô tả và nhãn engine (`Native`, `Autolang`, `QuickJS`). Dòng được chọn có nền accent.
- Điều khiển bàn phím: gõ để lọc, `↑`/`↓` đổi dòng, `Enter` mở app, `Escape` đóng.
- Đóng cũng bằng click nền hoặc khi mở app (store tự set `launcherOpen: false`); không cần nút X.
- Không tải nội dung app khi mở launcher: chỉ manifest (~1 KB) đã có trong cache.

Thêm app: sửa `DESCRIPTORS` trong `src/apps/registry.ts`, icon desktop, launcher và Cài đặt tự cập nhật; dock chỉ hiện app được ghim hoặc đang chạy.

Tìm kiếm bỏ qua dấu tiếng Việt và chữ hoa/thường qua `foldSearchText` (`src/lib/search-text.ts`): gõ `may tinh` tìm được "Máy tính".

Nút xóa ứng dụng gọi `requestUninstallApp()` nên luôn hỏi xác nhận.
