# WebOS Native Linux Terminal (`src/apps/native/terminal`)

Ứng dụng Terminal của WebOS (giữ nguyên App ID `terminal` trong registry, launcher và App Studio) đã được thay thế từ shell giả lập (`commands.ts`) sang giao diện **xterm.js** kết nối trực tiếp tới **Go Terminal Service** qua WebSocket.

## Cấu trúc

- `terminal.tsx`: Giao diện Terminal dùng `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-search`. Hỗ trợ nhiều tab độc lập, tìm kiếm, điều chỉnh cỡ chữ, thanh phím hỗ trợ di động (`ESC`, `CTRL`, `ALT`, `TAB`, mũi tên, `|`, `/`, `~`), trạng thái kết nối và nút kết nối lại. Không có chế độ fallback sang terminal giả lập.
- `client.ts`: REST và WebSocket client gọi `/api/terminal/session` để lấy token ngắn hạn, sau đó kết nối tới `/v1/terminal/sessions` và `WS /v1/terminal/sessions/{id}/ws`.
- `types.ts`: Các kiểu dùng chung cho luồng tương thích ứng dụng CLI (`TermLine`, `AppCommand`, `CliRequest`).
- `use-cli.ts`: Adapter giữ tương thích với `TerminalApplication` (Autolang/QuickJS) thông qua `startTerminalApp`.
- `examples.ts`: Mẫu ứng dụng Autolang/QuickJS CLI và `buildTerminalAutolangApp` (được dùng bởi `/api/autolang/compile-all`).
- `terminal.test.ts`: Kiểm thử tương thích `TerminalApplication`, định dạng output và kiểm tra ràng buộc manifest CLI.

## Các tệp đã gỡ bỏ

- `commands.ts`: Bộ phân tích và giả lập lệnh Linux cũ đã được xóa hoàn toàn.
- `context.ts`: Ngữ cảnh giả lập cũ đã được thay bằng executable `webos` viết bằng Go (`/usr/local/bin/webos`).

## Cài đặt gói giao diện

Chạy lệnh sau trên môi trường có Node.js/npm để cài các gói xterm:

```bash
npm install
```

## Cấu hình server

Đặt các biến môi trường sau trên Next.js server (không truyền xuống container người dùng):

- `TERMINAL_SERVICE_URL`: Địa chỉ Go Terminal Service (mặc định `http://localhost:8788`).
- `TERMINAL_AUTH_SECRET`: Khóa ký HMAC-SHA256 dùng chung với Go Terminal Service để cấp token ngắn hạn (5 phút).
