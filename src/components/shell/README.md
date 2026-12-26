# `src/components/shell/` — khung desktop

Thanh tài khoản hiển thị tên của phiên Supabase hoặc “Thiết bị này”. Chỉ phiên đã đăng nhập có nút đăng xuất. Trang chia sẻ tải lại khi người dùng đăng xuất để bỏ phạm vi đã mở.

| File | Vai trò |
| --- | --- |
| `DesktopShell.tsx` | Gốc: boot, chọn layout desktop/mobile theo `useMediaQuery("(max-width: 767px)")`, áp settings (`data-wallpaper`, `data-compact`, `--os-accent`), gắn `pagehide` → `shutdownAll()`, hỏi lại trước khi tải lại trang nếu còn thay đổi chưa lưu, host menu desktop và quản lý icon đang chọn |
| `BootScreen.tsx` | Màn hình khởi động nền sáng với logo W, thanh tiến trình trong lúc `bootstrapShell()` chạy |
| `MenuBar.tsx` | Tài khoản, chuông (`NotificationCenter.tsx`), toàn màn hình, tìm kiếm và đồng hồ 24h (`HH:mm`, `tabular-nums`, bấm để hiện/ẩn ngày `dd/MM/yyyy`, đồng bộ theo đầu phút và `visibilitychange`) trong thanh tác vụ desktop |
| `DesktopIcons.tsx` | Biểu tượng mọi app built-in và ứng dụng đã cài ở bên trái desktop: click chọn, double-click/`Enter`/`Space` mở, phím mũi tên di chuyển theo vị trí gần nhất, `Home`/`End` đầu/cuối, `Delete` gọi `requestUninstallApp` cho app không mặc định, roving `tabIndex`, có menu riêng |
| `DesktopWindows.tsx` | Vùng hiển thị các cửa sổ trên desktop. Vùng này là một lớp riêng (`z-[2]`), nên `z` của cửa sổ chỉ xếp thứ tự giữa các cửa sổ: cửa sổ "luôn ở trên" không che thanh tác vụ, trình khởi chạy hay hộp thoại hệ thống (`z-[9800]`) |
| `DesktopWidgets.tsx` | Widget bên phải: lời chào + đồng hồ, bộ nhớ cá nhân đã dùng trên tổng `PERSONAL_STORAGE_BYTES` (200 MB, dùng chung với Cài đặt và Tệp tin), lối tắt Chẩn đoán. Menu chuột phải có lệnh đồng bộ, luôn báo kết quả hoặc lỗi |
| `ContextMenu.tsx` | Menu chuột phải dùng chung: portal vào `body`, clamp trong viewport, điều khiển bằng `↑`/`↓`/`Home`/`End`/`Enter`/`Esc`, đóng khi click ngoài |
| `WindowFrame.tsx` | `react-rnd`: kéo, resize, min/max; lưu rect vào store khi thả tay. App được giữ nguyên khi thu nhỏ (chỉ ẩn bằng CSS) và khi phóng to (cùng một phần tử `Rnd`), nên không mất trạng thái trong bộ nhớ. Cửa sổ mở ở trạng thái ẩn chỉ render khi hiện lần đầu. Khi cửa sổ được chọn lại từ thanh tác vụ hoặc bàn phím, tiêu điểm trở về ô dùng gần nhất trong app; nếu chưa có ô nào thì về khung cửa sổ, để chữ không gõ vào cửa sổ phía sau |
| `WindowChrome.tsx` | Khung kính mờ bo góc nền sáng; shadow/viền đổi theo cửa sổ active |
| `TitleBar.tsx` | Ba traffic light bên trái, tên app + author + trạng thái căn giữa, badge sandbox/native bên phải; chuột phải mở menu cửa sổ |
| `AppViewport.tsx` | `.os-app-viewport` (containment); render native app component hoặc schema renderer cho app sandbox. Trước màn hình đầu tiên, hiện khung `os-skeleton` có `data-webos-loading` và nhãn cho trình đọc màn hình |
| `MobileWorkspace.tsx` | Lưới ứng dụng điện thoại mở liên kết /share/<appId> trong cùng tab. Trình duyệt xử lý Back và Forward. |
| `Taskbar.tsx` | Thanh tác vụ dành riêng cho desktop |
| `AppIcon.tsx` | Icon gradient bo góc; glyph co theo kích thước tile (dùng lại trong desktop, dock, launcher và title bar); icon và màu lấy từ `resolveAppVisual` trong `src/apps/app-visual.ts` |

- `SharedAppShell.tsx`: chế độ chia sẻ `/share/<appId>` / `/?shared=<appId>` — đồng bộ auth/settings, `bootstrapShell({ autoOpen: false })`, nạp manifest, báo lỗi nếu thiếu app, chặn mobile không hỗ trợ và chỉ render `AppViewport` + `Toaster` (không chrome OS)

## Quy ước tương tác

- Kéo cửa sổ chỉ ở `.os-drag-handle` (title bar) — không cho kéo từ nội dung app.
- Nút traffic light `stopPropagation` ở `pointerDown` để không kích hoạt kéo; `Minus` thu nhỏ, `Square` phóng to, `X` đóng.
- Cửa sổ inactive vẫn có thể đóng/focus; đèn chuyển xám, tên trên thanh tiêu đề mờ đi và bóng đổ nhẹ hơn để phân biệt active/inactive (`data-active` trong `globals.css`).
- `Alt+Q` đóng cửa sổ đang dùng, vẫn hỏi lại nếu còn thay đổi chưa lưu.
- Danh sách xổ xuống trên trình duyệt hỗ trợ `appearance: base-select` dùng kiểu của WebOS; điện thoại giữ bảng chọn của máy.
- Desktop là nơi khởi chạy chính: double-click, `Enter` hoặc `Space` trên icon mở app; click đơn chỉ chọn, click nền bỏ chọn. Phím mũi tên di chuyển chọn và tiêu điểm tới icon gần nhất theo hình học; `Home`/`End` nhảy tới icon đầu/cuối; `Delete` gọi `requestUninstallApp()` cho ứng dụng không phải mặc định (có hộp thoại xác nhận và kiểm tra quyền gỡ ứng dụng). Roving `tabIndex` chỉ giữ `tabIndex=0` trên icon đang chọn (hoặc icon đầu tiên).
- Dock không liệt kê mọi app: chỉ giữ launcher, app đã ghim và app đang chạy. Ghim/bỏ ghim từ menu chuột phải của icon desktop/dock hoặc trang Ứng dụng trong Cài đặt.
- Chuột phải: nền desktop (launcher, Terminal, ẩn/hiện widget/icon, chế độ gọn, Cài đặt), icon desktop (Mở/Ghim/Đóng), dock (Mở/Thu nhỏ/Ghim/Đóng), title bar (Thu nhỏ/Phóng to/Đóng). Nội dung app giữ menu native của trình duyệt để phục vụ sửa văn bản.
- `ContextMenuProvider` đặt ở gốc shell; mọi menu là portal, focus item đầu, `Escape` trả focus cho control đã mở menu.
- Cửa sổ thu nhỏ vẫn chạy: app native nghe phím trên `window` phải tự kiểm tra cửa sổ của mình đang được dùng, và `ResizeObserver` phải bỏ qua kích thước 0.
- `focusWindow` bỏ qua khi cửa sổ đã active và launcher đóng → không ghi store (tránh re-render toàn desktop).
- Mobile: mỗi cửa sổ là card `w-full snap-center`; vuốt ngang đổi app, thanh đáy phản ánh `activeId`.

## Vị trí so với macOS

Icon app nằm trên desktop (kiểu Windows/Unix), dock đáy chỉ là nơi ghim và theo dõi cửa sổ. Spotlight (`Cmd`/biểu tượng ở menu bar) vẫn tìm được mọi app kể cả khi ẩn icon desktop. Menu bar luôn nằm trên mọi cửa sổ; dock nằm dưới cùng; launcher là overlay mờ kiểu Spotlight ở `src/components/launcher/`.

### Kiểm tra app đã lưu

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

"Đóng tất cả" trên desktop và thanh tác vụ hỏi lại khi còn cửa sổ chưa lưu. "Xóa ứng dụng" luôn hỏi lại.

Menu của thanh tác vụ không lặp tên app khi tiêu đề cửa sổ đã bắt đầu bằng tên đó.

## Thông báo trên thiết bị

`NotificationCenter.tsx` (chuông trên thanh tác vụ và ở đầu màn hình chính trên điện thoại) tải hộp thư thông báo của lịch khi mở WebOS và khi quay lại tab. Bấm một thông báo mở app đã gửi nó. `DesktopShell.tsx` xử lý `/?open=<appId>` và tin nhắn từ service worker khi người dùng bấm thông báo của trình duyệt. `LoginScreen.tsx` chỉ giữ lại tham số `open` hợp lệ sau khi đăng nhập. Đăng xuất sẽ hủy đăng ký thông báo của thiết bị đó.

`PushPrompt.tsx` hỏi bật thông báo khi thiết bị chưa đăng ký: trên màn hình chính của điện thoại và trong bảng thông báo trên máy tính. Bật xong thì tự gửi một thông báo thử. Bấm “Để sau” thì không hỏi lại trên trình duyệt đó; vẫn bật được trong Cài đặt → Thông báo.
