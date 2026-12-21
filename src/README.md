# `src/` — mã nguồn ứng dụng

| Thư mục | Vai trò | README |
| --- | --- | --- |
| `app/` | App Router: layout, trang chủ, PWA manifest, CSS toàn cục | [app/README.md](app/README.md) |
| `apps/` | Registry tải gói công cụ từ `/apps/<id>/` | [apps/README.md](apps/README.md) |
| `components/` | UI do OS sở hữu (menu bar, dock, cửa sổ, renderer, toast) | [components/README.md](components/README.md) |
| `lib/` | Tiện ích thuần: cn, media query, sanitize, format, IndexedDB | [lib/README.md](lib/README.md) |
| `runtime/contracts/` | Schema + type dùng chung shell ↔ worker | [runtime/contracts/README.md](runtime/contracts/README.md) |
| `runtime/shell/` | Vòng đời Worker, watchdog, điều phối app | [runtime/shell/README.md](runtime/shell/README.md) |
| `runtime/worker/` | Môi trường thực thi bên trong Worker | [runtime/worker/README.md](runtime/worker/README.md) |
| `store/` | Trạng thái UI (zustand) | [store/README.md](store/README.md) |

Quy ước path alias: `@/*` → `./src/*`.

Luồng dữ liệu cơ bản:

```
DesktopShell → bootstrapShell() → openApp(id) → loadApp(id) → AppHost.start()
   → Worker boot → compile → ready → run (có watchdog)
   → os.ui.render(schemaJson) → validateUiJson() → store.setSchema() → SchemaRenderer
   → click/change → dispatchToolEvent() → Worker run() lại → schema mới
```

Không component nào được gọi trực tiếp vào engine hay giao tiếp với Worker; mọi thứ đi qua `src/runtime/shell/app-host-manager.ts`.

Trong tối đa 5 giây đầu, src/instrumentation-client.ts gỡ riêng thuộc tính bis_skin_checked có giá trị 1 trên div để tránh cảnh báo hydration khi tiện ích trình duyệt sửa HTML. Các cảnh báo khác của React vẫn hiển thị.
