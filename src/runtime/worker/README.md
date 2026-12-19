# `src/runtime/worker/` — môi trường chạy của tool

| Đường dẫn | Vai trò |
| --- | --- |
| `tool.worker.ts` | Entry point Worker: nhận `boot/run/event/shutdown`, nối host + engine |
| `host/` | `WorkerHostAPI`, `VirtualFileSystem`, `PathSandbox`, providers ảo |
| `engine/` | Adapter engine (`autolang`, `quickjs`) + factory |

## `tool.worker.ts`

- `boot` → tạo `WorkerHostAPI`, `await host.init()` (nạp OPFS), tạo engine, `engine.init()` (compile), gửi `ready`. Lỗi compile gửi `run.result` ngay.
- `run` / `event` → xếp hàng tuần tự trên `runChain` (không chạy song song), mỗi lần gửi một `run.result`.
- `shutdown` → chờ chain xong, `engine.destroy()`, `host.shutdown()` (flush FS + drain), gửi `shutdown.ack`.

Trong Worker **không** có: `window`, `document`, `localStorage`, `fetch` thật. Chỉ có `postMessage`, SDK native, OPFS (qua VFS) và các provider ảo.

Xem [host/README.md](host/README.md) và [engine/README.md](engine/README.md).
