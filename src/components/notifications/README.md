# `src/components/notifications/` — toast gắn nguồn

Hiển thị thông báo toast có nhãn nguồn do hệ điều hành sinh để chống giả mạo từ ứng dụng sandbox.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `SourceToast.tsx` | Khung toast: icon theo mức, dòng nguồn do OS sinh |
| `notify.tsx` | `notifyFromApp(manifest, level, message)`, `notifySystem(level, message)` |
| `Toaster.tsx` | Cấu hình sonner (`unstyled`, góc trên phải; offset `38 px` desktop / `76 px` mobile để không che title bar) |

## Hợp đồng và giới hạn

- Nhãn `[Hệ thống]` / `[Nguồn: <Tên App> • Wasm]` luôn được tạo từ `manifest`, không nhận chuỗi nhãn từ tool.
- `sanitizeToolMessage()` xóa mọi chuỗi giống nhãn trong nội dung tool, xóa ký tự điều khiển, gộp khoảng trắng và cắt `240` ký tự.
- `notifyFromApp` giới hạn tần suất hai lớp: trong Worker (`10` lần / `5 s`) và trong shell (`6` lần / `4 s` mỗi instance).
- Toast của hệ thống (lỗi boot, lỗi UI, watchdog) luôn hiển thị, không bị giới hạn tần suất.
