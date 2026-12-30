# `src/runtime/worker/host/` — năng lực mà tool được phép dùng

Cung cấp `WorkerHostAPI`, hệ thống tệp ảo `VirtualFileSystem`, hàng rào đường dẫn `PathSandbox` và các cầu nối mạng/đám mây/lịch bên trong Worker.

## Nội dung

| Tệp / Thư mục | Vai trò |
| --- | --- |
| `WorkerHostAPI.ts` | Hiện thực `HostAPI`: quyền, state, ui, net, env, json, fs; giới hạn kích thước và tần suất |
| `VirtualFileSystem.ts` | FS đệm: fd, buffer RAM, `dirty`, auto-flush, ghi OPFS, phát `fs.sync` |
| `PathSandbox.ts` | Chuẩn hóa/chặn path, `isPathAllowed()` theo pattern manifest |
| `syncXhr.ts` | Yêu cầu HTTP đồng bộ (hạn `30 s`, báo `onWait`); `runDeferred` gửi lại bằng `fetch` cho bản `*Async`; lỗi (trừ `404`, `409`) báo qua `setRequestFailureListener` |
| `async-requests.ts` | Hàng đợi lệnh nền: tối đa `32` lệnh, ghi tuần tự theo dịch vụ, đọc chờ lệnh ghi trước, thay lệnh cũ cùng mã, chờ ghi tối đa `10 s` khi đóng app |
| `CloudHostBridge.ts` | `OsCloud` của app → `/api/cloud` (hỗ trợ đọc chia sẻ chỉ đọc `shared/` qua quyền `cloud.readShared`) |
| `SchedulerHostBridge.ts` | `Scheduler`/`OsScheduler` của app → `/api/scheduler/v1` |
| `providers/` | net/env ảo (mock fixtures) — xem [providers/README.md](providers/README.md) |

## Cách hoạt động

- **Chờ mạng của `OsCloud` và `Scheduler`:** bản thường gọi đồng bộ nên Worker đứng yên khi chờ máy chủ; app có giao diện nên dùng bản `*Async`. `WorkerHostAPI` gửi `host.wait` quanh mỗi yêu cầu (tối đa `NETWORK_WAIT_MAX_MS` mỗi lượt chạy). `OsAi` chờ 55 giây ở bản thường và 100 giây ở bản `*Async`.
- `SchedulerHostBridge` giữ mã tác vụ và lượt chạy gần nhất trong `10 s`; lệnh thay đổi tác vụ xóa bản giữ này. `execute` trả về tên tác vụ; `getOutput` trả JSON từ `setOutput` hoặc chuỗi rỗng.
- **`VirtualFileSystem`:** gốc OPFS `storage/<userId>/<appId>`, preload tệp nhỏ (`<= 10 MB`/tệp, `<= 40 MB` tổng) vào RAM; `open(path, mode)` cấp fd tăng dần (một fd/path); `write()` chỉ đổi RAM và đặt `dirty` (tệp `>= 2 MB` flush ngay, còn lại auto-flush sau `2 s` từ lần ghi đầu; trạng thái `rememberSaveable` chờ `150 ms` yên lặng, tối đa `2 s`).
- `flush()` / `close()` / `flushAll()` đẩy snapshot vào hàng đợi ghi OPFS và phát `onSync` → `fs.sync`; `drain()` chờ hàng đợi khi `shutdown`.
- `reload()` / `syncPaths()` đọc lại `~` từ đĩa nhưng giữ nội dung app chưa ghi xong và fd còn tồn tại.
- Ghi đĩa thất bại: đánh dấu `dirty` lại, thử lại sau `15 s` hoặc khi đóng app, gọi `onWriteError` một lần/tệp; `WorkerHostAPI` gửi `save.failed` để shell báo người dùng.

## Hợp đồng và giới hạn

- **Quyền:** `ui` sai → từ chối `ui.render` và toàn bộ thao tác `window.create/show/hide/close/focus/setSize/minimize/maximize/restore/setAlwaysOnTop`; `notifications` sai → bỏ qua notify; `fs.read/write` + `paths` → policy VFS; thiếu `permissions.net` → `403 network_permission_denied`; `permissions.scheduler` khác `true` → `SchedulerHostBridge` ném `PERMISSION_DENIED`; `schedule.set` với `actionType = "webhook"` bắt buộc có `permissions.net` và origin của `targetUrl` nằm trong `allowedOrigins`.
- **Phạm vi ứng dụng:** `SchedulerHostBridge`, `CloudHostBridge` và `AiHostBridge` (khi truyền `appId`) luôn gửi tiêu đề `x-webos-app-id` tới gateway; `SchedulerHostBridge` đồng thời gắn `projectId` trên các truy vấn `/tasks/:id...` và lọc bỏ tác vụ khác dự án. `WorkerHostAPI` truyền `manifest.id` cho `AiHostBridge`.
- **Clipboard:** `WorkerHostAPI` nhận giá trị khởi tạo từ `boot.clipboardText` (giới hạn `100_000` ký tự), phát `clipboard.set` khi ứng dụng gọi `set`/`clear` và cập nhật qua `setClipboardText()` khi shell gửi `clipboard.sync`.
- **State:** key `[A-Za-z0-9_.:-]{1,64}`, tối đa `256` key, value `<= 64 KB`.
- **Giới hạn:** `notify` `10` / `5 s`, `log` `200` / `5 s`; schema `<= 512 KB`; chuỗi escape `<= 100 KB`.
- **Net:** chỉ `GET`/`POST`/`PUT`/`PATCH`/`DELETE`, chỉ `http(s)`.
- **VFS:** tệp `> 10 MB` bị từ chối; tệp vượt ngưỡng lúc preload chỉ giữ metadata (`oversize`). Một tệp không đọc được chỉ hỏng chính tệp đó, không chuyển cả `~` sang RAM. Path tuyệt đối ép về tương đối; `..`, `\0`, segment lạ, path `> 256` ký tự hoặc `> 16` cấp đều bị chặn.
- **`AppDataStorage`:** tối đa `10 MB`/tệp và `200 MB`/app (vượt ném `QUOTA_EXCEEDED`). Tệp lỗi được cố giữ ở `<tên>.bak` (`state.json.bak` cho `state.json`) trước khi ghi đè.

## Kiểm thử

- `src/runtime/worker/host/SchedulerHostBridge.test.ts`
- `src/runtime/worker/host/VirtualFileSystem.test.ts`
- `src/runtime/worker/host/PathSandbox.test.ts`
