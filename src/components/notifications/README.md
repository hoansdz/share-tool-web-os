# `src/components/notifications/` — toast gắn nguồn

| File | Vai trò |
| --- | --- |
| `SourceToast.tsx` | Khung toast: icon theo mức, dòng nguồn do OS sinh |
| `notify.tsx` | `notifyFromApp(manifest, level, message)`, `notifySystem(level, message)` |
| `Toaster.tsx` | Cấu hình sonner (`unstyled`, toast nền sáng khớp theme, góc trên phải kiểu notification; offset 38 px desktop / 76 px mobile để không che title bar) |

## Chống giả mạo

- Nhãn `[Hệ thống]` / `[Nguồn: <Tên App> • Wasm]` được tạo từ **manifest**, không từ text của tool.
- `sanitizeToolMessage()` xóa mọi chuỗi giống nhãn trong nội dung tool, xóa ký tự điều khiển, gộp khoảng trắng, cắt 240 ký tự.
- `notifyFromApp` còn bị giới hạn tần suất hai lớp: trong Worker (10 lần/5 s) và trong shell (6 lần/4 s mỗi instance).
- Toast của system (lỗi boot, lỗi UI, watchdog) luôn hiển thị, không bị rate limit.

Khi thêm loại thông báo mới, **không** nhận chuỗi nhãn từ tool — luôn suy ra từ `manifest.name`.
