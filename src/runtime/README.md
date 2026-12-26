# `src/runtime/` — runtime sandbox

Hệ thống thực thi ứng dụng sandbox tách thành các tầng giao tiếp qua hợp đồng chung ở `contracts/`.

## Nội dung

| Thư mục | Chạy ở đâu | Nội dung |
| --- | --- | --- |
| `api/` | Worker / engine | Lõi API năng lực OS và bộ dựng UI schema thuần TypeScript — xem [api/README.md](api/README.md) |
| `autolang/scheduler/` | cả hai | Biên dịch, sinh mã và thực thi chương trình nền `schedule/*.atl` — xem [autolang/scheduler/README.md](autolang/scheduler/README.md) |
| `contracts/` | cả hai | Manifest (zod), UI schema + validator, FS/ABI, HostAPI, engine, message — xem [contracts/README.md](contracts/README.md) |
| `preview/` | main thread | Quản lý phiên Live Preview và lưu/khôi phục trạng thái tạm — xem [preview/README.md](preview/README.md) |
| `shell/` | main thread | `AppHost` (Worker + watchdog), `app-host-manager` (mở/đóng app, notify, bootstrap) — xem [shell/README.md](shell/README.md) |
| `worker/` | Web Worker | `tool.worker.ts`, host API, FS ảo, providers, engine adapter (Autolang + QuickJS) — xem [worker/README.md](worker/README.md) |

## Hợp đồng và giới hạn

- Shell không `postMessage` dữ liệu chưa xác thực sang Worker và không tin dữ liệu Worker trả về.
- Worker không có `window`, không có `fetch` thật, không truy cập OPFS ngoài scope `storage/<userId>/<appId>`.
- Engine QuickJS chạy trong Worker và chỉ dùng `WorkerHostAPI` để kiểm tra quyền.
- Ứng dụng native (`Files`, `Editor`, `Terminal`, `Store`, `Settings`, `Nhật ký hệ thống`, `Lịch chạy`) là mã tin cậy của shell, dùng chung `src/lib/os-fs.ts` và không chạy trong Worker.
- Thêm engine mới bằng cách thêm một mục trong `worker/engine/factory.ts`.
