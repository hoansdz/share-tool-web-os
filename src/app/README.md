# `src/app/` — Next.js App Router

- `layout.tsx`: `<html lang="vi">`, metadata, viewport (`viewportFit: "cover"`), import `globals.css`.
- `page.tsx`: render `<DesktopShell />`, hoặc `<SharedAppShell appId=… />` khi có query `/?shared=<appId>`. Trang là static; mọi trạng thái nằm ở client. `searchParams` là Promise (Next 16) nên được `await` trước khi đọc `shared`.
- `share/[appId]/page.tsx`: route `/share/<appId>` cho chế độ chia sẻ độc lập; `params` là Promise và được `await`.
- `manifest.ts`: web app manifest PWA — tên, `display: standalone`, 3 icon (`/icons/*.png`).
- `globals.css`: Tailwind v4 (`@import "tailwindcss"`), nạp thêm `design-system.css` và `sandbox-apps.css`, kèm token hình ảnh và class nền tảng của OS:
- `design-system.css`: biến màu ngữ nghĩa sáng/tối (`--os-theme-surface`, `--os-theme-background`, `--os-theme-primary`, `--os-theme-secondary`, `--os-theme-text`, `--os-theme-text-muted`, `--os-theme-border`, `--os-theme-danger`, `--os-theme-success`, `--os-theme-warning`, `--os-theme-accent`), quy tắc `@container tool` cho `AdaptiveScaffold` và `ResponsiveLayout`, và kiểu dáng dùng chung cho các widget WebOS Design System (`os-nav-*`, `os-bottom-nav*`, `os-segmented*`, `os-button-*`, `os-resize-*`, `os-spinner`, `os-skeleton`, `os-tooltip-*`, `os-calendar-*`, `os-kanban*`).
  - Token nền sáng ở `:root` + `[data-wallpaper]`: `--os-bg`, `--os-surface`, `--os-line`, `--os-text`, `--os-muted`, accent `--os-accent` (ghi đè bởi `--os-accent` từ Settings), `--os-card-bg`, `--os-surface-strong`, `--os-field-bg`, và bộ màu traffic light `--os-traffic-*`; `[data-compact="true"]` thu gọn dock.
  - `.os-desktop-bg`: wallpaper sáng theo `data-wallpaper` (Aurora, Daylight, Mint, Sand) với gradient mềm thay cho grid "control deck".
  - `.os-app-viewport`: `contain: layout paint style`, `isolation: isolate`, `overflow: hidden` → nội dung tool không vẽ đè title bar/menu bar/dock.
  - `.os-window`: `contain: layout paint`, `will-change: transform` khi kéo/resize.
  - Node renderer: `.os-text-*`, `.os-card*`, `.os-field*`, `.os-button*`, `.os-tab*`, `.os-table*`, `.os-stat`, `.os-badge`, `.os-alert`, `.os-code`, `.os-progress`, `.os-list`, `.os-divider`.
  - Chrome: `.os-menubar`, `.os-menu-button`, `.os-traffic-*`, `.os-desktop-icons`/`.os-desktop-icon*`, `.os-dock-*`, `.os-taskbar-*` (mobile), `.os-context-menu*` (menu chuột phải), `.os-launcher-card`, `.os-boot-track`, `.os-skip-link`.
  - `prefers-reduced-motion`: tắt animation/transition; `:focus-visible` dùng màu signal. Ô nhập nằm trong khung có `focus-within:ring-*` không vẽ viền riêng để tránh hai viền lồng nhau.

## Chế độ chia sẻ

`/share/<appId>` và `/?shared=<appId>` render `SharedAppShell` — chỉ gồm `AppViewport` + `Toaster`, không MenuBar/Taskbar/DesktopIcons/Windows/Launcher/TitleBar. Shell vẫn khởi động engine, nạp manifest, kiểm tra `supportsMobile` và quyền `apps.runSandbox`, seed từ template nếu app chưa có trong `~/Apps`.

## API route

- `api/tasks/queue`, `api/tasks/dispatch`: yêu cầu phiên Supabase của chính chủ tác vụ, hoặc header `x-dispatcher-secret`. Xem `src/lib/task-access.ts`. `queue` chỉ nhận `enqueue`, `cancel`, `run_now`.
- `api/git/remote`: tải nội dung repo với tối đa 6 yêu cầu cùng lúc, trả `omitted` và `truncated` khi chạm giới hạn.
- `api/git/remote` khi đẩy: nhận tên tệp có dấu cách, tiếng Việt và ký hiệu; chặn đường dẫn tuyệt đối, đoạn rỗng, `.`, `..`, `.git`, `\` và ký tự điều khiển, lỗi nêu rõ tên tệp. GitHub giữ quyền thực thi (`100755`) của tệp đã có. `expectedHeadSha` (tùy chọn) khiến yêu cầu bị từ chối nếu nhánh đã có commit khác.
- `api/cloud/[...path]`: liệt kê thư mục theo trang 500 mục. `POST` ghi `kv`, ghi `files` và `files/copy` trả 413 `QUOTA_EXCEEDED` khi app vượt `WEBOS_CLOUD_QUOTA_MB` (mặc định 100 MB). Ghi bản nhỏ hơn luôn được phép. Kiểm tra và ghi không nằm trong một giao dịch, nên các lần ghi đồng thời có thể vượt nhẹ. Key-value cần migration 0008.
- `GET api/cloud/apps`: danh sách `appIds` của tài khoản đang đăng nhập có tệp hoặc key trên OsCloud, dùng khi xuất dữ liệu.
- `api/apps/public-bundles`: danh sách app public có gói cập nhật.

## PWA

`next.config.ts` chỉ bật `@ducanh2912/next-pwa` khi `NODE_ENV=production`. Service worker được sinh vào `public/sw.js` lúc `npm run build` (`next build --webpack`). Dev chạy Turbopack nên không có plugin webpack.

Icon PNG được tạo bằng `scripts/generate-icons.mjs` (không dependency), không phải file nhị phân hand-edit.
