# `src/components/` — UI do OS sở hữu

Tool không render React. Nó gửi JSON schema, và các component ở đây vẽ ra bằng thành phần tin cậy của OS.

| Thư mục | Nội dung |
| --- | --- |
| `shell/` | Desktop, icon trên màn hình, menu chuột phải, menu bar, dock, cửa sổ, mobile workspace, boot screen, widget desktop |
| `launcher/` | Spotlight launcher (tìm, chọn bằng bàn phím) |
| `ui-renderer/` | `SchemaRenderer` — hiện thực `os.ui.render()` |
| `notifications/` | Toast gắn nguồn, chống giả mạo nhãn |

Native apps (Files, Editor, Terminal, Store, Settings, Nhật ký hệ thống) nằm ở `src/apps/native/`, không render qua schema JSON.

Quy tắc chung:

- Mọi component là client component (`"use client"`), chỉ đọc state qua selector zustand.
- App sandbox không tự gọi `Worker`; dùng `app-host-manager` (`openApp`, `closeApp`, `dispatchToolEvent`). Native app nằm ở `src/apps/native/` và dùng chung `osFs` trong `src/lib/os-fs.ts`.
- Text từ tool luôn render như text (không `dangerouslySetInnerHTML`).
- Token hình ảnh nằm ở `src/app/globals.css` (`--os-bg`, `--os-surface`, `--os-line`, `--os-accent`, `--os-traffic-*`). Component mới dùng class `os-*` thay vì màu rời, để đổi theme chỉ sửa một chỗ.
- Hướng hình ảnh hiện tại là nền sáng (light): wallpaper pastel, icon app trên desktop, menu bar trên, dock kính mờ gọn dưới, traffic lights, cửa sổ bo góc, menu chuột phải dùng chung, Spotlight launcher và widget desktop (đồng hồ, bộ nhớ).
- Title bar do OS vẽ; badge trạng thái lấy từ store, không bao giờ từ text của tool.
