# `src/runtime/shell/` — điều phối phía main thread

## `app-host.ts` — `AppHost`

Một `AppHost` = một instance app = **một** `Worker` (`new Worker(new URL("../worker/tool.worker.ts", import.meta.url), { type: "module" })`).

Vòng đời:

1. `start(userId)` → gửi `boot`, bật `bootTimer` 20 s (đủ cho lần compile WASM đầu tiên). Compile lỗi → worker gửi thẳng `run.result`, shell **không** gửi `run` và terminate.
2. Worker báo `ready` (đã compile xong) → shell gửi `run`, đánh dấu `inFlight`, bật watchdog `timeoutMs + 300`.
3. `run.result` → clear watchdog, đẩy metrics vào store, rồi mới gửi event tiếp theo trong hàng đợi (mỗi event có watchdog riêng).
4. `sendEvent()` trong lúc có run/event trước đó → xếp hàng (tối đa 64) thay vì gửi ngay; điều này chặn lỗ hổng chạy event không có watchdog.
5. `reloadFs()` → gửi `fs.reload`: worker bỏ snapshot RAM và đọc lại OPFS sau khi native app ghi/xoá/clear hoặc app sandbox khác sync.
6. `shutdown()` → gửi `shutdown`, chờ `shutdown.ack` tối đa 500 ms rồi `terminate()` (flush FS kịp chạy).

Vì sao watchdog ở đây: vòng lặp WASM chặn hẳn thread Worker, `terminate()` là cách duy nhất — và chỉ main thread gọi được.

## `app-host-manager.ts` — API mức OS

- `openApp(appId)`: tìm cửa sổ cùng app (focus lại), tạo `instanceId`, tải manifest+source, đăng ký app, ghi install, mở cửa sổ. App native (`engine: "native"`) render component tin cậy trong shell; app sandbox chạy `AppHost` (Worker).
- `closeApp(instanceId)`: `host.shutdown()` (nếu sandbox) + xóa cửa sổ.
- `dispatchToolEvent(instanceId, type, nodeId, value)`: tăng `seq`, gửi sang Worker (sandbox) hoặc xử lý theo event bridge của native app.
- `shutdownAll()`: dùng cho `pagehide`.
- `bootstrapShell()`: nạp install records, đăng ký manifest built-in, khởi động shell (native apps + sandbox khi được mở).

Callbacks map message → store:

| Message | Hành động |
| --- | --- |
| `ui.render` | `validateUiJson` → `startTransition(setSchema)`; sai → `setStatus("error")` + toast hệ thống |
| `notify` | rate limit 6/4 s → `notifyFromApp` (nhãn từ manifest) |
| `log` | `appendLog` (giữ 100 dòng) |
| `run.result` | metrics; lỗi runtime → toast app, lỗi compile/limit/internal → toast hệ thống |
| `fs.sync` | `markSync` (phase 2: chuyển tiếp Supabase ở đây) |

Giữ mọi thứ đồng bộ ở file này; đừng để component gọi thẳng Worker.
