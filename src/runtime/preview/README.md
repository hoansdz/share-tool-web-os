# `src/runtime/preview/` — quản lý Live Preview

Điều phối phiên xem trước trực tiếp cho App Studio (hỗ trợ gắn trong khung Studio hoặc tách thành cửa sổ Desktop) và lưu/khôi phục trạng thái tạm thời của phiên preview.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `preview-manager.ts` | Quản lý vòng đời `PreviewSessionState`, đăng ký sự kiện ngoài cho `EmbeddedAppHost`, đồng bộ cửa sổ tách rời và tải lại phiên |
| `state-persistence.ts` | Lưu/đọc/xóa bản chụp trạng thái (`RuntimeStateSnapshot`) trong `localStorage` kèm bộ lọc khóa nhạy cảm |
| `preview-backend-and-persistence.test.ts` | Kiểm thử backend preview và cơ chế lưu/khôi phục trạng thái |

## Hợp đồng và giới hạn

- Khóa lưu trữ theo tiền tố `webos:studio-preview:<userId>:<projectId>:<sessionId>`.
- Phiên bản bản chụp `SNAPSHOT_VERSION = 1`.
- Giới hạn `256 KB` mỗi bản chụp (`MAX_SNAPSHOT_BYTES`) và tối đa `20` bản chụp (`MAX_STORED_SNAPSHOTS`); bản cũ nhất được dọn trước.
- Tự động loại bỏ các khóa khớp biểu thức nhạy cảm (`token`, `password`, `passwd`, `secret`, `credential`, `apikey`, `api_key`, `bearer`, `authorization`, `cookie`).

## Kiểm thử

- `src/runtime/preview/preview-backend-and-persistence.test.ts`
