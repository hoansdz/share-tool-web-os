# WebOS Tool Hub

WebOS chỉ hiển thị hồ sơ của phiên Supabase hiện tại. Khi chạy cục bộ chưa đăng nhập, giao diện hiển thị “Thiết bị này” và lưu riêng trong phạm vi `local`. Dữ liệu cũ trong các phạm vi thử nghiệm vẫn nằm trên thiết bị, không tự chuyển sang tài khoản thật.

Trên Windows AMD64, [executor của Scheduler](server/README.md) dùng Autolang Go v0.0.2 với DLL nhúng. Cần MinGW-w64 khi build và thư mục tạm có quyền ghi khi chạy.

Tab Schedule của Studio dùng [Scheduler API](server/README.md). Build Docker Linux AMD64 từ thư mục server. Đặt SCHEDULER_OWNER_ID là UUID Supabase của chủ tài khoản trên Next.js và Render, dùng chung SCHEDULER_API_TOKEN ở phía máy chủ. Dịch vụ AI (`OsAi`, module `os/ai`) cũng đi qua gateway này; cần quyền `ai` (`permissions.ai: true` ở ứng dụng hoặc `"ai"` ở lịch), mặc định 50 lượt/ngày (tính trước khi gửi, gồm cả lượt thử lại), tối đa 24000 ký tự, chờ mạng tối đa 60 giây trong một lượt chạy ứng dụng và nội dung được gửi tới nhà cung cấp AI đã cấu hình. Dịch vụ thông báo thiết bị (`OsNotify`, module `os/notify`, chỉ dành cho lịch) dùng Web Push qua `/api/scheduler/v1/notify/*` để gửi thông báo tới thiết bị đã bật trong Cài đặt → Thông báo.

[Triển khai Scheduler cho một người dùng](server/PRODUCTION_CHECKLIST.md) bằng Docker theo `render.yaml`. Sao lưu trước khi chạy [SQL 001–005](server/migrations/all_scheduler_migrations.sql). Blueprint yêu cầu `DATABASE_URL`, UUID chủ tài khoản và token để giữ lịch qua các lần khởi động lại. Đặt `SCHEDULER_BASE_URL` trên Next.js trỏ đúng máy chủ của bạn. Dịch vụ máy chủ đã được cấu hình lịch gọi định kỳ (cron job) để duy trì hoạt động liên tục.

Một "hệ điều hành web": desktop kéo/thả được trên máy tính, workspace dạng card toàn màn hình trên điện thoại (chỉ mở app khai báo `supportsMobile: true`). Giao diện nền sáng với các app hệ thống Native (Files, Editor kiểu Notepad++, Terminal Linux, App Store, Cài đặt, Chẩn đoán) và các app sandbox chạy trong **Web Worker riêng** bằng engine Autolang WASM hoặc QuickJS WASM. App không thấy DOM, `fetch` thật, `localStorage` — mọi năng lực đều đi qua SDK `os_*` / `ui_*` do OS kiểm soát. App Studio là trung tâm phát triển: soạn dự án, chạy thử, xuất/nhập gói và đọc tài liệu Autolang ngay trong app.

## Chạy nhanh

## Hướng dẫn cho AI và người đóng góp

Đọc tài liệu theo thứ tự phù hợp với việc cần làm, rồi kiểm tra mã nguồn hiện tại trước khi sửa. README là bản đồ kiến trúc, mã nguồn và schema là chuẩn cuối cùng.

- Tổng quan sản phẩm, lệnh phát triển và kiến trúc: tài liệu này.
- Đặc tả chuẩn cho AI Agent / MCP khi phát triển và kiểm thử ứng dụng Autolang: [`AUTOLANG_AGENT_GUIDE.md`](AUTOLANG_AGENT_GUIDE.md) (điểm kiểm tra biên dịch `/api/autolang/compile-all` và lệnh `npm run test:autolang`).
- Tạo app sandbox, manifest, quyền, lưu trữ và API app: [`public/apps/README.md`](public/apps/README.md), [`src/apps/README.md`](src/apps/README.md).
- Runtime, giao tiếp shell/worker và ranh giới bảo mật: [`src/runtime/README.md`](src/runtime/README.md), sau đó đọc README trong `contracts/`, `shell/` hoặc `worker/` liên quan.
- UI schema và Modifier: [`src/components/ui-renderer/README.md`](src/components/ui-renderer/README.md).
- Cửa sổ, ứng dụng native, trạng thái và cấu hình: README tương ứng dưới `src/components/`, `src/apps/` và `src/store/`.
- Supabase, migration và thiết lập backend: [`supabase/README.md`](supabase/README.md).

Quy ước khi làm việc:

- Giữ thay đổi tương thích với cả Autolang và QuickJS khi đụng SDK dùng chung. Kiểm tra khai báo trong `src/runtime/api/` và contract trước khi thêm API.
- App sandbox không được truy cập DOM, network thật hoặc `localStorage`. Dùng API OS được cấp quyền và storage theo app.
- Giữ `supportsMobile` trong manifest đồng bộ với trải nghiệm thực tế trên màn hình nhỏ. Link chia sẻ mở một app độc lập.
- Cập nhật app không đụng tới dữ liệu app của người dùng. Khi mở WebOS, mọi app mẫu và app từ Kho ứng dụng tự lên bản mới nhất, kể cả khi mã đã được sửa; bản trước đó nằm trong lịch sử phiên bản. Project có mã app riêng không bị ảnh hưởng.
- Theo dõi các giới hạn và hợp đồng trong README từng module. Nếu tài liệu mâu thuẫn với code, xác minh hành vi trong code và cập nhật README cùng thay đổi.
- Dự án dùng Next.js 16 với thay đổi riêng của phiên bản này. Trước khi sửa Next API, đọc hướng dẫn liên quan ở `node_modules/next/dist/docs/` và làm theo `AGENTS.md`.

Lệnh hiện có trong `package.json` gồm `npm run dev`, `npm run typecheck`, `npm test`, `npm run build` và `npm start`.

## Chạy nhanh

```bash
npm install
npm run dev        # http://localhost:3000  (Turbopack)
npm test           # unit tests: engine, sandbox, FS, manifest, UI schema
npm run typecheck
npm run build      # next build --webpack  → tạo service worker PWA
npm start
```

> `next-pwa` chèn webpack config, còn Next 16 mặc định Turbopack. Vì vậy plugin PWA chỉ được áp dụng khi `NODE_ENV=production` (xem `next.config.ts`); dev dùng Turbopack, build production dùng `--webpack`.

## Kiến trúc tổng quan

```
Shell (Next.js / React, main thread)
 ├─ src/components/…        UI OS: menu bar, dock, cửa sổ, Spotlight, renderer, toast
 ├─ src/store/              trạng thái cửa sổ + instance (zustand), settings, lỗi
 ├─ src/apps/registry.ts    native apps (tin cậy) + gói sandbox: /apps/<id>/manifest.json + main.atl|main.js
 ├─ src/apps/native/        Files, Editor, Terminal, Store, Settings, Nhật ký hệ thống, Lịch chạy
 ├─ src/lib/os-fs.ts        cây thư mục chung (OPFS + fallback RAM)
 ├─ src/lib/mobile-support.ts  kiểm tra supportsMobile theo manifest + breakpoint 767px
 └─ src/runtime/shell/      AppHost (1 Worker/instance), watchdog, event bridge, SharedAppShell (chia sẻ app)
        │  postMessage (contract ở src/runtime/contracts/messages.ts)
Worker (mỗi app sandbox một cái)
 ├─ src/runtime/worker/tool.worker.ts
 ├─ src/runtime/worker/engine/      Autolang WASM + QuickJS WASM
 ├─ src/runtime/worker/host/        WorkerHostAPI, VirtualFileSystem, PathSandbox
 └─ src/runtime/worker/host/providers/  net/env ảo, fixture dễ xóa

API app (dùng chung mọi engine)
 └─ src/runtime/api/                os-api + ui-api bằng TS, sinh khai báo @native
```

Bốn module thiết kế:

| Module | Nội dung | Trạng thái |
| --- | --- | --- |
| A — UI an toàn | `contain: layout paint style`, title bar do OS vẽ, badge `Wasm Sandboxed`, toast gắn nguồn, `os.ui.render(schemaJson)` | ✅ |
| B — Sandbox | 1 Worker/tool, giới hạn opcode + RAM, watchdog terminate, `os.net.fetch`/`os.env` ảo hóa, không egress | ✅ |
| C — FS đệm | fd + buffer RAM + `isDirty`, đọc ngay sau ghi, tự flush 2s / 2MB / khi đóng, ghi OPFS rồi `fs.sync`; cây chung với Files/Editor/Terminal | ✅ (đồng bộ Supabase là phase 2) |
| D — Store / sideload | catalog mock + cài/gỡ IndexedDB, cài app Studio theo yêu cầu; schema Supabase `0001` + `0002` cho users/apps/sharing | Mock ✅ / Supabase SQL ✅ |

## Giao diện & thư viện UI

- Giao diện **nền sáng** với 4 wallpaper (Aurora, Daylight, Mint, Sand), accent tùy chọn, icon ứng dụng trên desktop, dock kính mờ, cửa sổ bo góc, Spotlight launcher và đồng hồ trên thanh tác vụ và widget desktop (đồng hồ, bộ nhớ). Token nằm ở đầu `src/app/globals.css`; hệ thống token ngữ nghĩa sáng/tối cho Autolang Design System nằm ở `src/app/design-system.css`. Settings ghi `data-wallpaper`, `data-compact`, `--os-accent` lên `<html>`, đồng thời lưu lựa chọn ghim dock và ẩn/hiện icon desktop.
- Desktop dùng icon trên màn hình + dock gọn (launcher, app ghim, app đang chạy) + Spotlight + widget; mobile dùng thanh app gọn ở đáy. Chuột phải trên nền desktop, icon, dock và title bar mở menu ngữ cảnh dùng chung (portal, clamp viewport, điều hướng bàn phím); nội dung app giữ menu native của trình duyệt. Native apps tin cậy chạy trực tiếp trong shell, dùng chung window chrome với app sandbox.
- App không viết JSON tay: API UI có surface Compose-style (`Render`, `Row`, `Column`, `TextArea`, `Button`, `Modifier`, …), viết bằng TypeScript trong `src/runtime/api/`. Autolang dùng **kiến trúc mô-đun thống nhất** (`src/runtime/worker/engine/autolang/framework/` và `sdk/`): 10 module mặc định luôn sẵn sàng (`app/core`, `ui/basic`, `ui/layout`, `ui/input`, `os/core`, `os/storage`, `os/time`, `os/theme`, `os/async`, `os/scheduler`), các module chuyên dụng (`ui/navigation`, `ui/forms`, `ui/data`, `ui/overlay`, `ui/editor`, `ui/calendar`, `ui/chart`, `ui/canvas`, `ui/media`, `os/fs`, `os/db`, `os/net`, `os/schedule`, `os/dialog`, `os/editor`, `os/clipboard`, `os/keyboard`, `os/env`, `os/cloud`, `app/terminal`) bắt buộc khai báo `@import("...")`. Không có `@import("app/all")`, không duy trì chế độ legacy. Module Registry là nguồn dữ liệu chung cho trình biên dịch, gợi ý mã, tài liệu và MCP. QuickJS nhận thêm object `os`/`ui` và pad tham số mặc định. Xem bảng đầy đủ trong [`public/apps/README.md`](public/apps/README.md) và [`AUTOLANG_AGENT_GUIDE.md`](AUTOLANG_AGENT_GUIDE.md).
- Renderer chỉ render các node đã khai báo trong `src/runtime/contracts/ui.ts` và `src/runtime/contracts/ui-design-system.ts`: từ widget cơ bản (`text`, `button`, `input`, `textarea`, `select`, `checkbox`, `row`, `column`, `card`, `tabs`, `table`, `stat`, `badge`, `alert`, `progress`, `divider`, `list`, `tree`, `filepicker`, `codeEditor`, `markdown`, …) đến trọn bộ **WebOS Design System** gồm 7 nhóm (Điều hướng, Bố cục thích ứng như `AdaptiveScaffold`/`Split`, Hành động, Biểu mẫu, Hiển thị dữ liệu như `Calendar`/`DataGrid`/`Kanban`/`VirtualList`, Phản hồi & Lớp phủ, Biểu đồ & Đồ họa như `Chart`/`Canvas`). Tất cả đều là semantic HTML/SVG an toàn, không `dangerouslySetInnerHTML`. `filepicker` duyệt cây `~/` qua `osFs` (tùy chọn `file`, `dir` hoặc `save`) và phát `change` với đường dẫn tương đối so với `~`. Ứng dụng mẫu **Lịch & Tự động hóa** dùng `AdaptiveScaffold` + `NavigationItem` để tự chuyển đổi giữa thanh bên (máy tính), thanh biểu tượng (máy tính bảng) và thanh dưới kèm ngăn kéo (điện thoại).
- **Gọi thẳng sự kiện**: app Autolang đặt `"keepAlive": true` trong manifest thì mỗi lần bấm hoặc gõ chỉ gọi đúng callback, không chạy lại cả chương trình. Sự kiện không đổi gì trên màn hình có thể gọi `OsUi.skipRender()` để bỏ bước dựng lại.
- **Nhật ký hệ thống**: ghi lỗi app, app bị dừng, cập nhật, đồng bộ, lỗi mạng và sự kiện chậm ngay trên thiết bị; tự xóa sau 7 ngày hoặc khi vượt 5 MB, không gửi lên máy chủ.
- **OsIntent**: ứng dụng này mở ứng dụng khác để làm một việc rồi nhận kết quả về, ví dụ Nhật ký mở Editor để viết. Có nhiều ứng dụng phù hợp thì WebOS hỏi và nhớ lựa chọn; xem `src/runtime/shell/intents.ts`.
- **Trợ lý nối với Nhật ký**: bấm "Viết về chủ đề này" ở một chủ đề AI tìm được để mở Nhật ký với chủ đề điền sẵn; việc có bật "Tự tick khi viết xong Nhật ký" được tick khi chốt bài. Hai app trao đổi qua thư mục `shared/` chỉ đọc (`OsCloud.readShared`).
- **Bài học tuần** (Nhật ký): sáng thứ Hai máy chủ tìm bài đọc trên mạng, AI soạn từ vựng, cấu trúc và đề viết; thứ Bảy nhắc nếu chưa nộp, hết Chủ nhật thì khóa. Xem [`public/apps/journal/README.md`](public/apps/journal/README.md).
- **Đặt câu** (Nhật ký): mỗi ngày tự viết 3 câu tiếng Anh chọn theo lỗi hay mắc trong bài viết của bạn, AI chấm một lượt, kỹ năng làm sai quay lại hôm sau bằng câu khác. Xem [`public/apps/journal/README.md`](public/apps/journal/README.md).
- **Luyện tập TOEIC** (Nhật ký): câu hỏi dạng Part 5, 6, 7 có chấm và giải thích ngay, đọc lướt Part 7 có tính giờ, tự chọn phần và dạng câu để ôn bất cứ lúc nào, câu sai quay lại sau 1, 3, 7 ngày. Có sẵn đề dùng ngay; Schedule `practiceDaily` (tùy chọn) nhờ AI soạn đề mới lúc 5:30 từ thứ Hai đến thứ Bảy. Làm xong bài thì việc tương ứng ở Trợ lý được tick.
- **OsAi nhiều nhà cung cấp**: máy chủ thử lần lượt các dịch vụ trong `AI_PROVIDERS` và tự chuyển khi một nơi hết lượt hoặc lỗi. Gemini bật khi có `AI_GEMINI_API_KEY`, chỉ nhận yêu cầu từ lịch có quyền `ai.public`; nội dung riêng tư luôn ở nhà cung cấp chính. Xem [`server/internal/ai/README.md`](server/internal/ai/README.md).
- App native: **Files** (cây thư mục chung, tạo/copy/move/xoá/upload/download), **Editor** (nhiều tab, số dòng, tìm/thay thế, lưu, mở từ Files/Terminal), **Terminal** (`ls/cd/cat/echo/mkdir/touch/rm/mv/cp/tree/head/tail/wc/grep/find/stat/open/apps`, `curl`/`wget` gọi HTTP thật qua `fetch` của trình duyệt nên chịu CORS; `history` dùng lịch sử shell), **App Store**, **Cài đặt** (có nút tải toàn bộ dữ liệu về một tệp ZIP), **Nhật ký hệ thống** (lọc theo mức, app, thời gian; xem sự kiện ngay trước lỗi; sao chép báo cáo), **Lịch chạy** (xem và điều khiển mọi lịch tự động, kèm lịch sử chạy và lượt AI hôm nay). Gói Autolang công khai nổi bật gồm **Nhật ký** (`public/apps/journal`, lưu trên `OsCloud`, nhận xét tham khảo qua `OsAi`, nhắc viết mỗi ngày qua Schedule `remindJournal`) và **Trợ lý** (`public/apps/assistant`, tick việc hằng ngày và xem 14 ngày qua ở tab Hôm nay; gõ yêu cầu bằng lời, AI đề xuất lịch nhắc việc hoặc tìm chủ đề, chỉ tạo khi người dùng bấm Đồng ý).

## Điện thoại, App Studio & chế độ chia sẻ

- `supportsMobile` nằm trong manifest (`zod.strict()`). Thiếu hoặc `false` đều là **không hỗ trợ**: app bị ẩn khỏi Launcher/App Store trên màn hình ≤ 767px và nếu cố mở (kể cả từ liên kết chia sẻ) sẽ báo “Ứng dụng <tên> không hỗ trợ điện thoại.” thay vì tạo cửa sổ.
- App viết được bằng App Studio (`calculator`, `markdown-preview`, `focus-clock`, `note`, `notepad-pro`) là project template QuickJS/Autolang nằm trong `~/Apps`, cài theo yêu cầu từ App Store; core native chỉ giữ các app hệ thống. `public/apps/note` chỉ là fallback cho bản dựng chưa seed.
- App Store có nút chia sẻ sao chép `/share/<appId>`; mở `/share/<appId>` hoặc `/?shared=<appId>` chạy thẳng app toàn màn hình (`SharedAppShell`), **không** menu bar, dock/taskbar, cửa sổ hay nút đóng của OS. Dữ liệu AppData/FS vẫn theo tài khoản hiện tại; shell thử seed từ template nếu app chưa cài.
- App Studio có nút **Tài liệu** và lệnh **Tài liệu Autolang** (Ctrl+Shift+P): hướng dẫn manifest/`supportsMobile`, `@import`, vòng đời `Application`, Compose UI, `os.*`, lịch hẹn, chia sẻ, giới hạn C5 và ví dụ hoàn chỉnh. Nội dung là dữ liệu thuần trong `src/apps/native/studio/autolang-docs.ts`.
- Live Preview tự nạp lại sau mỗi lần lưu, giữ màn hình cũ nếu bản mới lỗi, và hiện vị trí lỗi kèm call stack. Kết quả kiểm thử gần nhất: [`docs/qa-report-2026-12-23.md`](docs/qa-report-2026-12-23.md).
- SQL Supabase: `supabase/migrations/0001_webos_core.sql` → `0002_webos_users_apps_sharing.sql` → `supabase/seed.sql` (xem [`supabase/README.md`](supabase/README.md)).

## Nguyên tắc bảo mật

- Manifest là thứ duy nhất OS tin; source, schema UI và nội dung toast đều là **dữ liệu không tin cậy**.
- App sandbox chỉ gọi được các hàm được khai báo trong những module SDK ở `src/runtime/worker/engine/autolang/` (mỗi module một tệp). Không có built-in `std/file`, `std/http`; `loadBuiltInLibraries()` không được gọi.
- QuickJS chạy trong Worker riêng với `QuickJSRuntime` riêng: memory limit, stack limit, interrupt deadline mỗi lần chạy. App có lớp `Application` giữ một context suốt phiên, script thường nhận context mới cho từng event; global chỉ có `os_*`/`ui_*`/alias Compose, `os`, `ui`, `console` và JS thuần — không `fetch`, DOM, `localStorage`, `std`, `process`. `require` chỉ nạp tệp `.js` trong gói app.
- Native apps là mã nguồn tin cậy của shell, bỏ qua Worker/sandbox nhưng dùng chung window chrome, settings và cây FS.
- Nhãn toast do OS tạo từ manifest: `[Hệ thống]` hoặc `[Nguồn: <Tên App> • Wasm]`; chuỗi từ tool được sanitize để không giả mạo nhãn.
- `os.fs` chặn `../`, ký tự lạ, path quá dài/quá sâu, và kiểm tra permission theo từng path.
- Shell validate mọi UI schema: tối đa 512 KB / 1200 node / độ sâu 28. Lỗi schema/runtime/exception đều ghi vào nhật ký hệ thống (`src/lib/system-log.ts`) và hiện trong app **Nhật ký hệ thống**.
- Năng lực mới: `os.db.*` (bộ sưu tập JSON riêng trong AppData, 32 KB/bản ghi, 2000 bản ghi, lọc dot-path), `os.auth.*` (userId + permission bits do shell cấp), `os.app.open` (mở app khác kèm tệp trong `~/`), `os_ui_toast` (cần quyền `notifications`, kẹp 1–20 giây), node `filepicker` duyệt `~/`. App Studio xuất/nhập gói `*.webos-project.json`, giới hạn tệp 2 MB và kiểm tra path nằm trong `~/`. Giới hạn C5: chưa có TypeScript engine / trình quản lý phụ thuộc; `typescript` vẫn là devDependency, không import vào runtime. Tài liệu đầy đủ nằm ngay trong App Studio (nút **Tài liệu**).
- Watchdog nằm ở **main thread**: vòng lặp trong WASM chặn worker, chỉ main thread terminate được. Compile tách riêng khỏi run để giới hạn thời gian áp dụng đúng chỗ.

## Hiệu năng

- Worker khởi tạo lazy, WASM nạp bằng `import()` động (không nằm trên critical path của shell).
- Renderer dùng `memo`, input được kiểm soát local gõ trễ 0 ms, sự kiện gộp 80 ms rồi render lại cả schema.
- `contain: layout paint style` + `overflow: hidden` trên viewport app; `will-change: transform` khi kéo cửa sổ.
- Manifest/source/cache module dùng lại trong phiên; store dùng selector zustand để tránh re-render toàn bộ desktop.
- FS: metadata và file nhỏ nằm hoàn toàn trong RAM; ghi không chờ I/O, OPFS xếp hàng nền.

## Chuyển mock sang thật

| Muốn thay | Sửa ở đâu |
| --- | --- |
| API mạng thật | `src/runtime/worker/host/providers/index.ts` (trả provider mới), xóa `providers/mock/` |
| Thiết bị thật | cùng `providers/index.ts`, implement `EnvProvider` |
| Store / CDN | `src/apps/registry.ts` (giữ nguyên `loadApp()` contract) |
| Đồng bộ FS lên Supabase | `src/runtime/worker/host/VirtualFileSystem.ts` (`onSync`) + `src/runtime/shell/app-host-manager.ts` (`onSync`) |
| Cơ chế cài đặt | `src/lib/install-repository.ts` (đã mock bằng IndexedDB) |
| Thư viện app/Store | `src/apps/native/store/catalog.ts` → thay bằng Supabase/query (`app_packages`, `app_releases`, `app_installs`) |

Mỗi thư mục kiến trúc có `README.md` riêng mô tả nội dung và hợp đồng của nó. Bắt đầu từ [`src/README.md`](src/README.md).


### Kiểm tra app đã lưu

Vitest bỏ qua thư mục sao lưu ~/Apps/.history và đọc cả schedule/*.manifest.json khi kiểm tra các dự án Autolang đã lưu.

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

### Kiểm tra tự động

`.github/workflows/web.yml` chạy kiểm tra kiểu, bundle, test và build cho phần web khi đẩy lên `main` hoặc mở pull request; `postgres-integration.yml` chạy cho `server/`.

### Tự tải lại ứng dụng

Khi cập nhật bằng AI, sửa đúng dự án đang chạy. `~/Apps/<id>` được ưu tiên trước `public/apps/<id>`. Khi mở WebOS, app mẫu và app có gói public được ép lên bản mới nhất, kể cả khi đã sửa. Muốn giữ bản riêng thì dùng mã app khác. Nếu dự án cá nhân hỏng, kiểm tra manifest và entry trong App Studio.

Shell kiểm tra lại app GUI sandbox sau khi ghi file (gom thay đổi trong 500 ms), khi mở lại hoặc quay về tab, và mỗi 10 giây khi tab hiển thị. Khi manifest, mã chính hoặc module thay đổi, shell chờ Worker rảnh, cửa sổ đã lưu và hộp thoại đã đóng rồi thay Worker, giữ cửa sổ và file đang mở. App có bản nháp cần báo `OsWindow.setDirty(true)` và đặt lại `false` khi đã lưu. Dữ liệu đã lưu vẫn còn. Trạng thái chỉ giữ trong RAM sẽ khởi tạo lại. Lệnh CLI đọc bản mới ở lần chạy tiếp theo.

### WebOS Native Linux Terminal

Ứng dụng Terminal của WebOS đã chuyển sang giao diện @xterm/xterm (@xterm/addon-fit, @xterm/addon-search) kết nối trực tiếp tới **Go Terminal Service** độc lập qua WebSocket, chạy trên container Linux cô lập theo từng người dùng.

- **Go Terminal Service**: server/cmd/terminal/, server/internal/terminal/, server/internal/container/, server/internal/workspace/.
- **Linux Runtime**: server/terminal-runtime/ (Ubuntu 24.04 LTS non-root) và server/docker-compose.terminal.yml.
- **WebOS & Autolang CLI**: server/cmd/webos/ (/usr/local/bin/webos) và server/cmd/atl/ (/usr/local/bin/atl).
- **API & Cầu nối trình duyệt**: /api/terminal/session, /api/terminal/cli, /api/terminal/bridge (SSE) cùng hook useTerminalBridge và bộ đồng bộ tệp workspace-sync.ts.
- **Lưu ý triển khai**: Cài đặt gói frontend bằng 
pm install, cấu hình TERMINAL_SERVICE_URL và TERMINAL_AUTH_SECRET trên server, sau đó khởi chạy Terminal Service bằng docker compose -f server/docker-compose.terminal.yml up --build.

Terminal yêu cầu phiên Supabase. Khi triển khai trên cloud, đặt TERMINAL_SERVICE_URL thành URL HTTPS của Terminal Service. Render Blueprint hiện chỉ khai báo Scheduler. Xem server/README.md trước khi triển khai Terminal.

Cloud Terminal chỉ mở cho chủ hệ thống. Dùng [Blueprint Terminal riêng](render-terminal.yaml) và [hướng dẫn cấu hình Render Free](server/README.md#webos-native-linux-terminal-service). Môi trường tạm chạy Bash và AGY bằng user thường. Terminal dùng chung hạn mức giờ Free với Scheduler nếu cùng workspace.

Khi khôi phục lịch sử cài đặt, WebOS kiểm tra các gói hiện có qua GET /api/apps/public-ids. Với Supabase đã cài đặt, kiểm tra quyền app_records và áp dụng supabase/migrations/0007_app_records_access.sql nếu thiếu quyền của authenticated.

Trong tối đa 5 giây đầu, src/instrumentation-client.ts gỡ riêng thuộc tính bis_skin_checked có giá trị 1 trên div để tránh cảnh báo hydration khi tiện ích trình duyệt sửa HTML. Các cảnh báo khác của React vẫn hiển thị.
