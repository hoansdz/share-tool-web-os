# `src/components/launcher/` — Spotlight launcher

`Launcher.tsx` là overlay (`launcherOpen` trong store) phỏng Spotlight của macOS:

- Ô tìm kiếm lớn căn giữa phía trên, nền tối mờ overlay, card bo góc kính mờ nền sáng.
- Danh sách lấy từ `listBuiltInApps()`; tên/mô tả lấy từ manifest đã đăng ký (fallback nhãn tĩnh).
- Mỗi dòng có icon gradient, tên app, mô tả; tệp và lệnh nhanh có thêm nhãn loại, ứng dụng thì không. Dòng được chọn có nền accent.
- Điều khiển bàn phím: gõ để lọc, `↑`/`↓` đổi dòng, `Enter` mở app, `Escape` đóng.
- Đóng cũng bằng click nền hoặc khi mở app (store tự set `launcherOpen: false`); không cần nút X.
- Không tải nội dung app khi mở launcher: chỉ manifest (~1 KB) đã có trong cache.

Thêm app: sửa `DESCRIPTORS` trong `src/apps/registry.ts`, icon desktop, launcher và Cài đặt tự cập nhật; dock chỉ hiện app được ghim hoặc đang chạy.

Tìm kiếm bỏ qua dấu tiếng Việt và chữ hoa/thường qua `foldSearchText` (`src/lib/search-text.ts`): gõ `may tinh` tìm được "Máy tính". Xếp hạng ứng dụng qua `rankApp` (`src/components/launcher/search-rank.ts`): khớp đầu tên (100), đầu từ trong tên (80), chứa trong tên (60), chứa trong mã ứng dụng (40), chứa trong mô tả (10). Thứ tự mặc định: tính nhanh, ứng dụng điểm từ 40 trở lên, tệp (khớp tên trước khớp chỉ đường dẫn), lệnh nhanh, rồi ứng dụng điểm 10; khi bắt đầu bằng `>`, lệnh nhanh đứng đầu. Phần khớp trên tiêu đề được làm nổi bật bằng `<mark>` an toàn khi độ dài chuỗi sau khi bỏ dấu không đổi.

Nút xóa ứng dụng gọi `requestUninstallApp()` nên luôn hỏi xác nhận.
