# `src/components/` — giao diện do OS sở hữu

Các thành phần giao diện tin cậy của shell WebOS. Tool không render React trực tiếp mà gửi JSON schema để `SchemaRenderer` hiển thị.

## Nội dung

| Thư mục | Nội dung |
| --- | --- |
| `editor/` | Bề mặt soạn thảo mã nguồn dùng chung và hiển thị Markdown — xem [editor/README.md](editor/README.md) |
| `launcher/` | Spotlight launcher (tìm và chọn bằng bàn phím) — xem [launcher/README.md](launcher/README.md) |
| `notifications/` | Toast gắn nguồn, chống giả mạo nhãn — xem [notifications/README.md](notifications/README.md) |
| `shell/` | Desktop, biểu tượng, menu chuột phải, menu bar, dock, cửa sổ, mobile workspace, boot screen, widget desktop — xem [shell/README.md](shell/README.md) |
| `ui-renderer/` | `SchemaRenderer` hiện thực `os.ui.render()` — xem [ui-renderer/README.md](ui-renderer/README.md) |
| `switch.tsx` | Công tắc dùng chung (`Switch`, `SwitchTrack`) cho Cài đặt, Lịch chạy và `SchemaRenderer` |

Ứng dụng native nằm ở `src/apps/native/`, không render qua schema JSON.

## Hợp đồng và giới hạn

- Mọi component là client component (`"use client"`), chỉ đọc state qua selector zustand.
- App sandbox không tự gọi `Worker`; dùng `app-host-manager` (`openApp`, `closeApp`, `dispatchToolEvent`).
- Native app dùng chung `osFs` trong `src/lib/os-fs.ts`.
- Text từ tool luôn render như text (không `dangerouslySetInnerHTML`).
- Token hình ảnh nằm ở `src/app/globals.css` (`--os-bg`, `--os-surface`, `--os-line`, `--os-accent`, `--os-traffic-*`). Component mới dùng class `os-*` thay vì màu rời.
- Title bar do OS vẽ; badge trạng thái lấy từ store, không lấy từ text của tool.
