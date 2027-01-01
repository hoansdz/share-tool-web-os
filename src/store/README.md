# `src/store/` — trạng thái desktop

Quản lý trạng thái xác thực, cửa sổ/phiên ứng dụng, cài đặt người dùng và thông báo bằng Zustand.

## Nội dung

- `auth-store.ts`: lấy danh tính từ phiên Supabase; `webos:auth` lưu tùy chọn đồng bộ và quyền tùy chỉnh; khi đăng xuất, store trở về phạm vi cục bộ.
- `shell-store.ts`: giữ toàn bộ trạng thái UI (`apps`, `windows`, `instances`, `order`, `activeId`, `zCounter`, `launcherOpen`) không dùng middleware.
  - Hành động cơ bản: `registerApp`, `openWindow`, `closeWindow`, `focusWindow`, `minimizeWindow`, `restoreWindow`, `toggleMaximize`, `setRect`, `setActive`, `setStatus`, `setSchema`, `setMetrics`, `appendLog`, `markSync`, `setLauncherOpen`.
  - Hành động đa cửa sổ: `openSecondaryWindow`, `closeWindowOnly`, `setWindowVisibility`, `setWindowAlwaysOnTop`, `setWindowEmbedded`, `setWindowSchema`, `cycleFocusWindow` (`Alt+Tab` / `Alt+Shift+Tab`).
- `settings-store.ts`: lưu `localStorage` (`webos:settings`) gồm wallpaper, accent, cỡ chữ Editor/Terminal, `compact`, `showWidgets`, `showDesktopIcons`, `pinnedApps` (lọc theo id built-in, không trùng; mặc định ghim `files` và `terminal`), `backgroundServiceOverrides` (tùy chọn bật/tắt khởi động cùng cho từng dịch vụ nền), `autoStartOverrides` (lựa chọn mở cùng WebOS cho từng app). Action: `setWallpaper`, `setAccent`, `setEditorFontSize`, `setTerminalFontSize`, `setCompact`, `setShowWidgets`, `setShowDesktopIcons`, `setPinnedApps`, `togglePinnedApp`, `setBackgroundServiceEnabled`, `clearAppBackgroundServiceOverrides`, `setAutoStart`, `clearAutoStart`, `reset`.
- `notification-store.ts`: gộp thông báo tạm của phiên đang mở với hộp thư trên máy chủ Scheduler (`/v1/notify/inbox`); đánh dấu đã đọc và xóa được gửi lại máy chủ.

## Cách hoạt động

- `WindowRecord` tách biệt `windowId`, `instanceId` và `appId`, bổ sung `kind` (`main | secondary | dialog | modal | tool | popup | embedded`), `parentWindowId`, `visible`, `alwaysOnTop` và `embedded`. `InstanceRecord` giữ `mainWindowId`, `windowIds` và `windowSchemas`.
- `cycleFocusWindow` đi theo thứ tự mở cửa sổ thay vì z-index; mọi action kích hoạt cửa sổ đều đưa lên trên qua `nextZ()`; thu nhỏ cửa sổ nền không đổi `activeId`.
- `clampWindowsToViewport()` tính từ `unclampedRect ?? rect` để khôi phục kích thước ban đầu khi phóng to lại trình duyệt; `setRect()` và ghim cạnh xóa `unclampedRect`.
- `setStatus` chỉ giữ `error` khi trạng thái là `"error"`; `setStatus(id, "booting")` xóa schema, lỗi và chỉ số của Worker cũ.

## Hợp đồng và giới hạn

- Không đặt `Worker`, DOM node hay promise vào store — chỉ dữ liệu thuần.
- `setSchema` chỉ tạo object mới khi schema thực sự đổi (`SchemaRenderer` dùng `memo`).
- `focusWindow` là no-op nếu cửa sổ đã active để tránh re-render toàn desktop.
- `closeWindow` tính lại `activeId` theo z-index lớn nhất trong các cửa sổ còn hiển thị.
- Log giữ tối đa `100` dòng mỗi instance.
- Ô nhập tự xử lý phím `Tab` phải bỏ qua khi `event.altKey` để không chặn `Alt+Tab`.
