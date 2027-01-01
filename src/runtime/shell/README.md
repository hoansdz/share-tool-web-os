# `src/runtime/shell/` — điều phối phía main thread

Quản lý vòng đời Web Worker, watchdog, mở/đóng cửa sổ, phím tắt, `OsIntent` và ánh xạ sự kiện từ Worker vào store.

## Nội dung

- `app-host.ts` (`AppHost`): một instance ứng dụng = một `Worker` (`../worker/tool.worker.ts`), hỗ trợ `runtimeMode` (`production` | `preview`), `previewConfig`, `backgroundService` (chạy nền không mở cửa sổ) và `requestStateSnapshot()`.
- `background-services.ts` (`BackgroundServiceCoordinator`): điều phối dịch vụ nền của hệ thống và ứng dụng sandbox; chờ toàn bộ tác vụ đồng bộ khởi động hoàn tất, đợi ổn định `3 s` (`BACKGROUND_START_DELAY_MS`), rồi lần lượt kích hoạt. Hỗ trợ chế độ `once` (chạy xong tự dừng) và `interval` (tự giải phóng Worker giữa các lượt, tạm dừng khi tab ẩn hoặc ngoại tuyến), hủy sạch khi đổi tài khoản hoặc đăng xuất.
- `app-host-manager.ts`: API mức OS (`openApp`, `closeApp`, `requestCloseAllAppWindows`, `requestUninstallApp`, `dispatchToolEvent`, `shutdownAll`, `bootstrapShell`, `registerExternalEventHandler`).
- `autostart.ts`: chọn app mở cùng WebOS. Lựa chọn trong Cài đặt được ưu tiên hơn `autoStart` của manifest; tối đa `8` app (`MAX_AUTOSTART_APPS`), bỏ qua app dòng lệnh.
- `window-size.ts`: nhớ cỡ cửa sổ người dùng đã kéo cho từng app trên thiết bị này (`localStorage`, khóa `webos:window-sizes`, tối đa `100` app).
- `keyboard-shortcuts.ts`: xử lý phím tắt ứng dụng; `Enter` đơn trong ô nhập một dòng vẫn kích hoạt phím tắt (trừ phần tử đánh dấu `data-handles-enter`).
- `unsaved-guard.ts`: hỏi lại trước khi tải lại hoặc đóng trang khi còn cửa sổ có `dirty`.
- `intents.ts`: điều phối `OsIntent` (mở phiên xử lý mới có `intent: true`, xác nhận `intent.ack`, chọn ứng dụng qua hộp thoại và tạm hoãn tự cập nhật).

## Cách hoạt động

### Vòng đời `AppHost`

1. `start(userId)` → gửi `boot`, bật `bootTimer` `20 s`. Lỗi compile gửi thẳng `run.result`, shell không gửi `run` và `terminate()`.
2. Worker báo `ready` → shell gửi `run`, đánh dấu `inFlight`, bật watchdog `timeoutMs + 300`. Khi Worker báo `host.wait` (đang chờ `OsCloud`/`Scheduler`), watchdog tạm dừng và đồng hồ chờ mạng chạy tối đa `60 s`.
3. `run.result` → xóa watchdog, đẩy metrics vào store, rồi gửi sự kiện kế tiếp trong hàng đợi. Kết quả có `background: true` chỉ báo metrics/lỗi, không đụng watchdog hay hàng đợi.
4. `sendEvent()` trong lúc đang chạy → xếp hàng (tối đa `64`; các `change` liên tiếp của cùng một ô chỉ giữ giá trị mới nhất, trừ Terminal).
5. `reloadFs()` → gửi `fs.reload` để worker bỏ snapshot RAM và đọc lại OPFS.
6. `shutdown()` → gửi nốt sự kiện đang xếp hàng (trừ Terminal), rồi `shutdown`. Worker có `1 s` để chạy xong mã; khi nhận `shutdown.saving` shell chờ thêm tối đa `15 s`. Nhận `shutdown.ack` hoặc hết giờ → `terminate()`.

### Ánh xạ message từ Worker sang store

| Message | Hành động |
| --- | --- |
| `ui.render` | `validateUiJson` → `startTransition(setSchema)`; sai → `setStatus("error")` + toast hệ thống |
| `notify` | giới hạn `6` lần / `4 s` → `notifyFromApp` (nhãn từ manifest) |
| `log` | `appendLog` (giữ `100` dòng) |
| `save.failed` | thông báo lỗi lưu dữ liệu; vẫn nhận khi app đang đóng |
| `request.failed` | ghi dịch vụ, phương thức và mã trạng thái vào nhật ký hệ thống |
| `run.result` | metrics; lỗi runtime → toast app, lỗi compile/limit/internal → toast hệ thống |
| `fs.sync` | `markSync` |
| `clipboard.set` | cập nhật bộ nhớ tạm dùng chung (tối đa `100_000` ký tự), ghi lên trình duyệt nếu được phép và gửi `clipboard.sync` tới các ứng dụng khác |

### Khởi động và đồng bộ

- Shell dùng phạm vi phiên hiện tại và chỉ gửi thay đổi tệp khi phạm vi khớp người dùng Supabase.
- Khi đã đăng nhập, `bootstrapShell()` gom các tác vụ đồng bộ khởi động (`pullSettingsFromCloud()`, `osFs.syncAndMergeLocalWithSupabase({ lazy: true })`, đăng ký lại ứng dụng trong `~/Apps`, đồng bộ `/home/.webos/installed-apps.json`, tự cập nhật ứng dụng, nạp danh sách đã cài và warmup manifest). Toàn bộ tác vụ đồng bộ kết thúc thì bộ điều phối dịch vụ nền chờ ổn định `3 s` rồi lần lượt khởi chạy `webos:app-scheduler` và các dịch vụ `backgroundServices` đang bật. Lỗi nền ghi console với tiền tố `Khởi động WebOS`.
- Khi khôi phục cài đặt, shell chỉ tải manifest của ID còn tồn tại trong `/api/apps/public-ids`, không xóa lịch sử khi thiếu manifest.
- `app-host-manager.ts` kiểm tra ranh giới `instanceId` cho `window.action`, định tuyến `ui.render`/`ui.patch` theo `windowId`, chỉ tắt Worker khi đóng cửa sổ chính hoặc cuối cùng (`closeWindowOnly`).
- `centeredRect()` giữ cửa sổ mới trong vùng desktop phía trên thanh tác vụ; khi viewport thu nhỏ, `shell-store` ghi `unclampedRect` để khôi phục khi đủ chỗ.
- `app-host-manager.ts` giữ bản sao bộ nhớ tạm dùng chung để truyền vào `boot.clipboardText` khi mở ứng dụng mới; khi cửa sổ hoặc tab lấy lại tiêu điểm, shell cố gắng đọc từ bộ nhớ tạm hệ thống (bỏ qua lỗi quyền) và đồng bộ xuống các ứng dụng đang mở.

## Hợp đồng và giới hạn

- Watchdog bắt buộc ở main thread vì vòng lặp WASM chặn hẳn thread Worker và chỉ main thread mới gọi được `terminate()`.
- Component không được gọi trực tiếp Worker; luôn đi qua `app-host-manager.ts`.
- Webhook hoặc Telegram không xếp được vào hàng đợi sẽ báo lỗi cho người dùng.
- Kiểm tra app đã lưu qua snapshot người dùng: xem [user-snapshot/README.md](../../app/api/autolang/user-snapshot/README.md).
