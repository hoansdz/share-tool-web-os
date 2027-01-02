# `docs/` — chỉ mục tài liệu WebOS

Danh mục toàn bộ tài liệu `.md` trong kho mã, phân nhóm theo chủ đề. Quy chuẩn viết tài liệu nằm ở [DOCS_STYLE.md](DOCS_STYLE.md).

## Tổng quan và hướng dẫn gốc

- [README.md](../README.md) — giới thiệu, lệnh chạy nhanh, cấu hình và bản đồ thư mục.
- [AGENTS.md](../AGENTS.md) — quy tắc bắt buộc cho AI agent khi làm việc trong kho mã.
- [AUTOLANG_AGENT_GUIDE.md](../AUTOLANG_AGENT_GUIDE.md) — đặc tả chuẩn phát triển và kiểm thử ứng dụng Autolang.
- [DOCS_STYLE.md](DOCS_STYLE.md) — quy chuẩn trình bày tài liệu.

## Tài liệu chuyên đề (`docs/`)

- [architecture.md](architecture.md) — các lớp hệ thống, luồng dữ liệu, nạp/tự tải lại app, lưu trữ và hiệu năng.
- [design-style.md](design-style.md) — phong cách giao diện: màu, chữ, khoảng cách, cửa sổ và thanh tác vụ.
- [features.md](features.md) — bảng tính năng và vị trí mã nguồn.
- [security.md](security.md) — mô hình bảo mật, quyền, giới hạn sandbox và UI schema.
- [terminal.md](terminal.md) — dịch vụ Terminal Linux bằng Go, API và triển khai.

## Ứng dụng và nội dung công khai

- [public/README.md](../public/README.md) — tài nguyên tĩnh công khai.
- [public/apps/README.md](../public/apps/README.md) — danh mục và quy tắc gói ứng dụng công khai.
- [public/apps/assistant/README.md](../public/apps/assistant/README.md) — ứng dụng Trợ lý.
- [public/apps/journal/README.md](../public/apps/journal/README.md) — ứng dụng Nhật ký.
- [public/apps/uptime-monitor/README.md](../public/apps/uptime-monitor/README.md) — ứng dụng Uptime Monitor.
- [public/apps/save-game/README.md](../public/apps/save-game/README.md) — ứng dụng Lưu game, mẫu dùng link API của lịch.
- [scheduler-demo/README.md](../scheduler-demo/README.md) — dự án mẫu Scheduler.
- [scheduler-demo/schedule/README.md](../scheduler-demo/schedule/README.md) — lịch mẫu của Scheduler.
- [scheduler-demo/shared/README.md](../scheduler-demo/shared/README.md) — module dùng chung của dự án mẫu.
- [scripts/README.md](../scripts/README.md) — kịch bản công cụ và đồng bộ bundle.

## Mã nguồn Web (`src/`)

- [src/README.md](../src/README.md) — tổng quan thư mục `src/`.
- [src/app/README.md](../src/app/README.md) — Next.js App Router và giao diện toàn cục.
- [src/app/api/apps/public-bundles/README.md](../src/app/api/apps/public-bundles/README.md) — API gói ứng dụng công khai.
- [src/app/api/apps/public-ids/README.md](../src/app/api/apps/public-ids/README.md) — API danh sách ID ứng dụng công khai.
- [src/app/api/autolang/user-snapshot/README.md](../src/app/api/autolang/user-snapshot/README.md) — API snapshot dự án người dùng.
- [src/app/api/scheduler/[...path]/README.md](../src/app/api/scheduler/%5B...path%5D/README.md) — proxy API Scheduler.
- [src/app/api/terminal/README.md](../src/app/api/terminal/README.md) — nhóm API Terminal.
- [src/app/api/terminal/bridge/README.md](../src/app/api/terminal/bridge/README.md) — cầu nối SSE Terminal.
- [src/app/api/terminal/cli/README.md](../src/app/api/terminal/cli/README.md) — API lệnh CLI Terminal.
- [src/app/api/terminal/session/README.md](../src/app/api/terminal/session/README.md) — API phiên Terminal.
- [src/apps/README.md](../src/apps/README.md) — registry và quản lý ứng dụng.
- [src/apps/native/README.md](../src/apps/native/README.md) — ứng dụng native.
- [src/apps/native/studio/README.md](../src/apps/native/studio/README.md) — App Studio.
- [src/apps/native/studio/hooks/README.md](../src/apps/native/studio/hooks/README.md) — hooks của App Studio.
- [src/apps/native/studio/scheduler/README.md](../src/apps/native/studio/scheduler/README.md) — tích hợp Scheduler trong Studio.
- [src/apps/native/terminal/README.md](../src/apps/native/terminal/README.md) — ứng dụng Terminal trên web.
- [src/autolang/language-service/README.md](../src/autolang/language-service/README.md) — dịch vụ ngôn ngữ Autolang.
- [src/components/README.md](../src/components/README.md) — thành phần giao diện OS.
- [src/components/editor/README.md](../src/components/editor/README.md) — thành phần soạn thảo.
- [src/components/launcher/README.md](../src/components/launcher/README.md) — Spotlight launcher.
- [src/components/notifications/README.md](../src/components/notifications/README.md) — thông báo toast.
- [src/components/shell/README.md](../src/components/shell/README.md) — desktop shell và cửa sổ.
- [src/components/ui-renderer/README.md](../src/components/ui-renderer/README.md) — renderer schema UI.
- [src/lib/README.md](../src/lib/README.md) — tiện ích hệ thống.
- [src/lib/push/README.md](../src/lib/push/README.md) — hỗ trợ Web Push phía web.
- [src/store/README.md](../src/store/README.md) — store Zustand.

## Runtime Sandbox (`src/runtime/`)

- [src/runtime/README.md](../src/runtime/README.md) — tổng quan runtime.
- [src/runtime/contracts/README.md](../src/runtime/contracts/README.md) — hợp đồng manifest, UI và message.
- [src/runtime/shell/README.md](../src/runtime/shell/README.md) — quản lý AppHost phía main thread.
- [src/runtime/worker/README.md](../src/runtime/worker/README.md) — worker thực thi app sandbox.
- [src/runtime/worker/engine/README.md](../src/runtime/worker/engine/README.md) — tầng adapter engine.
- [src/runtime/worker/engine/autolang/README.md](../src/runtime/worker/engine/autolang/README.md) — engine Autolang WASM.
- [src/runtime/worker/engine/quickjs/README.md](../src/runtime/worker/engine/quickjs/README.md) — engine QuickJS WASM.
- [src/runtime/worker/host/README.md](../src/runtime/worker/host/README.md) — WorkerHostAPI và VFS.
- [src/runtime/worker/host/providers/README.md](../src/runtime/worker/host/providers/README.md) — provider mạng và môi trường.
- [src/runtime/autolang/scheduler/README.md](../src/runtime/autolang/scheduler/README.md) — client Scheduler Autolang.
- [src/runtime/autolang/scheduler/transport/README.md](../src/runtime/autolang/scheduler/transport/README.md) — lớp transport Scheduler.

## Máy chủ Go (`server/`)

- [server/README.md](../server/README.md) — tổng quan Scheduler Server và Terminal Service.
- [server/PRODUCTION_CHECKLIST.md](../server/PRODUCTION_CHECKLIST.md) — danh sách triển khai sản xuất.
- [server/BENCHMARK.md](../server/BENCHMARK.md) — kết quả đo hiệu năng worker pool.
- [server/cmd/server/README.md](../server/cmd/server/README.md) — binary Scheduler Server.
- [server/cmd/executor/README.md](../server/cmd/executor/README.md) — binary `autolang-executor`.
- [server/cmd/terminal/README.md](../server/cmd/terminal/README.md) — binary Terminal Service.
- [server/internal/ai/README.md](../server/internal/ai/README.md) — gateway `OsAi`.
- [server/internal/api/README.md](../server/internal/api/README.md) — REST API Scheduler.
- [server/internal/container/README.md](../server/internal/container/README.md) — quản lý container và PTY.
- [server/internal/executor/README.md](../server/internal/executor/README.md) — executor CGO và RPC.
- [server/internal/monitor/README.md](../server/internal/monitor/README.md) — giám sát bộ nhớ container.
- [server/internal/notify/README.md](../server/internal/notify/README.md) — Web Push `OsNotify`.
- [server/internal/scheduler/README.md](../server/internal/scheduler/README.md) — vòng lặp lập lịch và SSE.
- [server/internal/serverapp/README.md](../server/internal/serverapp/README.md) — khởi tạo máy chủ.
- [server/internal/store/README.md](../server/internal/store/README.md) — lớp lưu trữ Memory/PostgreSQL.
- [server/internal/terminal/README.md](../server/internal/terminal/README.md) — phiên WebSocket Terminal.
- [server/internal/trial/README.md](../server/internal/trial/README.md) — chạy thử khi deploy lịch.
- [server/internal/worker/README.md](../server/internal/worker/README.md) — worker pool.
- [server/migrations/README.md](../server/migrations/README.md) — migration SQL của Scheduler.

## Cơ sở dữ liệu (`supabase/`)

- [supabase/README.md](../supabase/README.md) — thiết lập Supabase.
- [supabase/migrations/README.md](../supabase/migrations/README.md) — migration SQL Supabase.

## Lưu trữ lịch sử (`docs/archive/`)

- [archive/README.md](archive/README.md) — danh sách các báo cáo kiểm toán, nâng cấp và kiểm thử lịch sử.
