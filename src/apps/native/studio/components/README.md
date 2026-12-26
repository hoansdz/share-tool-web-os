# `src/apps/native/studio/components/` — các thành phần giao diện App Studio

Thư mục chứa các thanh công cụ, bảng điều khiển, hộp thoại và khung xem trước dùng trong App Studio.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `StudioHeader.tsx` | Thanh tiêu đề gồm các thao tác chính (**Build**, **Chạy**) và menu mở rộng |
| `StudioCommandPalette.tsx` | Bảng lệnh và mở nhanh tệp |
| `StudioOutline.tsx` | Cây cấu trúc biểu tượng (outline) theo tệp đang mở |
| `StudioDiffView.tsx` | Giao diện so sánh khác biệt tệp |
| `StudioGitPanel.tsx` | Bảng thao tác Git từ xa (đối chiếu, kéo, đẩy) |
| `StudioLivePreview.tsx` | Khung xem trước trực tiếp dùng `EmbeddedAppHost` và `SchemaRenderer` |
| `StudioWidgetInspector.tsx` | Bảng xem thông tin widget trong chế độ xem trước |
| `StudioDialogs.tsx` | Hộp thoại tạo ứng dụng từ mẫu và các thao tác dự án cơ bản |
| `StudioIdeDialogs.tsx` | Các hộp thoại phụ của trình soạn thảo (tạo tệp, đổi tên, xác nhận xung đột) |
| `AutolangDocsDialog.tsx` | Hộp thoại hiển thị tài liệu Autolang tích hợp từ `autolang-docs.ts` |
