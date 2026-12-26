# `src/runtime/worker/` — môi trường chạy của tool

Thực thi ứng dụng sandbox bên trong Web Worker cách ly, kết nối `WorkerHostAPI` với các engine adapter.

## Nội dung

| Đường dẫn | Vai trò |
| --- | --- |
| `tool.worker.ts` | Entry point Worker: nhận `boot`/`run`/`event`/`shutdown`, nối host và engine |
| `host/` | `WorkerHostAPI`, `VirtualFileSystem`, `PathSandbox`, providers ảo — xem [host/README.md](host/README.md) |
| `engine/` | Adapter engine (`autolang`, `quickjs`) và factory — xem [engine/README.md](engine/README.md) |

## Cách hoạt động

- `boot` → tạo `WorkerHostAPI`, `await host.init()` (nạp OPFS), tạo engine, `engine.init()` (compile), gửi `ready`. Lỗi compile gửi `run.result` ngay.
- `run` / `event` → xếp hàng tuần tự trên `runChain` (không chạy song song), mỗi lần gửi một `run.result`. Trước khi chạy, `host.locateEvent()` đổi mã widget theo màn hình hiện tại (`contracts/event-target.ts`); widget đã biến mất thì bỏ qua sự kiện. Việc shell không yêu cầu (`onTimer` lỗi, tệp thay đổi) gửi kèm `background: true`.
- `shutdown` → chờ chain xong (sự kiện nhận trước `shutdown` vẫn chạy), `engine.destroy()`, gửi `shutdown.saving`, `host.shutdown()` (flush FS + drain), gửi `shutdown.ack`.
- Hẹn giờ: gửi từng nhịp `OsTimer` vào app qua `onTimer(id)`. Nhịp đến khi app còn bận được gộp lại; timer có callback lỗi bị hủy để không lặp lỗi.
- Gọi mạng ở nền: khi lệnh `*Async` có trả lời, `tool.worker.ts` xếp vào `runChain` dưới dạng sự kiện `asyncresult`; app nhận ở `onAsyncResult(id, result)`. Các lần bấm trong lúc chờ vẫn chạy bình thường.

## Hợp đồng và giới hạn

- Trong Worker không có `window`, `document`, `localStorage`, hay `fetch` thật; chỉ có `postMessage`, SDK native, OPFS (qua VFS) và các provider ảo.

## Kiểm thử

- `src/runtime/worker/tool-worker-async.test.ts`
