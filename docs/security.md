# `docs/security.md` — mô hình bảo mật và giới hạn

Nguyên tắc cô lập, phân quyền và các giới hạn an toàn hiện hành cho ứng dụng sandbox, hệ thống tệp, giao diện và máy chủ.

## Nguyên tắc tin cậy

- **Manifest là nguồn tin cậy duy nhất**: mã nguồn ứng dụng, UI schema và nội dung toast đều là dữ liệu không tin cậy.
- **Ứng dụng native** là mã nguồn tin cậy của shell, bỏ qua Worker/sandbox nhưng dùng chung khung cửa sổ, cài đặt và cây tệp `~/`.
- **Nhãn toast do OS gắn**: `[Hệ thống]` hoặc `[Nguồn: <Tên App> • Wasm]`; chuỗi từ ứng dụng được làm sạch để không giả mạo nhãn.

## Cô lập runtime (Sandbox)

- Mỗi instance ứng dụng sandbox chạy trong một **Web Worker riêng**.
- **Autolang**: chỉ gọi được các hàm khai báo trong module SDK tại `src/runtime/worker/engine/autolang/`. Các thư viện chuẩn có I/O như `std/file`, `std/http` bị tắt; `loadBuiltInLibraries()` không được gọi.
- **QuickJS**: chạy trong `QuickJSRuntime` riêng với giới hạn bộ nhớ, stack và interrupt deadline mỗi lần chạy. App có lớp `Application` giữ một context suốt phiên; script thường nhận context mới cho từng sự kiện. Global chỉ gồm `os_*`/`ui_*`/alias Compose, `os`, `ui`, `console` và JS thuần — không có `fetch`, DOM, `localStorage`, `std` hay `process`. Hàm `require` chỉ nạp tệp `.js` trong gói app.
- **Watchdog**: đặt ở **main thread**. Vòng lặp vô hạn trong WASM chặn worker nên chỉ main thread mới terminate được. Bước compile tách riêng khỏi bước run để áp dụng giới hạn thời gian đúng chỗ.

## Quyền và hệ thống tệp

- `os.fs` chặn `../`, ký tự không hợp lệ, đường dẫn quá dài/quá sâu và kiểm tra permission theo từng path (`src/runtime/worker/host/PathSandbox.ts`).
- `os.db` lưu bộ sưu tập JSON riêng trong AppData với giới hạn trong `src/runtime/api/os-api.ts`: tối đa `2000` bản ghi/bộ sưu tập (`MAX_DB_RECORDS`), `32 KB`/bản ghi (`MAX_DB_VALUE_BYTES`) và `8 KB`/bộ lọc (`MAX_DB_FILTER_BYTES`).
- `os.ui.toast` yêu cầu quyền `notifications`.
- `os.app.open` chỉ mở ứng dụng khác kèm tệp nằm trong `~/`.
- Gói dự án App Studio (`*.webos-project.json`) giới hạn tệp `2 MB` và kiểm tra mọi đường dẫn nằm trong `~/`.
- **Chuyển hướng & SSRF phía Go**: `OsHttp` dùng `server/internal/httpguard/` (chỉ `GET`/`HEAD`, `http`/`https`, kiểm tra IP sau phân giải DNS, chặn loopback/private/link-local/metadata, tắt redirect mặc định).

## Giới hạn giao diện và dữ liệu

- Shell kiểm tra mọi UI schema trước khi render (`src/runtime/contracts/ui.ts`):

| Giới hạn | Hằng số | Giá trị |
| --- | --- | --- |
| Dung lượng JSON schema | `UI_MAX_JSON_BYTES` | `512 KB` |
| Số lượng node tối đa | `UI_MAX_NODES` | `1200` |
| Độ sâu lồng nhau tối đa | `UI_MAX_DEPTH` | `28` |

- Lỗi schema, runtime và exception đều ghi vào nhật ký cục bộ (`src/lib/system-log.ts`), tối đa `7 ngày` hoặc `5 MB`, không gửi ra ngoài và không lưu nội dung người dùng tự viết.
- **Nhận diện AI và quyền riêng tư**: `OsAi` cần quyền `ai` (`permissions.ai: true` hoặc `"ai"` ở lịch). Nội dung riêng tư chỉ gửi tới cổng tin cậy (`main` hoặc cổng có `_PRIVATE=true`); các cổng không đánh dấu riêng tư chỉ nhận yêu cầu có quyền `ai.public`.

## Giới hạn kiến trúc hiện tại

- Chưa có TypeScript engine trong runtime sandbox; `typescript` chỉ là `devDependency`, không import vào runtime.
- Chưa có trình quản lý phụ thuộc (package manager) cho ứng dụng sandbox.
- Cloud Terminal ở chế độ `local-process` dùng chung quyền của user `webos` và chỉ mở cho tài khoản chủ hệ thống; chỉ chạy lệnh và dự án tin cậy. Chi tiết tại [terminal.md](terminal.md).
- Không ghi khóa, mật khẩu, token hoặc UUID người dùng vào mã nguồn, tài liệu hay biến `NEXT_PUBLIC_`.
