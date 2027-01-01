# `src/runtime/contracts/` — hợp đồng dùng chung

Định nghĩa schema Zod và kiểu TypeScript dùng chung giữa shell và Web Worker.

## Nội dung

| Tệp | Nội dung |
| --- | --- |
| `manifest.ts` | `ToolManifest` (zod, `.strict()`): id slug, name, version, author, engine, entry, `tests` (tối đa `16` tệp `.json` kiểm thử), `backgroundServices` (tối đa `8` dịch vụ nền `once` \| `interval` cho ứng dụng sandbox), permissions (gồm `cloud.readShared` tùy chọn, `ai` và `scheduler`), integrity, `keepAlive`, `autoStart` (mở cùng WebOS), `multiInstance` (mặc định một cửa sổ) và `supportsMobile` (`true` mới hỗ trợ điện thoại). `normalizeManifestRelativePath()` chuẩn hóa tiền tố `./` và `/./` cho `entry`, `modules`, `tests`, `backgroundServices[].entry` nhưng vẫn chặn `..` và `/` đầu/cuối. `limits` và `ui` có mặc định (`DEFAULT_LIMITS`, `DEFAULT_WINDOW`); `modules` chỉ còn được đọc cho gói cũ. `parseManifest()` là cổng duy nhất; `stringifyManifest()` ghi manifest gọn, bỏ các trường trùng mặc định |
| `ui.ts` | `UINode`/`UISchema`, `UIModifier`, mở rộng `Modal`, `AdaptiveScaffold`, `Split`, `SearchBar`, `StatusBar`, `TextArea`, `Calendar`, `RichTextEditor`, `Row`/`Column`/`Card`, `Toolbar`; `list`/`virtuallist` nhận `clickId`; `popover` nhận `notify`; `validateUiJson()` kèm giới hạn `512 KB` / `1200` node / sâu `28`. Chữ hiển thị (nhãn, tiêu đề, gợi ý) bị rỗng hoặc quá dài được tự chỉnh và ghi trong `repairs` thay vì làm hỏng cả cửa sổ; id, giá trị người dùng nhập và mọi lỗi khác vẫn bị từ chối; `ToolEvent` (gồm `windowId?`) |
| `ui-design-system.ts` | Kiểu dữ liệu, token màu ngữ nghĩa `THEME_TOKENS` / `resolvePaint()` và schema Zod cho 7 nhóm thành phần WebOS Design System |
| `icon-names.ts` | `ICON_NAMES`: danh sách tên icon mà widget vẽ được (dùng chung cho bộ vẽ, `Icons.*` của SDK và bước kiểm mã) |
| `fs.ts` | `FileHandle`, `HostFileSystem` (ABI sync, string), `FsChange` |
| `host-api.ts` | Bề mặt năng lực tool thấy được: `notify`, `log`, `ui`, `state`, `fs`, `env`, `net`, `json`, `async`, `intent`, kèm `scheduler` và `ai` tùy chọn |
| `intent.ts` | Quy ước hành động và giới hạn cho `OsIntent` (`INTENT_ACTION_RE`, `textEditSchema`, `IntentRequest`) |
| `engine.ts` | `RuntimeEngine` (`init/run/dispatchEvent/destroy`), `RunResult` (có thêm `report?: RuntimeExecutionReport` khi trình biên dịch hỗ trợ `getExecutionReport()`), `RuntimeExecutionReport`, `RuntimeContext` (có `setEvent`) |
| `messages.ts` | `ShellToWorker` = `boot` (kèm `clipboardText?`) \| `run` \| `event` \| `clipboard.sync` \| `shutdown`; `WorkerToShell` = `ready` \| `ui.render` \| `notify` \| `log` \| `host.wait` \| `save.failed` \| `request.failed` \| `run.result` \| `fs.sync` \| `clipboard.set` \| `shutdown.saving` \| `shutdown.ack`; bổ sung `windowId`, `window.action`, `keyboard.shortcuts`, `state.snapshot`/`state.snapshot.result`; `isWorkerToShell()` |
| `runtime-mode.ts` | `RuntimeMode` (`production` | `preview` | `test` | `mock`), `PreviewBackendConfig`, `RuntimeStateSnapshot` (phiên bản `1`) |
| `event-target.ts` | `ToolEvent.target` lưu nhãn và vị trí widget lúc người dùng bấm để worker định tuyến lại hoặc bỏ qua nếu widget đã biến mất |
| `index.ts` | Barrel export |

## Hợp đồng và giới hạn

- `init()` chỉ biên dịch; lần chạy đầu do shell gửi `run` để watchdog bao được nó.
- Mọi message từ Worker đều qua `isWorkerToShell()` trước khi dùng.
- `permissions.fs.paths` là danh sách pattern: đường dẫn chính xác, `dir/**`, hoặc `*`/`**`.
- `limits.timeoutMs` được main thread thực thi, không phải Worker.
- `supportsMobile` được `checkMobileSupport()` (`src/lib/mobile-support.ts`) kiểm tra trước khi mở cửa sổ trên màn hình `<= 767 px`; manifest thiếu trường này bị chặn trên điện thoại.
- Kiểm tra quyền `apps.runSandbox` dựa trên `manifest.engine !== "native"` sau khi đã nạp manifest.
- Khi sửa contract, chạy `npm run typecheck` và `npm test`.
