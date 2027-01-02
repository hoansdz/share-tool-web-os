# `public/apps/` — gói công cụ mẫu

Chứa các gói ứng dụng sandbox mẫu có thể tải qua HTTP. Các app mẫu khác (`calculator`, `markdown-preview`, `focus-clock`, ...) nằm trong danh sách project template của App Studio (`src/apps/native/studio/templates.ts`); `note` ở đây là bản dự phòng khi shell chưa seed template.

```text
public/apps/<id>/
  manifest.json   # engine ("autolang" | "quickjs"), quyền, supportsMobile (chỉ ghi trường khác mặc định)
  main.atl        # mã nguồn Autolang
  main.js         # hoặc mã nguồn JavaScript cho engine QuickJS
```

App chỉ hiển thị và mở được trên điện thoại khi manifest khai báo `"supportsMobile": true`; thiếu trường hoặc `false` sẽ bị ẩn khỏi Launcher/App Store và bị chặn khi mở.

## Nội dung

### `note` (bản dự phòng)

- Quyền: `ui`, `notifications`, `fs: { read, write, paths: ["note.txt"] }`.
- Luồng: `OsFs.open("note.txt", "rw")` → đọc buffer → hiển thị `TextArea`. Mở, đọc hoặc ghi lỗi đều được bắt bằng `try/catch`: app báo "Lỗi lưu tệp", giữ bản nháp trong `OsState` và không ghi đè tệp chưa đọc được.
- Gõ: `onChange` → `OsState.set` + `OsFs.write` (chỉ RAM) + `OsWindow.setDirty(true)`, stat "Buffer" chuyển `Chưa flush` / `Tone.WARN`.
- **Lưu ngay**: `OsFs.flush` → ghi OPFS + `OsWindow.setDirty(false)` → stat "Đã flush" + thông báo `Os.notify`.
- **Xem env ảo**: `OsEnv.profile()` → ghi log; chứng minh tool không thấy thiết bị thật.
- Tự flush: `2 s` idle, `2 MB` buffer, hoặc khi đóng cửa sổ (`host.shutdown()` → `flushAll()` + `drain()`).

### `mock-api-tester`

- Quyền net: `allowedOrigins: ["https://api.demo.local", "https://weather.mock.local"]`.
- `OsNet.fetch('{"method":"GET","url":"…"}')` trả JSON response từ fixture provider (không egress).
- Các route thử: `…/v1/users/42`, `…/v1/users`, `https://weather.mock.local/v1/current`; URL ngoài danh sách → `403 origin_not_allowed`; route lạ → `404 route_not_found`.
- Xóa `src/runtime/worker/host/providers/mock/` và trả provider thật trong `providers/index.ts` là app chạy với API thật mà không sửa `.atl` (khi provider chuyển sang async, xem [providers/README.md](../../src/runtime/worker/host/providers/README.md)).

### `quickjs-lab` (QuickJS WASM)

- Manifest: `engine: "quickjs"`, `entry: "main.js"`, quyền `ui`, `notifications`, `fs`, `net` (cùng fixture provider).
- Chạy trên `QuickJSEngineAdapter` (context bền vững cho `Application`, giữ state qua `os.state.get/set`).
- API chuẩn cho QuickJS: đối tượng `os.*` (`os.state`, `os.fs`, `os.net`, `os.notify`, `os.data`, `os.env`, `os.app`, `os.window`, `os.dialog`, ...), `console` nối vào log của app và widget callback trực tiếp (`onClick`, `onChange`, `onSelect`). Không có DOM, `fetch` thật, `localStorage`, `std`, `require`, `process`.
- Thao tác thử: `+1`, **Ghi tệp** → tạo `quickjs-demo.txt` trong `~/`, `GET /status` → fixture `200` từ `api.demo.local`.

### `journal` (Nhật ký hằng ngày)

- Quyền: `ui`, `notifications`, `cloud: { read: true, write: true }`, `ai: true`; không dùng `fs`, không mở `net`.
- Chi tiết kiến trúc và lưu trữ: [journal/README.md](journal/README.md).

### `assistant` (Trợ lý đặt lịch)

- Quyền: `ui`, `notifications`, `cloud: { read: true, write: true }`, `ai: true`; không mở `net`.
- Thẻ **Cách viết mới**: viết lại câu của chính người dùng theo 12 mảng (cấu trúc, thì, giới từ, từ thay thế, từ nối...), nhắc 3 mẫu khi viết bài sau.
- Chi tiết kiến trúc và liên kết Nhật ký: [assistant/README.md](assistant/README.md).

### `uptime-monitor` (Giám sát Uptime)

- Chi tiết kiến trúc và chính sách lưu trữ: [uptime-monitor/README.md](uptime-monitor/README.md).

### `save-game` (Lưu game)

- Mẫu cho link API của lịch: game offline lưu và tải dữ liệu chơi theo mã khôi phục.
- Quyền: `notifications`, `cloud: { read: true, write: true }`.
- Cách gọi từ game và các giới hạn: [save-game/README.md](save-game/README.md).

### `data-explorer`

- Engine QuickJS; minh họa `LazyList`, `LazyTable`, `Grid`, `Collapsible` và `ContextMenu`.
- Quyền: `ui`, `notifications`, `fs` trong `Documents/**`.

## Cách hoạt động

### Quy trình tạo app mới

1. `manifest.json`: `id` slug, `engine` (`"autolang"` hoặc `"quickjs"`), `entry` (`main.atl` / `main.js`), `supportsMobile` (đặt `true` nếu giao diện dùng được trên điện thoại), chỉ khai báo quyền thật sự dùng. Bỏ `ui`, `modules` và thêm `limits`, `multiInstance`, `keepAlive`, `autoStart` chỉ khi app cần khác mặc định.
2. Source Autolang (`.atl`): xem đặc tả đầy đủ tại `AUTOLANG_AGENT_GUIDE.md`. Chỉ dùng dịch vụ tĩnh `Os*`, các Enum chuẩn (`Tone`, `ButtonTone`, `SplitDirection`, `TreeNodeKind`, `ImageFit`, `FilePickerMode`), kiểu `Bool` và callback trực tiếp trên widget (`onClick`, `onChange`, `onSelect`, `onClose`). Các hàm phẳng cũ (`os_*`, `ui_*`, `Clicked`, `Changed`) đã bị xóa khỏi Autolang.
3. Source QuickJS (`.js`): dùng đối tượng `os.*`, `class ... extends Application` và widget callback trực tiếp. Không có DOM, `fetch` thật, `localStorage`, `std/file`, `std/http`.
4. Với ứng dụng có bản nháp chưa lưu, gọi `OsWindow.setDirty(true)` (QuickJS: `os.window.setDirty(true)`) khi thay đổi và đặt lại `false` sau khi lưu để shell cảnh báo trước khi đóng hoặc tự tải lại.
5. Tạo dự án trong App Studio để tự động lưu vào `~/Apps/<id>`. Các gói public đặt trong `public/apps/<id>/` được shell phát hiện tự động qua `/api/apps/public-ids`.

### Kiến trúc UI và SDK

| Tệp / Thư mục | Vai trò |
| --- | --- |
| `src/runtime/api/os-api.ts` | API năng lực `createOsApi(host)` + bảng bind `os_*` |
| `src/runtime/api/ui-api.ts` | `uiApi` (builder thuần TS) + bảng bind `ui_*` |
| `src/runtime/api/native-spec.ts` | Kiểu spec, sinh khai báo `@native`, bind method |
| `src/runtime/api/os-sdk.ts` | `createOsSdkMethods(host)`: gộp mọi binding cho engine |
| `src/runtime/worker/engine/autolang/sdk/`, `framework/` | Mỗi module Autolang một tệp: khai báo, binding và mô tả |

Cách thêm module: xem [src/runtime/worker/engine/autolang/README.md](../../src/runtime/worker/engine/autolang/README.md).

### Bố cục và widget

Tham số của widget, `Modifier(...)`, các Enum và ví dụ nằm ở [AUTOLANG_AGENT_GUIDE.md](../../AUTOLANG_AGENT_GUIDE.md). Mọi chuỗi đưa vào widget được TypeScript escape sang JSON, app không cần tự ghép JSON giao diện.

## Hợp đồng và giới hạn

### App Studio và định dạng gói

- App tạo trong Studio nằm ở `~/Apps/<id>`; các template mặc định (`note`, `notepad-pro`, `calculator`, `markdown-preview`, `focus-clock`) vẫn gỡ được trong App Store.
- Xuất/nhập dự án dùng một tệp JSON `*.webos-project.json`: `{ format: "webos-project", formatVersion: 1, exportedAt, manifest, files }`. `manifest.json` dành riêng cho cấu hình; đường dẫn tệp là POSIX tương đối, từ chối `..`, đường dẫn tuyệt đối, `\`, tệp entry thiếu hoặc engine `native`; tối đa `64` tệp, `2 MB`/tệp, `8 MB` tổng.
- App Studio chỉ mở/lưu/định dạng tệp tối đa `2 MB` và kiểm tra mọi đường dẫn nằm trong `~/`.
- Chưa có TypeScript engine hay trình quản lý phụ thuộc trong App Studio. Gói chỉ chạy engine `autolang`/`quickjs` có sẵn; `typescript` là `devDependency`, không import vào runtime bundle.

### Danh sách node UI hỗ trợ

`text`, `button`, `input`, `textarea`, `select`, `checkbox`, `row`, `column`, `card`, `tabs`, `table`, `stat`, `badge`, `alert`, `progress`, `divider`, `list`, `tree`, `filepicker`, `codeEditor`, `markdown`, `toolbar`, `statusbar`, `split`, `webview`, `contextMenu`, `modal`, `grid`, `scroll`, `collapsible` (chi tiết tại `src/runtime/contracts/ui.ts`). Node `filepicker` duyệt `osFs` trong `~/` (chế độ `file` hoặc `dir`), trả `change` với đường dẫn tương đối so với `~`.

### API năng lực nền tảng

- Autolang gọi dịch vụ tĩnh `Os*`; QuickJS gọi đối tượng `os.*`. Các tên `os_*` và `ui_*` là lớp nối nội bộ trong `src/runtime/api/`, app không gọi trực tiếp.
- Bộ sưu tập JSON của mỗi app nằm trong AppData (`db/<collection>.json`), tối đa `32 KB` mỗi bản ghi và `2000` bản ghi.

Các app native (Files, Editor, Terminal) dùng chung cây thư mục `~/` với `OsFs`; sandbox VFS giới hạn trong `storage/<user>/home` và ánh xạ vào cùng cây đó.
