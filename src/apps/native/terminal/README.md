# WebOS Native Linux Terminal (`src/apps/native/terminal`)

Ứng dụng Terminal của WebOS (giữ nguyên App ID `terminal` trong registry, launcher và App Studio) hoạt động trên **một màn hình Terminal duy nhất** với hai chế độ:
- **Chế độ cục bộ (mặc định):** chạy trực tiếp trên trình duyệt, thao tác thẳng trên cây tệp `osFs` và hỗ trợ nhóm lệnh `atl` (`build`, `check`, `bundle`, `deploy`, `list`, `run`, `version`), không tiêu tốn phiên máy chủ Cloud.
- **Chế độ Cloud (chỉ kết nối khi gọi lệnh):** dùng lệnh `terminal --cloud` (hoặc `cloud`, hay mở tác vụ AGY từ App Studio) để chuyển sang **xterm.js** kết nối tới **Go Terminal Service** qua WebSocket. Có thể xem chế độ bằng `terminal --status` hoặc quay về chế độ cục bộ bằng nút **Về Local**.

## Cấu trúc

- `local-shell.ts`: Bộ lệnh Local Terminal (`ls`, `cd`, `pwd`, `tree`, `cat`, `head`, `tail`, `wc`, `touch`, `mkdir`, `rm`, `cp`, `mv`, `stat`, `du`, `find`, `grep`, `echo` hỗ trợ `>`/`>>`, `apps`, `open`, `sync`, `cloud`, `help`, `history`, `clear` và nhóm lệnh `atl`). Nối lệnh bằng `&&` hoặc `;`; dấu nháy giữ nguyên ký tự đặc biệt. `|`, `||`, `&` bị từ chối trước khi chạy bất kỳ lệnh nào. `*` và `?` không nằm trong nháy được thay bằng tên khớp ở `ls`, `cat`, `wc`, `rm`, `cp`, `mv`, `grep` (chỉ ở phần tên cuối; không khớp thì giữ nguyên chữ); `rm -r` từ chối khi mẫu bao trùm toàn bộ `~`. `cp`/`mv` nhận nhiều nguồn khi đích là thư mục và không ghi đè tệp có sẵn. `atl list` nêu lý do với dự án có manifest hỏng.
- `LocalTerminalPane.tsx`: Giao diện Local Terminal hỗ trợ lịch sử phím mũi tên, tự hoàn tất `Tab` (tên có dấu cách hoặc ký tự đặc biệt được thêm `\`), `Ctrl+L` và `Ctrl+C`.
- `local-shell.test.ts`: Kiểm thử bộ lệnh Local Terminal và chuyển sang Cloud theo yêu cầu.
- `terminal.tsx`: Quản lý chuyển tab giữa Local (mặc định) và Cloud (chỉ gắn khi được kích hoạt). Giao diện Cloud dùng `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-search`. Hỗ trợ nhiều tab độc lập, tìm kiếm, điều chỉnh cỡ chữ, thanh phím hỗ trợ di động (`ESC`, `CTRL`, `ALT`, `TAB`, mũi tên, `|`, `/`, `~`), trạng thái kết nối và nút kết nối lại.
- `client.ts`: REST và WebSocket client gọi `/api/terminal/session` để lấy token ngắn hạn, sau đó kết nối tới `/v1/terminal/sessions` và `WS /v1/terminal/sessions/{id}/ws`.
- `use-terminal-bridge.ts`: Hook đăng ký SSE `/api/terminal/bridge` để nhận và thực thi các lệnh tương tác trình duyệt (`open`, `studio`, `run`, `notify`, `clipboard`, `window`, `settings`, `app`).
- `workspace-sync.ts`: Re-export và helper pull/push dùng chung giữa Go Workspace API và cây tệp `osFs`.
- `workspace-sync-types.ts`: Các kiểu dữ liệu `WorkspaceFileState`, `SyncStatusSnapshot`, `WorkspaceConflict`, `ProjectPathMapping`.
- `workspace-sync-conflicts.ts`: Quy tắc loại trừ thư mục/tệp nhạy cảm, ánh xạ đường dẫn WebOS ↔ Linux, băm SHA-256 và hàm quyết định xung đột 3 chiều (`decideSyncAction`).
- `workspace-sync-manager.ts`: `WorkspaceSyncManager` điều phối đồng bộ hai chiều theo phạm vi dự án (polling 1.5s, giãn dần tới 60s khi dịch vụ không phản hồi, debounce push, chống vòng lặp, `mkdir`/`rename`/`delete`, hủy request khi đổi dự án). Tệp không đọc được thì bỏ qua, thư mục không liệt kê được thì dừng lượt đồng bộ; cả hai không bao giờ được coi là đã xóa. Tệp trên máy được kiểm lại ngay trước khi ghi đè hoặc xóa.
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

Lệnh đóng app từ Cloud Terminal không đóng ngay cửa sổ còn thay đổi chưa lưu: WebOS mở hộp xác nhận và trả lỗi cho lệnh.
