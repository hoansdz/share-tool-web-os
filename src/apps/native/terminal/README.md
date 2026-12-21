# WebOS Native Linux Terminal (`src/apps/native/terminal`)

Ứng dụng Terminal của WebOS (giữ nguyên App ID `terminal` trong registry, launcher và App Studio) đã được thay thế từ shell giả lập (`commands.ts`) sang giao diện **xterm.js** kết nối trực tiếp tới **Go Terminal Service** qua WebSocket.

## Cấu trúc

- `terminal.tsx`: Giao diện Terminal dùng `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-search`. Hỗ trợ nhiều tab độc lập, tìm kiếm, điều chỉnh cỡ chữ, thanh phím hỗ trợ di động (`ESC`, `CTRL`, `ALT`, `TAB`, mũi tên, `|`, `/`, `~`), trạng thái kết nối và nút kết nối lại. Không có chế độ fallback sang terminal giả lập.
- `client.ts`: REST và WebSocket client gọi `/api/terminal/session` để lấy token ngắn hạn, sau đó kết nối tới `/v1/terminal/sessions` và `WS /v1/terminal/sessions/{id}/ws`.
- `use-terminal-bridge.ts`: Hook đăng ký SSE `/api/terminal/bridge` để nhận và thực thi các lệnh tương tác trình duyệt (`open`, `studio`, `run`, `notify`, `clipboard`, `window`, `settings`, `app`).
- `workspace-sync.ts`: Re-export và helper pull/push dùng chung giữa Go Workspace API và cây tệp `osFs`.
- `workspace-sync-types.ts`: Các kiểu dữ liệu `WorkspaceFileState`, `SyncStatusSnapshot`, `WorkspaceConflict`, `ProjectPathMapping`.
- `workspace-sync-conflicts.ts`: Quy tắc loại trừ thư mục/tệp nhạy cảm, ánh xạ đường dẫn WebOS ↔ Linux, băm SHA-256 và hàm quyết định xung đột 3 chiều (`decideSyncAction`).
- `workspace-sync-manager.ts`: `WorkspaceSyncManager` điều phối đồng bộ hai chiều theo phạm vi dự án (polling 1.5s, debounce push, chống vòng lặp, `mkdir`/`rename`/`delete`, hủy request khi đổi dự án).
- `use-workspace-sync.ts`: Hook React gắn `WorkspaceSyncManager` với dự án đang mở trong App Studio.
- `types.ts`: Các kiểu dùng chung cho luồng tương thích ứng dụng CLI (`TermLine`, `AppCommand`, `CliRequest`).
- `use-cli.ts`: Adapter giữ tương thích với `TerminalApplication` (Autolang/QuickJS) thông qua `startTerminalApp`.
- `examples.ts`: Mẫu ứng dụng Autolang/QuickJS CLI và `buildTerminalAutolangApp` (được dùng bởi `/api/autolang/compile-all`).
- `terminal.test.ts`: Kiểm thử tương thích `TerminalApplication`, định dạng output và kiểm tra ràng buộc manifest CLI.

## Các tệp đã gỡ bỏ

- `commands.ts`: Bộ phân tích và giả lập lệnh Linux cũ đã được xóa hoàn toàn.
- `context.ts`: Ngữ cảnh giả lập cũ đã được thay bằng executable `webos` viết bằng Go (`/usr/local/bin/webos`).

## Cài đặt gói giao diện

Ba gói xterm đã được khai báo trong `package.json`. Chạy `npm install` tại thư mục gốc trước khi khởi động Next.js. Nếu cần cài riêng các gói này, chạy lệnh sau:

```bash
npm install
```

## Cấu hình server

Đặt các biến môi trường sau trên Next.js server (không truyền xuống container người dùng):

- `TERMINAL_SERVICE_URL`: Địa chỉ Go Terminal Service (mặc định `http://localhost:8788`).
- `TERMINAL_AUTH_SECRET`: Khóa ký HMAC-SHA256 dùng chung với Go Terminal Service để cấp token ngắn hạn (5 phút).

Terminal và đồng bộ workspace dùng cookie Supabase cùng origin để lấy token. Client không gửi ID hoặc vai trò người dùng khi xin token.

Cloud Terminal dùng UUID trong src/lib/terminal-owner.ts và token từ phiên Supabase. Kết nối lại sẽ kiểm tra session cũ trên server. Khi scan trả ephemeral=true, Studio đẩy lại file văn bản bị thiếu trên server. Cần xóa từ Studio nếu muốn xóa vĩnh viễn. Không dựa vào đồng bộ này để sao lưu file nhị phân hay cấu hình đăng nhập AGY.
