# `src/components/shell/` — khung desktop

Chứa các thành phần khung giao diện của hệ điều hành WebOS gồm desktop, menu bar, dock, cửa sổ, mobile workspace, màn hình khởi động và trung tâm thông báo.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `DesktopShell.tsx` | Gốc: boot, chọn layout desktop/mobile theo `useMediaQuery("(max-width: 767px)")`, áp settings (`data-wallpaper`, `data-compact`, `--os-accent`), gắn `pagehide` → `shutdownAll()`, hỏi lại trước khi tải lại trang nếu còn thay đổi chưa lưu |
| `BootScreen.tsx` | Màn hình khởi động nền sáng với logo W và thanh tiến trình khi `bootstrapShell()` chạy |
| `MenuBar.tsx` | Tài khoản, chuông (`NotificationCenter.tsx`), toàn màn hình, tìm kiếm và đồng hồ 24h (`HH:mm`, `tabular-nums`, bấm để hiện/ẩn ngày `dd/MM/yyyy`) |
| `DesktopIcons.tsx` | Biểu tượng mọi app built-in và ứng dụng đã cài ở bên trái desktop (click chọn, double-click/`Enter`/`Space` mở, mũi tên/`Home`/`End`, `Delete` gọi `requestUninstallApp`) |
| `DesktopWindows.tsx` | Lớp riêng (`z-[2]`) hiển thị cửa sổ; cửa sổ "luôn ở trên" không che thanh tác vụ, trình khởi chạy hay hộp thoại hệ thống (`z-[9800]`) |
| `DesktopWidgets.tsx` | Widget bên phải: lời chào + đồng hồ, bộ nhớ cá nhân trên tổng `PERSONAL_STORAGE_BYTES` (`200 MB`, đếm lại tối đa mỗi `500` ms), lối tắt Chẩn đoán và lệnh đồng bộ |
| `ContextMenu.tsx` | Menu chuột phải dùng chung: portal vào `body`, clamp trong viewport, điều khiển bàn phím (`↑`/`↓`/`Home`/`End`/`Enter`/`Esc`) |
| `WindowFrame.tsx` | `react-rnd`: kéo, resize, min/max; lưu rect khi thả tay; giữ nguyên app khi thu nhỏ/phóng to và trả tiêu điểm về ô dùng gần nhất |
| `WindowChrome.tsx` | Khung kính mờ bo góc nền sáng; shadow/viền đổi theo cửa sổ active |
| `TitleBar.tsx` | Ba traffic light bên trái, tên app + tác giả + trạng thái căn giữa, badge sandbox/native bên phải; chuột phải mở menu cửa sổ |
| `AppViewport.tsx` | `.os-app-viewport` (containment); render native app hoặc `SchemaRenderer`; trước màn hình đầu hiện `os-skeleton` có `data-webos-loading` (chờ 0,2 giây mới hiện để không nháy) |
| `MobileWorkspace.tsx` | Lưới ứng dụng điện thoại mở liên kết `/share/<appId>` trong cùng tab |
| `Taskbar.tsx` | Thanh tác vụ dành riêng cho desktop |
| `AppIcon.tsx` | Icon gradient bo góc; lấy biểu tượng và màu từ `resolveAppVisual` (`src/apps/app-visual.ts`) |
| `SharedAppShell.tsx` | Chế độ chia sẻ `/share/<appId>` và `/?shared=<appId>` — chỉ render `AppViewport` và `Toaster` |
| `NotificationCenter.tsx` | Hộp thư thông báo của lịch, mở app tương ứng khi bấm |
| `PushPrompt.tsx` | Hỏi bật thông báo đẩy khi thiết bị chưa đăng ký |

## Cách hoạt động

- Thanh tài khoản hiển thị tên phiên Supabase hoặc "Thiết bị này"; chỉ phiên đã đăng nhập có nút đăng xuất. Trang chia sẻ tải lại khi đăng xuất.
- Kéo cửa sổ chỉ ở `.os-drag-handle` (title bar). Nút traffic light `stopPropagation` ở `pointerDown`; `Alt+Q` đóng cửa sổ đang dùng (vẫn hỏi lại nếu chưa lưu).
- **Đóng tất cả** trên desktop và thanh tác vụ hỏi lại khi còn cửa sổ chưa lưu; **Xóa ứng dụng** luôn hỏi lại.
- Dock chỉ giữ launcher, app đã ghim và app đang chạy. Menu thanh tác vụ không lặp tên app khi tiêu đề cửa sổ đã bắt đầu bằng tên đó.
- `focusWindow` bỏ qua khi cửa sổ đã active và launcher đóng để tránh re-render toàn desktop.
- `NotificationCenter.tsx` tải hộp thư khi mở WebOS và khi quay lại tab. `DesktopShell.tsx` xử lý `/?open=<appId>` và tin nhắn từ service worker; `LoginScreen.tsx` chỉ giữ lại `open` hợp lệ sau khi đăng nhập. Đăng xuất hủy đăng ký thông báo của thiết bị đó.
- `PushPrompt.tsx` tự gửi thông báo thử sau khi bật; bấm **Để sau** thì không hỏi lại trên trình duyệt đó (vẫn bật được trong Cài đặt → Thông báo).

## Hợp đồng và giới hạn

- Cửa sổ thu nhỏ vẫn chạy: app native nghe phím trên `window` phải tự kiểm tra cửa sổ đang active, và `ResizeObserver` phải bỏ qua kích thước `0`.
- Mobile: mỗi cửa sổ là card `w-full snap-center`; vuốt ngang đổi app, thanh đáy phản ánh `activeId`.
- Kiểm tra app đã lưu qua snapshot người dùng: xem [user-snapshot/README.md](../../app/api/autolang/user-snapshot/README.md).
