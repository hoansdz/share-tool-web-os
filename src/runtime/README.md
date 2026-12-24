# `src/runtime/` — runtime sandbox

Chia làm ba tầng, chỉ giao tiếp qua `contracts/`:

| Thư mục | Chạy ở đâu | Nội dung |
| --- | --- | --- |
| `contracts/` | cả hai | manifest (zod), UI schema + validator, FS/ABI, HostAPI, engine, message |
| `shell/` | main thread | `AppHost` (Worker + watchdog), `app-host-manager` (mở/đóng app, notify, bootstrap), native apps |
| `worker/` | Web Worker | `tool.worker.ts`, host API, FS ảo, providers, engine adapter (Autolang + QuickJS) |

Nguyên tắc:

- Shell không bao giờ `postMessage` dữ liệu chưa validate sang Worker và không tin dữ liệu Worker trả về.
- Worker không có `window`, không `fetch` thật, không truy cập OPFS ngoài scope `storage/<userId>/<appId>`.
- Engine QuickJS chạy trong Worker đó, không inject host object ngoài SDK `os_*`/`ui_*`; chỉ dùng `WorkerHostAPI` để kiểm tra quyền.
- Native apps (Files, Editor, Terminal, Store, Settings, Nhật ký hệ thống) là mã shell tin cậy, dùng chung cây FS `src/lib/os-fs.ts` và window chrome; chúng không chạy trong Worker.
- Thêm engine mới = thêm một entry trong `worker/engine/factory.ts`; không sửa shell.

Xem chi tiết: [contracts](contracts/README.md), [shell](shell/README.md), [worker](worker/README.md).
