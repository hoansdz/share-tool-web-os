# `src/` — mã nguồn ứng dụng

Chứa toàn bộ mã nguồn WebOS gồm Next.js App Router, ứng dụng hệ thống, thành phần giao diện, dịch vụ Autolang, runtime sandbox và store.

## Nội dung

| Thư mục | Vai trò | README |
| --- | --- | --- |
| `app/` | App Router: layout, trang chủ, API route, PWA manifest, CSS toàn cục | [app/README.md](app/README.md) |
| `apps/` | Registry tải gói công cụ và ứng dụng native | [apps/README.md](apps/README.md) |
| `autolang/` | Dịch vụ ngôn ngữ Autolang (tokenizer, parser, completion, navigation, diagnostics) | [autolang/language-service/README.md](autolang/language-service/README.md) |
| `components/` | UI do OS sở hữu (menu bar, dock, cửa sổ, renderer, toast) | [components/README.md](components/README.md) |
| `lib/` | Tiện ích thuần: cn, media query, sanitize, format, hệ thống tệp, MCP | [lib/README.md](lib/README.md) |
| `runtime/` | Runtime sandbox: `contracts/`, `shell/`, `worker/`, `api/`, `preview/`, `autolang/` | [runtime/README.md](runtime/README.md) |
| `store/` | Trạng thái UI, xác thực, cài đặt và thông báo (zustand) | [store/README.md](store/README.md) |
| `utils/` | Tiện ích tích hợp dịch vụ ngoài (khởi tạo Supabase client) | [utils/supabase/README.md](utils/supabase/README.md) |

## Cách hoạt động

Quy ước path alias: `@/*` → `./src/*`.

```text
DesktopShell → bootstrapShell() → openApp(id) → loadApp(id) → AppHost.start()
   → Worker boot → compile → ready → run (có watchdog)
   → os.ui.render(schemaJson) → validateUiJson() → store.setSchema() → SchemaRenderer
   → click/change → dispatchToolEvent() → Worker run() lại → schema mới
```

- Không component nào được gọi trực tiếp vào engine hay giao tiếp với Worker; mọi thứ đi qua `src/runtime/shell/app-host-manager.ts`.
- Trong tối đa 5 giây đầu, `src/instrumentation-client.ts` gỡ riêng thuộc tính `bis_skin_checked` có giá trị `1` trên `div` để tránh cảnh báo hydration khi tiện ích trình duyệt sửa HTML. Các cảnh báo khác của React vẫn hiển thị.
