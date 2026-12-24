# `src/runtime/shell/` — điều phối phía main thread

Shell dùng phạm vi của phiên hiện tại và chỉ gửi thay đổi tệp khi phạm vi khớp với người dùng Supabase. Không còn chuyển đổi giữa các hồ sơ thử nghiệm.

## `app-host.ts` — `AppHost`

Một `AppHost` = một instance app = **một** `Worker` (`new Worker(new URL("../worker/tool.worker.ts", import.meta.url), { type: "module" })`).

Vòng đời:

1. `start(userId)` → gửi `boot`, bật `bootTimer` 20 s (đủ cho lần compile WASM đầu tiên). Compile lỗi → worker gửi thẳng `run.result`, shell **không** gửi `run` và terminate.
2. Worker báo `ready` (đã compile xong) → shell gửi `run`, đánh dấu `inFlight`, bật watchdog `timeoutMs + 300`. Khi Worker báo `host.wait` (đang chờ `OsCloud`/`Scheduler` trả lời), đồng hồ này dừng và một đồng hồ khác tính thời gian chờ mạng, tối đa 60 giây cho mỗi lượt.
3. `run.result` → clear watchdog, đẩy metrics vào store, rồi mới gửi event tiếp theo trong hàng đợi (mỗi event có watchdog riêng). `launch` (mở tệp trong app đang chạy) cũng đi qua hàng đợi này. Kết quả có `background: true` chỉ báo metrics/lỗi, không đụng tới watchdog hay hàng đợi.
4. `sendEvent()` trong lúc có run/event trước đó → xếp hàng (tối đa 64; các `change` liên tiếp của cùng một ô chỉ giữ giá trị mới nhất, trừ app Terminal) thay vì gửi ngay; điều này chặn lỗ hổng chạy event không có watchdog.
5. `reloadFs()` → gửi `fs.reload`: worker bỏ snapshot RAM và đọc lại OPFS sau khi native app ghi/xoá/clear hoặc app sandbox khác sync.
6. `shutdown()` → gửi nốt các event đang xếp hàng (trừ app Terminal), rồi `shutdown`. Worker có 1 s để chạy xong mã của app; khi nhận `shutdown.saving` (chỉ còn ghi tệp) shell chờ thêm tối đa 15 s. `shutdown.ack` hoặc hết giờ → `terminate()`.

Vì sao watchdog ở đây: vòng lặp WASM chặn hẳn thread Worker, `terminate()` là cách duy nhất — và chỉ main thread gọi được.

## `app-host-manager.ts` — API mức OS

- `openApp(appId)`: tìm cửa sổ cùng app (focus lại), tạo `instanceId`, tải manifest+source, đăng ký app, ghi install, mở cửa sổ. App native (`engine: "native"`) render component tin cậy trong shell; app sandbox chạy `AppHost` (Worker).
- `closeApp(instanceId)`: `host.shutdown()` (nếu sandbox) + xóa cửa sổ.
- `requestCloseAllAppWindows(appId)`: đóng mọi cửa sổ của app, hỏi một lần nếu có cửa sổ chưa lưu.
- `requestUninstallApp(appId)`: hỏi xác nhận rồi gọi `uninstallApp`; trả `false` khi người dùng huỷ hoặc gỡ lỗi. Giao diện phải dùng hàm này, không gọi thẳng `uninstallApp`.
- Webhook hoặc Telegram không xếp được vào hàng đợi sẽ báo lỗi cho người dùng.
- `dispatchToolEvent(instanceId, type, nodeId, value)`: tăng `seq`, gắn `target` mô tả widget đang hiện trên màn hình, gửi sang Worker (sandbox) hoặc xử lý theo event bridge của native app.
- `shutdownAll()`: dùng cho `pagehide`.
- `bootstrapShell()`: nạp install records, đăng ký manifest built-in, khởi động shell (native apps + sandbox khi được mở). Khi phiên đã đăng nhập Supabase, shell gọi chạy nền `osFs.syncAndMergeLocalWithSupabase()` sau khi chuyển phạm vi lưu trữ sang tài khoản để tự động kéo dữ liệu cũ từ đám mây, gộp dữ liệu cục bộ chưa có trên tài khoản, sau đó tự động đăng ký lại các ứng dụng cá nhân trong `~/Apps` và đồng bộ danh sách ứng dụng đã cài đặt từ `/home/.webos/installed-apps.json` (gồm cả dấu gỡ app, để app đã gỡ không quay lại).
- Lỗi của các bước khởi động chạy nền được ghi vào console với tiền tố `Khởi động WebOS`. Không đọc hoặc gộp được `installed-apps.json` thì danh sách này giữ nguyên. Tệp do app lưu mà không đưa được lên đám mây sẽ hiện thông báo.

Callbacks map message → store:

| Message | Hành động |
| --- | --- |
| `ui.render` | `validateUiJson` → `startTransition(setSchema)`; sai → `setStatus("error")` + toast hệ thống |
| `notify` | rate limit 6/4 s → `notifyFromApp` (nhãn từ manifest) |
| `log` | `appendLog` (giữ 100 dòng) |
| `save.failed` | thông báo lỗi lưu dữ liệu; vẫn nhận khi app đang đóng |
| `request.failed` | ghi dịch vụ, phương thức và mã trạng thái vào nhật ký hệ thống |
| `run.result` | metrics; lỗi runtime → toast app, lỗi compile/limit/internal → toast hệ thống |
| `fs.sync` | `markSync` (phase 2: chuyển tiếp Supabase ở đây) |

Giữ mọi thứ đồng bộ ở file này; đừng để component gọi thẳng Worker.

### Kiểm tra app đã lưu

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

### Tự tải lại ứng dụng

Khi cập nhật bằng AI, sửa đúng dự án đang chạy. `~/Apps/<id>` được ưu tiên trước `public/apps/<id>`. Khi mở WebOS, app mẫu và app có gói public được ép lên bản mới nhất, kể cả khi đã sửa. Muốn giữ bản riêng thì dùng mã app khác. Nếu dự án cá nhân hỏng, kiểm tra manifest và entry trong App Studio.

Shell kiểm tra lại app GUI sandbox sau khi ghi file (gom thay đổi trong 500 ms), khi mở lại hoặc quay về tab, và mỗi 10 giây khi tab hiển thị. Khi manifest, mã chính hoặc module thay đổi, shell chờ Worker rảnh, cửa sổ đã lưu và hộp thoại đã đóng rồi thay Worker, giữ cửa sổ và file đang mở. App có bản nháp cần báo `OsWindow.setDirty(true)` và đặt lại `false` khi đã lưu. Dữ liệu đã lưu vẫn còn. Trạng thái chỉ giữ trong RAM sẽ khởi tạo lại. Lệnh CLI đọc bản mới ở lần chạy tiếp theo.

Khi khôi phục cài đặt, shell bỏ qua các app đã đăng ký và chỉ tải manifest của ID còn tồn tại trong danh sách /api/apps/public-ids. Không xóa lịch sử khi một manifest bị thiếu.

## Đa cửa sổ & Xem trước trực tiếp

- `app-host-manager.ts` xử lý `window.action` có kiểm tra ranh giới `instanceId` (ứng dụng chỉ điều khiển được cửa sổ do chính phiên chạy đó sở hữu), định tuyến `ui.render`/`ui.patch` theo `windowId`, chỉ tắt Worker khi đóng cửa sổ chính hoặc cửa sổ cuối cùng (`closeWindowOnly`).
- `registerExternalEventHandler` cho phép khung nhúng `EmbeddedAppHost` chuyển tiếp sự kiện từ `SchemaRenderer` thực tế thẳng về phiên Preview mà không sửa mã renderer.
- `AppHost` hỗ trợ `runtimeMode` (`production` | `preview`), `previewConfig` và `requestStateSnapshot()` có timeout an toàn.

## Phím tắt và vị trí cửa sổ

- `keyboard-shortcuts.ts`: `Enter` đơn trong ô nhập một dòng vẫn kích hoạt phím tắt app đã đăng ký; phần tử tự xử lý `Enter` đánh dấu `data-handles-enter`. Giá trị đang gõ được gửi đi trước khi phím tắt chạy.
- `centeredRect()` giữ cửa sổ mới trong vùng desktop, phía trên thanh tác vụ, kể cả khi xếp chồng nhiều cửa sổ.
- Khi viewport thu nhỏ, `shell-store` ghi hình dạng gốc vào `unclampedRect` và khôi phục khi đủ chỗ. Người dùng tự kéo hoặc đổi cỡ thì giá trị này bị bỏ.
- `unsaved-guard.ts`: trình duyệt hỏi lại khi tải lại hoặc đóng trang mà còn cửa sổ có `dirty` (gồm app gọi `OsWindow.setDirty(true)`). App Studio dùng cùng hàm cho bản nháp chưa lưu.

## `intents.ts` — điều phối `OsIntent`

- Mở một phiên xử lý mới (đánh dấu `intent: true` trên cửa sổ), xác nhận nhận kết quả (`intent.ack`), chọn ứng dụng qua hộp thoại và tạm hoãn tự cập nhật khi ứng dụng đang tham gia yêu cầu mở.
