# `src/store/` — trạng thái desktop

Auth store chỉ lấy danh tính từ phiên Supabase. `webos:auth` lưu tùy chọn đồng bộ và quyền tùy chỉnh. ID đã lưu ở phiên bản cũ không dùng để đăng nhập. Khi đăng xuất, store trở về phạm vi cục bộ.

`shell-store.ts` (zustand, không middleware) giữ toàn bộ trạng thái UI:

```ts
apps:      Record<appId, ToolManifest>     // đã validate
windows:   Record<instanceId, { rect, z, minimized, maximized, appId }>
instances: Record<instanceId, { status, schema, error, memoryBytes, durationMs, logs, syncCount }>
order:     instanceId[]                     // thứ tự mobile bar/dock và scroll-snap
activeId, zCounter, launcherOpen
```

Hành động: `registerApp`, `openWindow`, `closeWindow`, `focusWindow`, `minimizeWindow`, `restoreWindow`, `toggleMaximize`, `setRect`, `setActive`, `setStatus`, `setSchema`, `setMetrics`, `appendLog`, `markSync`, `setLauncherOpen`.

## Quy ước

- Không đặt `Worker`, DOM node hay promise vào store — chỉ dữ liệu thuần.
- `setSchema` chỉ tạo object mới khi schema thực sự đổi; `SchemaRenderer` được `memo`.
- `focusWindow` là no-op nếu cửa sổ đã active → tránh re-render cả desktop khi click trong cửa sổ.
- `closeWindow` tính lại `activeId` theo z-index lớn nhất trong các cửa sổ còn hiển thị.
- Log giữ tối đa 100 dòng/instance.

Logs/metrics hiện chưa có UI riêng; đây là chỗ để gắn bảng "Process Monitor" ở phase sau mà không đổi runtime.

`settings-store.ts` lưu localStorage (`webos:settings`): wallpaper, accent, cỡ chữ Editor/Terminal, `compact`, `showWidgets`, `showDesktopIcons`, `pinnedApps`. `pinnedApps` được lọc theo id app built-in, không trùng; mặc định ghim `files` và `terminal`. Action: `setWallpaper`, `setAccent`, `setEditorFontSize`, `setTerminalFontSize`, `setCompact`, `setShowWidgets`, `setShowDesktopIcons`, `setPinnedApps`, `togglePinnedApp`, `reset`.
`setStatus` chỉ giữ `error` khi trạng thái là `"error"`; mọi trạng thái khác xóa lỗi cũ. `setStatus(id, "booting")` xóa schema, lỗi và chỉ số của Worker cũ khi tải lại. ID và vị trí cửa sổ được giữ nguyên.

## Đa cửa sổ (Phase 1)

`WindowRecord` tách biệt `windowId`, `instanceId` và `appId`, bổ sung `kind` (`main | secondary | dialog | modal | tool | popup | embedded`), `parentWindowId`, `visible`, `alwaysOnTop` và `embedded`. `InstanceRecord` giữ `mainWindowId`, `windowIds` và `windowSchemas` để các cửa sổ cùng phiên dùng chung runtime nhưng có cây giao diện riêng.

Các action mới: `openSecondaryWindow`, `closeWindowOnly`, `setWindowVisibility`, `setWindowAlwaysOnTop`, `setWindowEmbedded`, `setWindowSchema`, `cycleFocusWindow` (hỗ trợ `Alt+Tab` / `Alt+Shift+Tab`; ô nhập tự xử lý phím Tab phải bỏ qua khi `event.altKey`, nếu không sẽ chặn phím tắt này).

`cycleFocusWindow` đi theo thứ tự mở cửa sổ, không theo z, để lần lượt tới được mọi cửa sổ. Mọi action kích hoạt một cửa sổ (hiện lại, phóng to, ghim cạnh) đều đưa nó lên trên qua `nextZ()`. Thu nhỏ cửa sổ nền không đổi `activeId`.

## Khôi phục kích thước cửa sổ

`clampWindowsToViewport()` tính từ `unclampedRect ?? rect`, nên thu nhỏ trình duyệt nhiều lần rồi phóng to lại vẫn trả cửa sổ về kích thước ban đầu. `setRect()` và thao tác ghim cạnh xóa `unclampedRect`.

## Thông báo từ lịch

`notification-store.ts` gộp thông báo tạm của phiên đang mở với hộp thư trên máy chủ Scheduler (`/v1/notify/inbox`). Đánh dấu đã đọc và xóa được gửi lại máy chủ nên các thiết bị thấy cùng một danh sách.
