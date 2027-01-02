# WebOS Tool Hub

Hệ điều hành web nền sáng trên Next.js 16 và React 19: desktop kéo/thả trên máy tính và workspace toàn màn hình trên điện thoại (chỉ mở ứng dụng khai báo `supportsMobile: true`, ngưỡng `767px`). Ứng dụng hệ thống native chạy tin cậy trên shell; ứng dụng sandbox chạy trong Web Worker riêng bằng Autolang WASM (`0.0.41`) hoặc QuickJS WASM (`0.31`) và chỉ truy cập năng lực qua SDK `os_*` / `ui_*`.

## Tính năng chính

| Nhóm | Nội dung | Tài liệu chi tiết |
| --- | --- | --- |
| Ứng dụng native | Tệp tin, Editor, Terminal, App Studio, Kho ứng dụng, Cài đặt, Nhật ký hệ thống, Lịch chạy | [docs/features.md](docs/features.md) |
| Ứng dụng công khai (`public/apps/`) | `assistant`, `journal`, `uptime-monitor`, `save-game`, `data-explorer`, `mock-api-tester`, `note`, `quickjs-lab` | [public/apps/README.md](public/apps/README.md) |
| Scheduler (Go) | Chạy tác vụ nền `schedule/*.atl` bằng `github.com/hoansdz/autolang-compiler v0.0.9` (CGO) và PostgreSQL | [server/README.md](server/README.md) |
| AI (`OsAi`, `os/ai`) | Gateway OpenAI-compatible nhiều nhà cung cấp (`AI_PROVIDERS`), mặc định `50` lượt/ngày, `24000` ký tự | [server/internal/ai/README.md](server/internal/ai/README.md) |
| API của lịch (`export`) | Chương trình ngoài WebOS gọi lịch qua link và khóa riêng; mở bằng **Lấy link API** trong menu "..." của App Studio (kèm mã mẫu Flutter, curl và nút gọi thử), xem và quản lý tất cả trong **Lịch chạy** | [server/internal/api/README.md](server/internal/api/README.md) |
| Thông báo (`OsNotify`, `os/notify`) | Web Push cho lịch chạy qua `/api/scheduler/v1/notify/*` | [server/internal/notify/README.md](server/internal/notify/README.md) |
| Terminal Linux (Go) | `@xterm/xterm` kết nối WebSocket tới Go Terminal Service (Docker cục bộ hoặc `local-process` trên cloud) | [docs/terminal.md](docs/terminal.md) |

## Chạy nhanh

```bash
npm install
npm run dev
```

Mở `http://localhost:3000`. Khi chưa đăng nhập Supabase, giao diện hiển thị “Thiết bị này” và lưu riêng trong phạm vi `local`. `next dev` dùng Turbopack; plugin PWA chỉ bật khi `NODE_ENV=production` với `next build --webpack` (xem `next.config.ts`).

Các lệnh chính trong `package.json`:

| Lệnh | Mục đích |
| --- | --- |
| `npm run dev` | Chạy máy chủ phát triển (`next dev`) |
| `npm run typecheck` | Kiểm tra kiểu TypeScript (`tsc --noEmit`) |
| `npm test` | Chạy toàn bộ bộ kiểm thử Vitest (`vitest run`) |
| `npm run test:autolang` | Chạy bộ kiểm thử Autolang, bundle và tài liệu Studio |
| `npm run test:autolang:live` | Kiểm tra các dự án đã lưu trong `~/Apps` (cần mở tab WebOS đã đăng nhập) |
| `npm run sync:bundles` | Đồng bộ `<appId>.webos-project.json` và `public/apps/bundle-history.json` |
| `npm run check:bundles` | Kiểm tra bundle công khai đang khớp mã nguồn |
| `npm run build` | Build production (`next build --webpack`) và sinh service worker PWA |
| `npm start` | Chạy bản build production (`next start`) |
| `npm run docs:autolang` | Sinh tài liệu SDK Autolang |
| `npm run mcp` | Chạy máy chủ MCP (`scripts/webos-mcp.mjs`) |

## Cấu hình môi trường

Danh sách đầy đủ của máy chủ Go nằm tại `server/.env.example` và [server/README.md](server/README.md).

| Nhóm biến | Biến chính | Nơi dùng |
| --- | --- | --- |
| Scheduler | `SCHEDULER_BASE_URL`, `SCHEDULER_API_TOKEN`, `SCHEDULER_OWNER_ID`, `DATABASE_URL`, `SCHEDULER_STORE` | Next.js và `server/` (`render.yaml`) |
| AI (`OsAi`) | `AI_PROVIDERS`, `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_GEMINI_API_KEY`, `AI_DAILY_LIMIT` | `server/` ([internal/ai](server/internal/ai/README.md)) |
| Supabase & Cloud | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WEBOS_CLOUD_BUCKET`, `WEBOS_CLOUD_QUOTA_MB`, `WEBOS_CLOUD_MAX_FILE_MB` | Next.js và `server/` |
| Terminal Linux | `TERMINAL_SERVICE_URL`, `TERMINAL_AUTH_SECRET`, `TERMINAL_ALLOWED_ORIGINS`, `TERMINAL_CONTAINER_DRIVER` | Next.js và `server/` ([render-terminal.yaml](render-terminal.yaml)) |
| Link API của lịch | `SCHEDULER_PUBLIC_URL` (tùy chọn) | `server/` ([internal/api](server/internal/api/README.md)) |
| Web Push | `SCHEDULER_NOTIFY_SUBJECT` | `server/` ([internal/notify](server/internal/notify/README.md)) |

Không lưu khóa, mật khẩu, token hay UUID người dùng trong Git, tài liệu hoặc biến `NEXT_PUBLIC_`.

## Bản đồ thư mục

| Thư mục | Vai trò |
| --- | --- |
| `src/` | Mã nguồn Next.js, UI OS, store Zustand, ứng dụng native và runtime sandbox ([src/README.md](src/README.md)) |
| `public/apps/` | Gói ứng dụng sandbox công khai và `bundle-history.json` ([public/apps/README.md](public/apps/README.md)) |
| `server/` | Scheduler Server, CGO executor, Terminal Service và CLI `webos`/`atl` ([server/README.md](server/README.md)) |
| `supabase/` | Migration và seed cho Supabase ([supabase/README.md](supabase/README.md)) |
| `scripts/` | Kịch bản đồng bộ bundle, kiểm tra, benchmark và MCP ([scripts/README.md](scripts/README.md)) |
| `scheduler-demo/` | Dự án mẫu cho Scheduler ([scheduler-demo/README.md](scheduler-demo/README.md)) |
| `docs/` | Tài liệu chuyên đề, chỉ mục và báo cáo lịch sử ([docs/README.md](docs/README.md)) |

## Chỉ mục tài liệu

- [docs/README.md](docs/README.md) — danh mục toàn bộ tài liệu trong kho mã theo chủ đề.
- [docs/architecture.md](docs/architecture.md) — lớp kiến trúc, luồng dữ liệu, nạp/tự tải lại ứng dụng, lưu trữ và hiệu năng.
- [docs/design-style.md](docs/design-style.md) — quy tắc phong cách giao diện chung.
- [docs/features.md](docs/features.md) — bảng tính năng và vị trí mã nguồn.
- [docs/security.md](docs/security.md) — nguyên tắc sandbox, phân quyền và giới hạn an toàn.
- [docs/terminal.md](docs/terminal.md) — kiến trúc, API và cách chạy dịch vụ Terminal Linux.
- [AUTOLANG_AGENT_GUIDE.md](AUTOLANG_AGENT_GUIDE.md) — đặc tả chuẩn phát triển và kiểm thử ứng dụng Autolang.
- [server/PRODUCTION_CHECKLIST.md](server/PRODUCTION_CHECKLIST.md) — danh sách triển khai Scheduler.
- [docs/archive/README.md](docs/archive/README.md) — báo cáo kiểm toán, nâng cấp và kiểm thử lịch sử.

## Quy ước đóng góp

- Tuân thủ [AGENTS.md](AGENTS.md) và quy chuẩn tài liệu [docs/DOCS_STYLE.md](docs/DOCS_STYLE.md).
- Dự án dùng Next.js 16; trước khi sửa API Next.js, đọc tài liệu liên quan trong `node_modules/next/dist/docs/`.
- **Đồng bộ tài liệu bắt buộc**: khi sửa mã, tính năng, SDK API, component UI hoặc kiến trúc, phải cập nhật `README.md`, README của module liên quan, `AUTOLANG_AGENT_GUIDE.md` và `src/apps/native/studio/autolang-docs.ts` (khi ảnh hưởng Autolang SDK).
- **Đồng bộ bundle công khai**: khi sửa tệp trong `public/apps/<appId>/`, chạy `npm run sync:bundles` và kiểm tra bằng `npm run check:bundles`.
- Giữ tương thích cả Autolang và QuickJS khi chỉnh SDK dùng chung; ứng dụng sandbox không truy cập DOM, mạng thật hoặc `localStorage`.
- Tự động hóa CI chạy tại `.github/workflows/web.yml` và `.github/workflows/postgres-integration.yml`.
