# `src/runtime/worker/host/` — năng lực mà tool được phép dùng

| File | Vai trò |
| --- | --- |
| `WorkerHostAPI.ts` | Hiện thực `HostAPI`: quyền, state, ui, net, env, json, fs; giới hạn kích thước + rate limit |
| `VirtualFileSystem.ts` | FS đệm: fd, buffer RAM, `dirty`, auto-flush, ghi OPFS, phát `fs.sync` |
| `PathSandbox.ts` | Chuẩn hóa/chặn path, `isPathAllowed()` theo pattern manifest |
| `providers/` | net/env ảo (mock fixtures) |

## `WorkerHostAPI`

- **Quyền**: `ui` sai → từ chối render; `notifications` sai → bỏ qua notify; `fs.read/write` + `paths` → policy cho VFS; không có `permissions.net` → mọi request trả `403 network_permission_denied`.
- **State**: map trong worker (sống qua các lần `run`), key `[A-Za-z0-9_.:-]{1,64}`, tối đa 256 key, value ≤ 64 KB.
- **Giới hạn**: `notify` 10/5 s, `log` 200/5 s; schema ≤ 512 KB; chuỗi escape ≤ 100 KB.
- **net**: parse JSON request, chỉ `GET`/`POST`/`PUT`/`PATCH`/`DELETE`, chỉ `http(s)`, rồi hỏi provider ảo. Kết quả trả về là JSON đã format — tool chỉ thấy dữ liệu, không thấy socket.

## `VirtualFileSystem`

- Gốc OPFS: `storage/<userId>/<appId>`; preload file nhỏ (≤ 4 MB/file, ≤ 16 MB tổng) vào RAM.
- `open(path, mode)`: kiểm tra path + quyền, cấp fd tăng dần, một fd cho mỗi path.
- `write()`: chỉ đổi buffer RAM, set `dirty`; file ≥ 2 MB flush ngay, còn lại auto-flush sau 2 s kể từ lần ghi đầu chưa lưu (ghi liên tục không làm lùi giờ). Trạng thái app (`rememberSaveable`) chờ 150 ms yên lặng nhưng không trễ quá 2 s.
- `flush()` / `close()` / `flushAll()`: đẩy snapshot vào hàng đợi ghi OPFS (fire-and-forget, tuần tự), sau khi ghi xong phát `onSync` → `fs.sync`.
- `drain()`: chờ hàng đợi — gọi trong `shutdown` để không mất dữ liệu.
- File > 4 MB bị từ chối (MVP dùng buffer RAM); file > 4 MB hoặc vượt tổng 16 MB lúc preload chỉ giữ metadata (`oversize`): đọc và `appendText` báo lỗi, ghi đè toàn bộ vẫn được.
- Một tệp không đọc được chỉ làm hỏng chính tệp đó, không chuyển cả `~` sang RAM. Tệp vẫn có trong `exists()`/`list()`, còn đọc và ghi đều báo lỗi để không đè mất nội dung.
- `reload()` / `syncPaths()` đọc lại `~` từ đĩa (đám mây tải về, app khác ghi) nhưng giữ nội dung app chưa ghi xong và fd của tệp còn tồn tại.
- Ghi đĩa thất bại (đầy bộ nhớ, tệp bận): entry thành `dirty` lại, thử lại sau 15 s hoặc khi đóng app, và gọi `onWriteError` một lần cho mỗi tệp. `WorkerHostAPI` gửi `save.failed` để shell báo người dùng, không phụ thuộc quyền thông báo của app.
- Path tuyệt đối bị ép về tương đối; `..`, `\0`, segment lạ, path > 256 ký tự hay > 16 cấp đều bị chặn.

Test: `VirtualFileSystem.test.ts`, `PathSandbox.test.ts`.

`AppDataStorage`: một tệp không đọc được không làm cả app chuyển sang bộ nhớ tạm. Tệp đó vẫn có trong `exists()`/`list()`, `readText()` báo lỗi, và bản cũ được cố giữ ở `<tên>.bak` trước khi app ghi đè. `state.json` hỏng cũng được giữ ở `state.json.bak`. Ghi thất bại cũng được thử lại và báo như `VirtualFileSystem`.
