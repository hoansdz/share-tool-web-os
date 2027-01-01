# `docs/architecture.md` — kiến trúc hệ thống

Tổng quan các lớp kiến trúc, luồng dữ liệu, cơ chế nạp và tự tải lại ứng dụng, lưu trữ và hiệu năng của WebOS Tool Hub.

## Các lớp hệ thống

```text
Shell (Next.js 16 / React 19, main thread)
 ├─ src/components/        UI OS: menu bar, dock, cửa sổ, Spotlight, renderer, toast
 ├─ src/store/             Trạng thái cửa sổ, instance (zustand), cài đặt, nhật ký lỗi
 ├─ src/apps/registry.ts   Ứng dụng native (tin cậy) và gói sandbox (/apps/<id>/...)
 ├─ src/apps/native/       Tệp tin, Editor, Terminal, App Studio, Kho, Cài đặt, Nhật ký, Lịch chạy
 ├─ src/lib/os-fs.ts       Cây thư mục chung (OPFS + fallback RAM)
 ├─ src/lib/mobile-support.ts  Kiểm tra supportsMobile (ngưỡng 767px)
 └─ src/runtime/shell/     AppHost (1 Worker/instance), watchdog, event bridge, SharedAppShell
        │  postMessage (hợp đồng ở src/runtime/contracts/messages.ts)
Worker (mỗi app sandbox một Worker riêng)
 ├─ src/runtime/worker/tool.worker.ts
 ├─ src/runtime/worker/engine/          Autolang WASM (0.0.41) + QuickJS WASM (0.31)
 ├─ src/runtime/worker/host/            WorkerHostAPI, VirtualFileSystem, PathSandbox
 └─ src/runtime/worker/host/providers/  net/env ảo hóa và fixture

API ứng dụng (dùng chung mọi engine)
 └─ src/runtime/api/       os-api, os-sdk, ui-api, terminal-api
```

Các dịch vụ máy chủ Go độc lập trong `server/`:

- **Scheduler Server** (`server/cmd/server/`, `server/internal/serverapp/`): chạy tác vụ nền Autolang (`github.com/hoansdz/autolang-compiler v0.0.9`), cung cấp API lịch, AI (`OsAi`) và Web Push (`OsNotify`). Chi tiết tại [server/README.md](../server/README.md).
- **Terminal Service** (`server/cmd/terminal/`): dịch vụ HTTP/WebSocket cho Terminal Linux. Chi tiết tại [terminal.md](terminal.md).

## Luồng dữ liệu

```text
DesktopShell → bootstrapShell() → openApp(id) → loadApp(id) → AppHost.start()
  → Worker boot → compile → ready → run (có watchdog)
  → os.ui.render(schemaJson) → validateUiJson() → store.setSchema() → SchemaRenderer
  → click/change → dispatchToolEvent() → Worker xử lý → schema mới
```

- Không component UI nào gọi trực tiếp engine hay giao tiếp với Worker; mọi tương tác đi qua `src/runtime/shell/app-host-manager.ts`.
- Plugin PWA (`next-pwa`) chỉ gắn khi `NODE_ENV=production` với `next build --webpack`; `next dev` dùng Turbopack (xem `next.config.ts`). Tệp `.md` và `.map` bị loại khỏi bộ nhớ đệm ngoại tuyến.
- Trong tối đa 5 giây đầu khởi động, `src/instrumentation-client.ts` gỡ thuộc tính `bis_skin_checked="1"` trên thẻ `div` để tránh cảnh báo hydration từ tiện ích trình duyệt.

## Nạp ứng dụng, tự cập nhật và tự tải lại

- **Thứ tự ưu tiên**: `~/Apps/<id>` được ưu tiên trước `public/apps/<id>`. Ứng dụng native trong `src/apps/registry.ts` không nạp mã từ mạng.
- **Tài khoản và phạm vi dữ liệu**: WebOS chỉ hiển thị hồ sơ của phiên Supabase hiện tại. Khi chạy cục bộ chưa đăng nhập, giao diện hiển thị “Thiết bị này” và lưu riêng trong phạm vi `local`.
- **Tự cập nhật gói mẫu/công khai**: Khi mở WebOS, ứng dụng mẫu và ứng dụng từ Kho ứng dụng có gói công khai tự cập nhật lên bản mới nhất (bản trước nằm trong lịch sử phiên bản). Dự án có mã app riêng không bị ảnh hưởng. Khi khôi phục lịch sử cài đặt, WebOS đối chiếu danh sách gói qua `GET /api/apps/public-ids`.
- **Không tự cài template**: Tài khoản thật chỉ được tạo các thư mục cơ bản; WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ.
- **Dịch vụ nền sau đồng bộ**: Khi khởi động, shell gom toàn bộ tác vụ đồng bộ (cài đặt, chỉ mục tệp, ứng dụng tự tạo, danh sách cài đặt, cập nhật gói). Sau khi tất cả hoàn tất, `BackgroundServiceCoordinator` (`src/runtime/shell/background-services.ts`) chờ ổn định `3 s` rồi mới lần lượt chạy các dịch vụ đang bật (`webos:app-scheduler` và `backgroundServices` khai báo trong manifest ứng dụng sandbox). Hỗ trợ chế độ `once` (chạy xong tự dừng) và `interval` (chạy định kỳ, tự giải phóng Worker giữa các lượt), kèm công tắc bật/tắt trong Cài đặt → Ứng dụng.
- **Tự tải lại (Hot Reload)**: Shell kiểm tra lại app GUI sandbox sau khi ghi tệp (gom thay đổi trong `500 ms`), khi mở lại/quay về tab, và định kỳ mỗi `10 s` khi tab hiển thị (`src/runtime/shell/app-host-manager.ts`). Khi manifest, mã chính hoặc module đổi, shell chờ Worker rảnh, cửa sổ đã lưu và hộp thoại đã đóng rồi thay Worker nhưng giữ nguyên cửa sổ và tệp đang mở. Ứng dụng có bản nháp cần gọi `OsWindow.setDirty(true)` và đặt lại `false` khi đã lưu.
- **Mở cùng WebOS (`autoStart`)**: App có `"autoStart": true` trong manifest, hoặc được bật trong Cài đặt → Ứng dụng → **Mở cùng WebOS**, tự mở khi WebOS khởi động (tối đa 8 app).
- **Giữ phiên (`keepAlive`)**: App Autolang đặt `"keepAlive": true` trong manifest sẽ gọi thẳng callback khi bấm/gõ thay vì chạy lại cả chương trình. Sự kiện không đổi giao diện có thể gọi `OsUi.skipRender()`.

## Lưu trữ và đồng bộ

- **Hệ thống tệp ảo (VFS)**: `src/runtime/worker/host/VirtualFileSystem.ts` quản lý fd và buffer RAM. Dữ liệu đọc được ngay sau khi ghi; tự động flush xuống OPFS sau `2 s` kể từ lần ghi chưa lưu đầu tiên, khi buffer đạt `2 MB`, hoặc khi gọi `flushAll()` lúc đóng app. Khi ghi lỗi, VFS thử lại sau `15 s`.
- **Dữ liệu cục bộ trình duyệt**: Lịch sử cài đặt lưu ở IndexedDB (`src/lib/install-repository.ts`); nhật ký hệ thống lưu ở IndexedDB `webos-log` (`src/lib/system-log.ts`), tối đa `7 ngày` hoặc `5 MB`, không gửi lên máy chủ.
- **Đám mây & cơ sở dữ liệu**: SQL Supabase gồm các migration `0001`–`0009` trong `supabase/migrations/` (xem [supabase/README.md](../supabase/README.md)). Dịch vụ Scheduler dùng PostgreSQL qua `server/migrations/all_scheduler_migrations.sql`.
- **Thay thế mock sang dịch vụ thật**:

| Thành phần | Vị trí thay thế |
| --- | --- |
| Mạng (`OsNet`) và môi trường (`OsEnv`) | `src/runtime/worker/host/providers/index.ts` (bỏ `providers/mock/`) |
| Kho ứng dụng / CDN | `src/apps/registry.ts` (giữ hợp đồng `loadApp()`) |
| Đồng bộ FS lên Supabase | `src/runtime/worker/host/VirtualFileSystem.ts` (`onSync`) và `src/runtime/shell/app-host-manager.ts` |
| Cơ chế cài đặt | `src/lib/install-repository.ts` |
| Danh mục Kho ứng dụng | `src/apps/native/store/catalog.ts` |

## Hiệu năng

- Worker khởi tạo lazy; WASM nạp bằng `import()` động ngoài critical path của shell.
- `SchemaRenderer` dùng `memo`; input cục bộ gõ trễ `0 ms`, sự kiện gộp `80 ms` trước khi dựng lại schema.
- Khung hiển thị app dùng `contain: layout paint style` và `overflow: hidden`; khi kéo cửa sổ dùng `will-change: transform`.
- Store dùng selector Zustand để tránh re-render toàn desktop; metadata và tệp nhỏ nằm trong RAM, ghi OPFS xếp hàng nền.
