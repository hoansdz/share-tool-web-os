# `src/runtime/worker/` — môi trường chạy của tool

| Đường dẫn | Vai trò |
| --- | --- |
| `tool.worker.ts` | Entry point Worker: nhận `boot/run/event/shutdown`, nối host + engine |
| `host/` | `WorkerHostAPI`, `VirtualFileSystem`, `PathSandbox`, providers ảo |
| `engine/` | Adapter engine (`autolang`, `quickjs`) + factory |

## `tool.worker.ts`

- `boot` → tạo `WorkerHostAPI`, `await host.init()` (nạp OPFS), tạo engine, `engine.init()` (compile), gửi `ready`. Lỗi compile gửi `run.result` ngay.
- `run` / `event` → xếp hàng tuần tự trên `runChain` (không chạy song song), mỗi lần gửi một `run.result`. Trước khi chạy, `host.locateEvent()` đổi mã widget theo màn hình hiện tại (xem `contracts/event-target.ts`); widget đã biến mất thì bỏ qua sự kiện. Việc shell không yêu cầu (`onTimer` lỗi, tệp thay đổi) gửi kèm `background: true` để không kết thúc nhầm lượt chạy mà shell đang chờ.
- `shutdown` → chờ chain xong (event nhận trước `shutdown` vẫn chạy), `engine.destroy()`, gửi `shutdown.saving`, `host.shutdown()` (flush FS + drain), gửi `shutdown.ack`.

Trong Worker **không** có: `window`, `document`, `localStorage`, `fetch` thật. Chỉ có `postMessage`, SDK native, OPFS (qua VFS) và các provider ảo.

Xem [host/README.md](host/README.md) và [engine/README.md](engine/README.md).

## Hẹn giờ

`tool.worker.ts` gửi từng nhịp `OsTimer` vào app qua `onTimer(id)`. Nhịp đến khi app còn bận được gộp lại; timer có callback lỗi bị hủy để không lặp lỗi.

## Gọi mạng ở nền

Khi một lệnh `*Async` có trả lời, `tool.worker.ts` xếp nó vào cùng `runChain` dưới dạng sự kiện `asyncresult`; app nhận ở `onAsyncResult(id, result)`. Các lần bấm trong lúc chờ vẫn chạy bình thường. Test: `tool-worker-async.test.ts`.
