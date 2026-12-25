# `src/runtime/contracts/` — hợp đồng dùng chung

| File | Nội dung |
| --- | --- |
| `manifest.ts` | `ToolManifest` (zod, `.strict()`): id slug, name, version, author, engine, entry, permissions (gồm `cloud.readShared` tùy chọn để chỉ đọc thư mục `shared/` của ứng dụng khác), limits, ui, integrity, tuỳ chọn `keepAlive` (app Autolang giữ chương trình sống giữa các sự kiện) và `supportsMobile` (chỉ `true` mới được coi là hỗ trợ điện thoại; thiếu/`false` = không hỗ trợ). `parseManifest()` là cổng duy nhất |
| `ui.ts` | `UINode`/`UISchema`, `UIModifier` (padding/paddingHorizontal/paddingVertical/fill/width/minWidth/maxWidth/height/minHeight/maxHeight/rounded/radius/align/overflow/cursor/visible/disabled/fontSize/fontWeight/textAlign/fontFamily/noWrap/màu ngữ nghĩa `theme:*`), mở rộng `Modal` (`footer`, `maxWidth`, `maxHeight`, `scrollable`), `AdaptiveScaffold` (`sidebarFooter`, `activeBar`), `Split` (node `resizable_split`: `minFirstWidth`, `maxFirstWidth`), `SearchBar` (`shortcut`), `StatusBar` (`rightItems`, `dotColor`), `TextArea` (`error`, `helperText`, `disabled`, `readOnly`, `monospace`, `dark`), `Calendar` (`showNavigation`), `RichTextEditor` (`extraActions`, `trailingActions`), `Row`/`Column`/`Card` (`clickable`, `noWrap`), `Toolbar` (`noWrap`), `validateUiJson()` + giới hạn 512 KB / 1200 node / sâu 28; `ToolEvent` |
| `ui-design-system.ts` | Định nghĩa kiểu, token màu ngữ nghĩa `THEME_TOKENS` / `resolvePaint()` và schema Zod cho 7 nhóm thành phần WebOS Design System (Navigation, Layout, Actions, Forms, Data Display, Feedback/Overlay, Chart/Graphics) |
| `icon-names.ts` | `ICON_NAMES`: tên mọi icon mà widget vẽ được. Bộ vẽ (`design-system/icons.tsx`), hằng `Icons.*` của SDK và bước kiểm mã cùng đọc danh sách này |
| `fs.ts` | `FileHandle`, `HostFileSystem` (ABI sync, string), `FsChange` |
| `host-api.ts` | Bề mặt năng lực tool thấy được: `notify`, `log`, `ui`, `state`, `fs`, `env`, `net`, `json`, `async` (gọi mạng ở nền, trả lời qua sự kiện `asyncresult`), `intent` (gọi ứng dụng khác xử lý tác vụ) |
| `intent.ts` | Quy ước hành động và giới hạn cho `OsIntent` (`INTENT_ACTION_RE`, `textEditSchema`, `IntentRequest`) |
| `engine.ts` | `RuntimeEngine` (`init/run/dispatchEvent/destroy`), `RunResult`, `RuntimeContext` (có `setEvent`) |
| `messages.ts` | `ShellToWorker` = `boot | run | event | shutdown`; `WorkerToShell` = `ready | ui.render | notify | log | host.wait | save.failed | request.failed | run.result | fs.sync | shutdown.saving | shutdown.ack`; `isWorkerToShell()` |
| `index.ts` | Barrel export |

## Bất biến quan trọng

- `init()` chỉ **biên dịch**; lần chạy đầu do shell gửi `run` để watchdog bao được nó.
- Mọi message từ Worker đều qua `isWorkerToShell()` trước khi dùng.
- `permissions.fs.paths` là danh sách pattern: path chính xác, `dir/**`, hoặc `*`/`**`.
- `limits.timeoutMs` được main thread thực thi, không phải Worker.
- `supportsMobile` được `checkMobileSupport()` (`src/lib/mobile-support.ts`) kiểm tra trước khi mở cửa sổ/chạy app trên màn hình ≤ 767px; manifest thiếu trường này bị chặn trên điện thoại. Kiểm tra quyền `apps.runSandbox` dựa trên `manifest.engine !== "native"` sau khi đã nạp manifest.

Sửa contract = sửa cả hai phía; luôn chạy `npm run typecheck` + `npm test`.


## Scheduler & AI

Host API có trường `scheduler` tùy chọn để quản lý lịch và lấy kết quả, và `ai` tùy chọn cho `OsAi` (yêu cầu `permissions.ai: true` ở app hoặc quyền `"ai"` ở lịch).

## Đa cửa sổ & Chế độ Runtime

- `runtime-mode.ts`: định nghĩa `RuntimeMode` (`production` | `preview` | `test` | `mock`), `PreviewBackendConfig` và `RuntimeStateSnapshot` (phiên bản `1`).
- `messages.ts`: bổ sung `windowId` tùy chọn trên `ui.render`/`ui.patch`/`window.meta`, lệnh `window.action` cho các thao tác cửa sổ (`create`, `show`, `hide`, `close`, `focus`, `minimize`, `maximize`, `restore`, `setTitle`, `setSize`, `setAlwaysOnTop`), `keyboard.shortcuts` để đồng bộ danh sách phím tắt của ứng dụng lên shell, và `state.snapshot`/`state.snapshot.result` cho cơ chế khôi phục trạng thái Preview.
- `ui.ts`: `ToolEvent` bổ sung `windowId?` để định tuyến sự kiện chính xác theo từng cửa sổ.
- `event-target.ts`: widget không có `id` được đánh số theo thứ tự dựng, nên số đổi khi màn hình đổi. Shell gửi kèm `ToolEvent.target` (nhãn, vị trí của widget lúc người dùng bấm); worker dùng nó để tìm đúng widget trên màn hình hiện tại, hoặc bỏ lượt bấm nếu widget đã biến mất, thay vì bấm nhầm nút khác.

`ui.ts`: dòng của `list`/`virtuallist` nhận `clickId` (callback riêng của `ListItem`), `popover` nhận `notify` (gửi `change` khi mở hoặc đóng).
