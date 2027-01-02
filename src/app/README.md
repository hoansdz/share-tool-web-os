# `src/app/` — Next.js App Router

Chứa layout gốc, trang chủ, chế độ chia sẻ ứng dụng, PWA manifest, các API route và CSS nền tảng của WebOS.

## Nội dung

- `layout.tsx`: `<html lang="vi">`, metadata, viewport (`viewportFit: "cover"`), nạp `globals.css`.
- `page.tsx`: render `<DesktopShell />`, hoặc `<SharedAppShell appId=… />` khi có query `/?shared=<appId>`. Trang là static; mọi trạng thái nằm ở client. `searchParams` là `Promise` (Next 16) nên được `await` trước khi đọc `shared`.
- `share/[appId]/page.tsx`: route `/share/<appId>` cho chế độ chia sẻ độc lập; `params` là `Promise` và được `await`.
- `apps/[appId]/source/route.ts`: trả toàn bộ mã nguồn của một app trong `public/apps/` trong một lượt tải, nên manifest không cần liệt kê `modules`. Kèm các tệp trực tiếp trong `schedule/` để engine tạo SDK `Scheduler`; bỏ `schedule/libs/` và `tests/`.
- `manifest.ts`: web app manifest PWA gồm tên, `display: standalone` và 3 biểu tượng (`/icons/*.png`).
- `globals.css`: Tailwind v4 (`@import "tailwindcss"`), nạp thêm `design-system.css` và `sandbox-apps.css`, kèm token hình ảnh và class nền tảng của OS:
  - Token nền sáng ở `:root` và `[data-wallpaper]`: `--os-bg`, `--os-surface`, `--os-line`, `--os-text`, `--os-muted`, `--os-accent` (ghi đè bởi Settings), `--os-card-bg`, `--os-surface-strong`, `--os-field-bg`, `--os-traffic-*`; `[data-compact="true"]` thu gọn dock.
  - `.os-desktop-bg`: wallpaper sáng theo `data-wallpaper` (Aurora, Daylight, Mint, Sand) với gradient mềm.
  - `.os-app-viewport`: `contain: layout paint style`, `isolation: isolate`, `overflow: hidden` để nội dung tool không vẽ đè title bar, menu bar hay dock.
  - `.os-window`: `contain: layout paint`, `will-change: transform` khi kéo/resize.
  - Node renderer: `.os-text-*`, `.os-card*`, `.os-field*`, `.os-button*`, `.os-tab*`, `.os-table*`, `.os-stat`, `.os-badge`, `.os-alert`, `.os-code`, `.os-progress`, `.os-list`, `.os-divider`.
  - Chrome: `.os-menubar`, `.os-menu-button`, `.os-traffic-*`, `.os-desktop-icons`/`.os-desktop-icon*`, `.os-dock-*`, `.os-taskbar-*` (mobile), `.os-context-menu*`, `.os-launcher-card`, `.os-boot-track`, `.os-skip-link`.
  - `prefers-reduced-motion`: tắt animation/transition; `:focus-visible` dùng màu signal. Ô nhập nằm trong khung có `focus-within:ring-*` không vẽ viền riêng để tránh hai viền lồng nhau.
- `design-system.css`: biến màu ngữ nghĩa sáng/tối (`--os-theme-surface`, `--os-theme-background`, `--os-theme-primary`, `--os-theme-secondary`, `--os-theme-text`, `--os-theme-text-muted`, `--os-theme-border`, `--os-theme-danger`, `--os-theme-success`, `--os-theme-warning`, `--os-theme-accent`), quy tắc `@container tool` cho `AdaptiveScaffold`, `ResponsiveLayout`, `ResizableSplit` và `.os-grid` (3–6 cột tự thu về 2 cột dưới `620px`), và kiểu dáng dùng chung cho widget WebOS Design System (`os-nav-*`, `os-bottom-nav*`, `os-segmented*`, `os-button-*`, `os-resize-*`, `os-spinner`, `os-skeleton`, `os-loading-in` (khung chờ chỉ hiện sau 0,2 giây để tải nhanh không nháy), `os-tooltip-*`, `os-calendar-*`, `os-kanban*`).

## Cách hoạt động

### Chế độ chia sẻ

`/share/<appId>` và `/?shared=<appId>` render `SharedAppShell` — chỉ gồm `AppViewport` và `Toaster`, không có MenuBar/Taskbar/DesktopIcons/Windows/Launcher/TitleBar, kèm khoảng đệm `safe-area-inset` trên thiết bị có tai thỏ/thanh cử chỉ. Shell vẫn khởi động engine, nạp manifest, kiểm tra `supportsMobile` và quyền `apps.runSandbox`.

### API route

- `api/tasks/queue`, `api/tasks/dispatch`: yêu cầu phiên Supabase của chính chủ tác vụ, hoặc header `x-dispatcher-secret` (xem `src/lib/task-access.ts`). `queue` chỉ nhận `enqueue`, `cancel`, `run_now`.
- `api/git/remote`: tải nội dung repo với tối đa `6` yêu cầu cùng lúc, trả `omitted` và `truncated` khi chạm giới hạn. Khi đẩy, nhận tên tệp có dấu cách, tiếng Việt và ký hiệu; chặn đường dẫn tuyệt đối, đoạn rỗng, `.`, `..`, `.git`, `\` và ký tự điều khiển (lỗi nêu rõ tên tệp). GitHub giữ quyền thực thi (`100755`) của tệp đã có; `expectedHeadSha` (tùy chọn) từ chối nếu nhánh đã có commit khác.
- `api/cloud/[...path]`: liệt kê thư mục theo trang `500` mục. `POST` ghi `kv`, ghi `files` và `files/copy` trả `413` `QUOTA_EXCEEDED` khi app vượt `WEBOS_CLOUD_QUOTA_MB` (mặc định `200 MB`); ghi bản nhỏ hơn luôn được phép. Kiểm tra và ghi không nằm trong một giao dịch nên các lần ghi đồng thời có thể vượt nhẹ. Key-value cần migration `0008`.
- `GET api/cloud/apps`: trả danh sách `appIds` của tài khoản đang đăng nhập có tệp hoặc key trên `OsCloud`, dùng khi xuất dữ liệu.
- `api/apps/public-bundles`: xem [api/apps/public-bundles/README.md](api/apps/public-bundles/README.md).
- `api/apps/public-ids`: xem [api/apps/public-ids/README.md](api/apps/public-ids/README.md).
- `api/autolang/user-snapshot`: xem [api/autolang/user-snapshot/README.md](api/autolang/user-snapshot/README.md).
- `api/scheduler/[...path]`: xem [api/scheduler/[...path]/README.md](api/scheduler/[...path]/README.md).
- `api/terminal/*`: xem [api/terminal/README.md](api/terminal/README.md).

## Cấu hình

- `next.config.ts` chỉ bật `@ducanh2912/next-pwa` khi `NODE_ENV=production`. Service worker sinh vào `public/sw.js` khi chạy `npm run build` (`next build --webpack`). Chế độ dev chạy Turbopack nên không có plugin webpack.
- Icon PNG được tạo bằng `scripts/generate-icons.mjs` (không có dependency ngoài).
