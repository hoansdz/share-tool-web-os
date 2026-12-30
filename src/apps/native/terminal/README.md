# `src/apps/native/terminal/` — ứng dụng Terminal cục bộ và Cloud

Ứng dụng Terminal của WebOS (giữ nguyên mã `terminal`) hoạt động trên một màn hình với hai chế độ: cục bộ mặc định trên `osFs` và Cloud (xterm.js kết nối tới Go Terminal Service qua WebSocket khi người dùng chủ động gọi).

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `local-shell.ts` | Bộ lệnh Local Terminal (`ls`, `cd`, `pwd`, `tree`, `cat`, `head`, `tail`, `wc`, `touch`, `mkdir`, `rm`, `cp`, `mv`, `stat`, `du`, `find`, `grep`, `echo` hỗ trợ `>`/`>>`, `apps`, `open`, `sync`, `cloud`, `help`, `history`, `clear` và nhóm lệnh `atl`) |
| `LocalTerminalPane.tsx` | Giao diện Local Terminal hỗ trợ lịch sử phím mũi tên, tự hoàn tất `Tab` (tên có dấu cách hoặc ký tự đặc biệt được thêm `\`), `Ctrl+L` và `Ctrl+C` |
| `terminal.tsx` | Quản lý chuyển tab giữa Local (mặc định) và Cloud (`@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-search`); hỗ trợ nhiều tab, tìm kiếm, cỡ chữ và thanh phím di động |
| `client.ts` | REST và WebSocket client gọi `/api/terminal/session` lấy token ngắn hạn rồi kết nối `/v1/terminal/sessions` và `WS /v1/terminal/sessions/{id}/ws` |
| `use-terminal-bridge.ts` | Hook đăng ký SSE `/api/terminal/bridge` để nhận và thực thi lệnh tương tác trình duyệt (`open`, `studio`, `run`, `notify`, `clipboard`, `window`, `settings`, `app`) |
| `workspace-sync.ts` | Re-export và helper pull/push dùng chung giữa Go Workspace API và `osFs` |
| `workspace-sync-types.ts` | Các kiểu `WorkspaceFileState`, `SyncStatusSnapshot`, `WorkspaceConflict`, `ProjectPathMapping` |
| `workspace-sync-conflicts.ts` | Quy tắc loại trừ thư mục/tệp nhạy cảm, ánh xạ đường dẫn WebOS ↔ Linux, băm SHA-256 và `decideSyncAction` |
| `workspace-sync-manager.ts` | `WorkspaceSyncManager` điều phối đồng bộ hai chiều theo dự án (polling `1.5 s`, giãn dần tới `60 s` khi mất kết nối, debounce push, chống vòng lặp, `mkdir`/`rename`/`delete`) |
| `use-workspace-sync.ts` | Hook React gắn `WorkspaceSyncManager` với dự án đang mở trong App Studio |
| `types.ts` | Các kiểu dùng chung cho ứng dụng CLI (`TermLine`, `AppCommand`, `CliRequest`) |
| `use-cli.ts` | Adapter giữ tương thích với `TerminalApplication` (Autolang/QuickJS) qua `startTerminalApp` |
| `examples.ts` | Mẫu ứng dụng Autolang/QuickJS CLI và `buildTerminalAutolangApp` (dùng bởi `/api/autolang/compile-all`) |
| `local-shell.test.ts`, `terminal.test.ts` | Kiểm thử Local Terminal và tương thích `TerminalApplication` |

## Cách hoạt động

- **Chế độ cục bộ (mặc định):** chạy trực tiếp trên trình duyệt, thao tác thẳng trên `osFs` và hỗ trợ nhóm lệnh `atl` (`build`, `check`, `bundle`, `deploy`, `publish`, `list`, `run`, `version`).
- Lệnh `atl publish [appId|path] [--dry-run]` đọc tệp dự án từ `~/Apps/<appId>`, gửi tới `POST /api/apps/publish` để kiểm tra tĩnh, biên dịch, chạy thử giao diện, chạy các kịch bản trong `manifest.tests`, đóng gói sạch và lưu phiên bản bất biến lên App Store (dùng `--dry-run` để kiểm duyệt mà chưa ghi bản phát hành).
- **Chế độ Cloud:** dùng lệnh `terminal --cloud` (hoặc `cloud`, hay mở tác vụ AGY từ App Studio) để chuyển sang xterm.js; xem trạng thái bằng `terminal --status` hoặc quay về bằng nút **Về Local**.
- Trong Local Terminal: nối lệnh bằng `&&` hoặc `;`; dấu nháy giữ nguyên ký tự đặc biệt; `|`, `||`, `&` bị từ chối trước khi chạy; `*` và `?` ngoài nháy được thay bằng tên khớp ở `ls`, `cat`, `wc`, `rm`, `cp`, `mv`, `grep` (chỉ phần tên cuối); `rm -r` từ chối khi mẫu bao trùm toàn bộ `~`; `cp`/`mv` nhận nhiều nguồn khi đích là thư mục và không ghi đè tệp có sẵn; `atl list` nêu lý do với manifest hỏng.
- Trong đồng bộ workspace: tệp không đọc được bị bỏ qua, thư mục không liệt kê được sẽ dừng lượt đồng bộ (cả hai không bao giờ coi là đã xóa); tệp trên máy được kiểm lại ngay trước khi ghi đè hoặc xóa.
- Lệnh đóng app từ Cloud Terminal không đóng ngay cửa sổ còn thay đổi chưa lưu: WebOS mở hộp xác nhận và trả lỗi cho lệnh.

## Hợp đồng và giới hạn

- Terminal và đồng bộ workspace dùng cookie Supabase cùng origin để lấy token; client không gửi ID hay vai trò người dùng.
- Cloud Terminal dùng chủ sở hữu xác định trong `src/lib/terminal-owner.ts` và token từ phiên Supabase; kết nối lại sẽ kiểm tra phiên cũ trên server.
- Khi `scan` trả `ephemeral=true`, Studio đẩy lại tệp văn bản bị thiếu trên server; cần xóa từ Studio nếu muốn xóa vĩnh viễn. Không dựa vào đồng bộ này để sao lưu tệp nhị phân hay cấu hình đăng nhập AGY.

## Cấu hình

Đặt các biến môi trường sau trên Next.js server (không truyền xuống container người dùng):

- `TERMINAL_SERVICE_URL`: địa chỉ Go Terminal Service (mặc định `http://localhost:8788`).
- `TERMINAL_AUTH_SECRET`: khóa ký HMAC-SHA256 dùng chung với Go Terminal Service để cấp token ngắn hạn (`5` phút).

## Kiểm thử

- `src/apps/native/terminal/local-shell.test.ts`
- `src/apps/native/terminal/terminal.test.ts`
