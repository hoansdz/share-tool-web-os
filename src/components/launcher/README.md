# `src/components/launcher/` — Spotlight launcher

Overlay tìm kiếm và khởi chạy ứng dụng, tệp và lệnh nhanh bằng bàn phím (`launcherOpen` trong store).

## Cách hoạt động

- Danh sách ứng dụng lấy từ `listBuiltInApps()`; tên và mô tả lấy từ manifest đã đăng ký (không tải mã nguồn app khi mở launcher).
- Điều khiển bàn phím: gõ để lọc, `↑`/`↓` đổi dòng, `Enter` mở, `Escape` hoặc bấm nền để đóng.
- Tìm kiếm bỏ qua dấu tiếng Việt và chữ hoa/thường qua `foldSearchText` (`src/lib/search-text.ts`).
- Xếp hạng ứng dụng qua `rankApp` (`src/components/launcher/search-rank.ts`): khớp đầu tên (`100`), đầu từ trong tên (`80`), chứa trong tên (`60`), chứa trong mã ứng dụng (`40`), chứa trong mô tả (`10`).
- Thứ tự mặc định: tính nhanh, ứng dụng điểm từ `40` trở lên, tệp (khớp tên trước khớp đường dẫn), lệnh nhanh, rồi ứng dụng điểm `10`; khi bắt đầu bằng `>`, lệnh nhanh đứng đầu.
- Phần khớp trên tiêu đề được làm nổi bật bằng `<mark>` khi độ dài chuỗi sau khi bỏ dấu không đổi.
- Nút xóa ứng dụng gọi `requestUninstallApp()` nên luôn hỏi xác nhận.
- Thêm app: sửa `DESCRIPTORS` trong `src/apps/registry.ts`; dock chỉ hiện app được ghim hoặc đang chạy.
