# `public/apps/` — gói công cụ mẫu

> Các app `calculator`, `markdown-preview`, `focus-clock` đã chuyển thành **project template trong App Studio** (`src/apps/native/studio/templates.ts`) và được seed sẵn vào `~/Apps`; chúng không còn thư mục trong `public/apps/`. `note` ở đây chỉ là bản fallback khi shell chưa seed template. App Studio có nút **Tài liệu** để đọc hướng dẫn Autolang đầy đủ.

Mỗi app là một thư mục, đúng bằng thứ một gói Store sẽ chứa:

```
apps/<id>/
  manifest.json   # engine ("autolang" | "quickjs"), quyền, giới hạn, kích thước cửa sổ, supportsMobile
  main.atl        # toàn bộ source Autolang, một file
  main.js         # hoặc toàn bộ source JavaScript cho engine QuickJS
```

App chỉ hiển thị/mở được trên điện thoại khi manifest khai báo `"supportsMobile": true`; thiếu trường hoặc `false` sẽ bị ẩn khỏi Launcher/App Store và bị chặn khi mở.

## App 1 — `note` (Module A + C, bản dự phòng)

- Quyền: `ui`, `notifications`, `fs: { read, write, paths: ["note.txt"] }`.
- Luồng: `OsFs.open("note.txt", "rw")` → đọc buffer → hiển thị `TextArea`. Mở, đọc hoặc ghi lỗi đều được bắt bằng `try/catch`: app báo "Lỗi lưu tệp", giữ bản nháp trong `OsState` và không ghi đè tệp chưa đọc được.
- Gõ: `onChange` → `OsState.set` + `OsFs.write` (chỉ RAM) + `OsWindow.setDirty(true)`, stat "Buffer" chuyển `Chưa flush` / `Tone.WARN`.
- "Lưu ngay": `OsFs.flush` → ghi OPFS + `OsWindow.setDirty(false)` → stat "Đã flush" + thông báo `Os.notify`.
- "Xem env ảo": `OsEnv.profile()` → ghi log; chứng minh tool không thấy thiết bị thật.
- Tự flush: 2 s idle, 2 MB buffer, hoặc khi đóng cửa sổ (`host.shutdown()` → `flushAll()` + `drain()`).

## App 2 — `mock-api-tester` (Module B)

- Quyền net: `allowedOrigins: ["https://api.demo.local","https://weather.mock.local"]`.
- `OsNet.fetch('{"method":"GET","url":"…"}')` trả JSON response từ fixture provider (không egress).
- Thử nhanh: `…/v1/users/42`, `…/v1/users`, `https://weather.mock.local/v1/current`; URL ngoài danh sách → `403 origin_not_allowed`; route lạ → `404 route_not_found`.
- Xóa `src/runtime/worker/host/providers/mock/` và trả provider thật trong `providers/index.ts` là app này chạy với API thật mà **không sửa một dòng .atl** (khi provider chuyển sang async, xem README của providers).

## App 3 — `quickjs-lab` (QuickJS WASM)

- Manifest: `engine: "quickjs"`, `entry: "main.js"`, quyền `ui`, `notifications`, `fs`, `net` (cùng fixture provider).
- Chạy trên `QuickJSEngineAdapter` (context bền vững cho `Application`, giữ state qua `os.state.get/set`).
- API chuẩn cho QuickJS: đối tượng `os.*` (`os.state`, `os.fs`, `os.net`, `os.notify`, `os.data`, `os.env`, `os.app`, `os.window`, `os.dialog`, ...), `console` nối vào log của app và widget callback trực tiếp (`onClick`, `onChange`, `onSelect`). Không có DOM, `fetch` thật, `localStorage`, `std`, `require`, `process`.
- Thử: `+1`, `Ghi tệp` → tạo `quickjs-demo.txt` trong `~/`, `GET /status` → fixture 200 từ `api.demo.local`.

## App 4 — `journal` (Nhật ký hằng ngày)

- Quyền: `ui`, `notifications`, `cloud: { read: true, write: true }`, `ai: true`; không dùng `fs`, không mở `net`.
- Cấu trúc: `shared/models.atl`, `lib/clock.atl` (giờ máy chủ từ `clock.txt`), `lib/store.atl` (lưu `OsCloud` + bản nháp cục bộ `OsData` + kiểm tra xung đột `revision` + dựng lại `index.json`), `lib/review.atl` (`OsAi.askJsonAsync` tối đa 1 lần mỗi lượt bấm, chuẩn hóa trường thiếu và điểm 0..9 bước 0.5), `lib/views.atl` (**Hôm nay**, **Lịch**, **Tiến bộ**, **Cài đặt**), `main.atl`.
- Khóa bài theo ngày (chỉ sửa được hôm nay theo giờ máy chủ, chuyển ngày hai chiều không trộn bài cũ sang ngày mới), giữ độ lệch giờ gần nhất khi mất kết nối, xử lý xung đột phiên bản cả ngày hiện tại lẫn bản nháp ngày cũ mà không ghi đè cưỡng bức, và gọi đám mây lẫn AI ở nền (`*Async` + `onAsyncResult`), có gói `journal.webos-project.json`.
- Bài học tuần: lịch `weeklyLesson` soạn bài từ nguồn thật, `weeklyRemind` nhắc cuối tuần; tuần không viết ghi là Bỏ lỡ, không làm bù.
- Đặt câu (`lib/learning*.atl`): mỗi lỗi trong nhận xét có mã `skill`; app dựng hồ sơ điểm yếu ở `learning/state.json` và mỗi ngày cho viết 3 câu, chấm bằng một lượt AI riêng tư.
- Bật `keepAlive`: app giữ nguyên chương trình giữa các sự kiện và gọi thẳng callback.

## App 5 — `assistant` (Trợ lý đặt lịch)

- Quyền: `ui`, `notifications`, `cloud: { read: true, write: true }`, `ai: true`; không mở `net`.
- Luồng: người dùng gõ yêu cầu → `OsAi.askJsonAsync` trả về **một** đề xuất → app kiểm tra lại từng trường rồi điền vào form → người dùng sửa và bấm **Đồng ý** thì lịch mới được tạo. Nút **Tự đặt lịch** mở cùng form đó, không cần AI.
- AI chỉ chọn trong hai loại việc có sẵn, không viết code chạy trên máy chủ: `schedule/assistantRemind.atl` (gửi thông báo nhắc, tối đa 20 lịch) và `schedule/assistantTopic.atl` (nhờ AI tìm chủ đề, lưu `topics/<ngày>/<taskName>.json` rồi báo, tối đa 3 lịch).
- Câu lệnh hệ thống nằm ở `proposalSystemPrompt` trong `lib/ai.atl`; đổi quy tắc ở đây thì sửa cả `validateJob` trong `shared/models.atl` và `src/apps/assistant-app.test.ts`.
- `taskName` được chốt lúc mở form và giữ nguyên khi thử lại, nên bấm lại sau lỗi mạng không tạo lịch trùng. Danh sách lịch luôn đọc từ máy chủ.
- Tab **Hôm nay** (mặc định): danh sách việc ở `habits/plan.json`, mỗi lần tick là một tệp `habits/ticks/<YYYY-MM>/<DD>-<mã việc>.txt` nên hai máy không ghi đè nhau. Ngày lấy theo giờ máy chủ, chỉ tick được hôm nay; ngày đến lịch mà không có tệp tick thì tự tính là bỏ lỡ. `schedule/habitRemind.atl` chỉ đọc dữ liệu và báo buổi tối nếu còn việc chưa tick.
- Chỉ mã lỗi `FILE_NOT_FOUND` mới coi là chưa có danh sách; lỗi khác thì không ghi, để không mất dữ liệu.
- Ba schedule phải được triển khai từ App Studio một lần; loại `topic` và nút **Đề xuất lịch** cần máy chủ có `AI_API_KEY`.

## Viết app mới — checklist

1. `manifest.json`: `id` slug, `engine` (`"autolang"` hoặc `"quickjs"`), `entry` (`main.atl` / `main.js`), `supportsMobile` (đặt `true` nếu giao diện dùng được trên điện thoại), `limits` (RAM 16–32 MB, opcode 2 M, timeout 3000–4000 ms là mặc định hợp lý), `ui` (width/height/minWidth/minHeight), chỉ khai báo quyền thật sự dùng.
2. Source Autolang (`.atl`): xem đặc tả đầy đủ tại [`AUTOLANG_AGENT_GUIDE.md`](../../AUTOLANG_AGENT_GUIDE.md). Chỉ dùng dịch vụ tĩnh `Os*`, các Enum chuẩn (`Tone`, `ButtonTone`, `SplitDirection`, `TreeNodeKind`, `ImageFit`, `FilePickerMode`), kiểu `Bool` và callback trực tiếp trên widget (`onClick`, `onChange`, `onSelect`, `onClose`). Các hàm phẳng cũ (`os_*`, `ui_*`, `Clicked`, `Changed`) đã bị xóa khỏi Autolang.
3. Source QuickJS (`.js`): dùng đối tượng `os.*`, `class ... extends Application` và widget callback trực tiếp. Không có DOM, `fetch` thật, `localStorage`, `std/file`, `std/http`.
4. Với ứng dụng có bản nháp chưa lưu, gọi `OsWindow.setDirty(true)` (QuickJS: `os.window.setDirty(true)`) khi thay đổi và đặt lại `false` sau khi lưu để shell cảnh báo trước khi đóng hoặc tự tải lại.
5. Thêm descriptor vào `src/apps/registry.ts` (kèm `engine` cho app sandbox) hoặc tạo dự án trong App Studio để tự động lưu vào `~/Apps`.

## Bộ UI — Compose-style (`Row`, `TextArea`, …)

App không viết JSON tay. Surface chính dùng tên viết hoa giống Compose, hiện thực bằng TypeScript trong `src/runtime/api/ui-api.ts` rồi bind thành native của Autolang. Tên `ui_*` cũ vẫn được giữ làm alias tương thích:

```autolang
val body = [
    Title("Note"),
    Muted("RAM buffer → OPFS"),
    TextArea(id = "editor", label = "Nội dung", value = text, rows = 10, placeholder = "Viết gì đó..."),
    Row([
        Button(id = "save", label = "Lưu ngay", modifier = Modifier(fill = 1)),
        Button(id = "env", label = "Xem env ảo", tone = "ghost", modifier = Modifier(fill = 1))
    ]),
    Stat(label = "Buffer", value = status, hint = "auto sau 2s", tone = "warn")
]
Render(body)
```

Sự kiện đọc gọn bằng helper thay vì tự so `event_type`/`event_node`:

```autolang
if (Clicked("save")) {
    os_notify("Đã lưu", "info")
}

if (Changed("editor")) {
    text = os_ui_event_value()
}
```

| Nhóm | Compose-style | Alias cũ |
| --- | --- | --- |
| Chữ | `Title`, `Heading`, `Text`, `Muted` | `ui_title`, `ui_heading`, `ui_text`, `ui_muted` |
| Bố cục | `Row(children,gap?)`, `Column(children,gap?)`, `RowGap`, `ColumnGap`, `Card`, `CardSub`, `Panel`, `Divider` | `ui_row`, `ui_col`, `ui_row_gap`, `ui_col_gap`, `ui_card`, `ui_card_sub`, `ui_panel`, `ui_divider` |
| Điều khiển | `Button(id,label,tone?)`, `Input(id,label,value,placeholder?)`, `TextArea(id,label,value,rows?,placeholder?)`, `Select(id,label,value,options)`, `Checkbox(id,label,checked01)` | `ui_*` tương ứng |
| Dữ liệu | `Badge`, `Stat`, `Alert`, `Code`, `Items`, `Progress`, `ProgressPercent`, `Table`, `Cells` | `ui_*` tương ứng |
| Tab / trang | `Tab`, `Tabs(id,tabs,active,content)`, `Page(children)`, `Render(children)` | `ui_tab`, `ui_tabs`, `ui_page`, `ui_render` |
| Sự kiện | `Clicked(id)`, `Changed(id)` — trả `Boolean`, dùng trực tiếp trong `if` | `ui_clicked`, `ui_changed` |
| Layout | `Modifier(padding?, fill?, width?, rounded?, align?)` | `ui_modifier` |
| Serialize | — | `ui_strings`, `ui_children`, `ui_flag`, `ui_quote` |

### `Modifier` — layout kiểu Compose

Mọi builder đều nhận tham số cuối `modifier`, mặc định `""` (không đổi gì). Modifier áp lên **chính node được gắn**, không lan xuống con:

```autolang
Button(
    id = "save",
    label = "Lưu ngay",
    modifier = Modifier(fill = 1, rounded = 999)
)

Row([
    Text("Cột trái", Modifier(fill = 2)),
    Text("Cột phải", Modifier(fill = 1, width = 120))
], gap = 12, modifier = Modifier(padding = 16))
```

| Tham số | Kiểu | Ý nghĩa |
| --- | --- | --- |
| `padding` | `Int` 0–64 | đệm bên trong, px |
| `fill` | `Int` 0–4 | trọng số chia chỗ trống trong `Row`/`Column`; 0 = giữ kích thước tự nhiên |
| `width` | `Int` 0–2000 | rộng cố định, px |
| `rounded` | `Int` 0–999 | bo góc, px; `999` = viên thuốc |
| `align` | `String` | `"start"`, `"center"`, `"end"`, `"stretch"` — canh theo trục phụ của cha |

Ghi chú:

- `Modifier()` rỗng là no-op: builder không thêm field nào vào JSON, nên không tốn gì.
- Mọi giá trị được kẹp vào khoảng hợp lệ ngay trong TS, nên app không thể tạo layout vô lý.
- Chuỗi truyền vào `modifier` được parse rồi chỉ giữ các khoá trong whitelist; không thể chèn field khác vào node.
- Chưa có: `weight` trên từng con của `Row` (dùng `fill`), `offset`, `background`, `border`.

Ghi chú:

- `Row([...])` mặc định `gap = 8`; `Column([...])` mặc định `gap = 10`. Có thể ghi `Row([...], gap = 4)`.
- `Page(children)` bọc `{ "root": { "type": "column", ... } }`; `Render(children)` gộp luôn bước `os_ui_render(Page(...))`.
- Autolang hỗ trợ **named arguments**: `Button(id = "save", label = "Lưu ngay")`. Dùng khi hàm có nhiều tham số để khỏi nhớ thứ tự; positional vẫn hợp lệ.
- Con của `Row`/`Column`/`Card`/`Page` là `String[]`; bảng dùng `Cells([...])` cho từng hàng.
- Tone: `"info"`, `"warn"`, `"error"`; nút: `"primary"` (mặc định) hoặc `"ghost"`.
- `Checkbox` nhận `1`/`0`; sự kiện trả `"1"`/`"0"`.
- Tab gửi `click` với `nodeId` = id của tab được chọn; app tự đổi `active` và render lại.
- Mọi chuỗi được JSON-escape ngay trong TypeScript, nên nháy, backslash, xuống dòng đều an toàn.
- Mỗi tên Compose-style là alias của cùng một handler TS với `ui_*`, nên hai surface không bao giờ lệch nhau.

### Kiến trúc: JS core + Autolang bindings

| File | Vai trò |
| --- | --- |
| `src/runtime/api/os-api.ts` | API năng lực `createOsApi(host)` + bảng bind `os_*` |
| `src/runtime/api/ui-api.ts` | `uiApi` (builder thuần TS) + bảng bind `ui_*` |
| `src/runtime/api/native-spec.ts` | Kiểu spec, sinh khai báo `@native`, bind method |
| `src/runtime/api/os-sdk.ts` | `createOsSdkMethods(host)`: gộp mọi binding cho engine |
| `src/runtime/worker/engine/autolang/sdk/`, `framework/` | Mỗi module Autolang một tệp: khai báo, binding và mô tả |

Lớp Autolang chỉ bọc các hàm `@native`; logic nằm trong TypeScript. Cách thêm module: `src/runtime/worker/engine/autolang/README.md`, mục "Mở rộng SDK".

- Thêm một helper UI = thêm builder trong `ui-api.ts` và khai báo trong module `framework/ui/` tương ứng.
- Thêm một năng lực = thêm một module trong `autolang/sdk/`; `WorkerHostAPI` chịu trách nhiệm kiểm quyền, giới hạn và hàng rào path. Các method shell mới (`ui.toast`, `app.open`, `auth`) là tùy chọn trên `HostAPI` để tương thích ngược với host cũ, còn worker luôn triển khai chúng.

## Bẫy chuỗi khi tự viết JSON

Nếu vẫn muốn ghép JSON thủ công: trong Autolang 0.0.31, `$`/`${}` trong `"""…"""` **không** được nội suy khi ký tự trước là `"`. Tức là `"value":"${x}"` in ra literal. Dùng placeholder:

```autolang
val tpl = """{"value":"__TEXT__"}"""
os_ui_render(tpl.replace("__TEXT__", os_json_escape(text)))
```

Bộ builder (`Row`, `TextArea`, …) đã xử lý việc này, nên app mới không cần placeholder.

## API của SDK (tóm tắt)

| Nhóm | Hàm |
| --- | --- |
| UI | `os_ui_render`, `os_ui_has_event`, `os_ui_event_type`, `os_ui_event_node`, `os_ui_event_value`, `os_ui_toast` + toàn bộ builder Compose-style (và alias `ui_*`) ở trên |
| Thông báo / log | `os_notify(message, "info"\|"warn"\|"error")`, `os_log` |
| State | `os_state_get`, `os_state_set` |
| FS | `os_fs_open`, `os_fs_read`, `os_fs_write`, `os_fs_flush`, `os_fs_close`, `os_fs_exists`, `os_fs_list`, `os_fs_remove`, `os_fs_read_text`, `os_fs_write_text`, `os_fs_mkdir`, `os_fs_stat` |
| Net / Env | `os_net_fetch(requestJson)`, `os_env_profile()` |
| App / Auth | `os_app_launch_file`, `os_app_open(appId, filePath?)`, `os_auth_user_id()`, `os_auth_can(key)` |
| DB | `os_db_put`, `os_db_get`, `os_db_remove`, `os_db_list`, `os_db_count`, `os_db_clear` — bộ sưu tập JSON riêng trong AppData (`db/<collection>.json`), tối đa 32 KB/bản ghi, 2000 bản ghi, lọc dot-path |
| Lịch / thời gian | `os_schedule_set`, `os_schedule_cancel`, `os_time_now_str`, `os_time_add_minutes`, `os_time_diff_minutes`, `os_time_is_valid` |
| JSON | `os_json_escape` |

Các app native (Files, Editor, Terminal) dùng chung cây thư mục `~/` với `os_fs_*`; sandbox VFS giới hạn trong `storage/<user>/home` và ánh xạ vào cùng cây đó.

Node UI hỗ trợ: `text`, `button`, `input`, `textarea`, `select`, `checkbox`, `row`, `column`, `card`, `tabs`, `table`, `stat`, `badge`, `alert`, `progress`, `divider`, `list`, `tree`, `filepicker`, `codeEditor`, `markdown`, `toolbar`, `statusbar`, `split`, `webview`, `contextMenu`, `modal`, `grid`, `scroll`, `collapsible` (chi tiết ở `src/runtime/contracts/ui.ts`). Node `filepicker` duyệt `osFs` trong `~/` (chế độ `file` hoặc `dir`), trả `change` với đường dẫn tương đối so với `~`; tên Compose-style là `FilePicker`, bản cũ là `ui_file_picker` / `os_file_picker`.

### App Studio

- App Studio là trung tâm dự án: tạo app từ template, chạy thử, xuất/nhập gói, và mở **Tài liệu Autolang** (nút trên thanh công cụ hoặc lệnh trong Ctrl+Shift+P). Tài liệu bao gồm manifest/`supportsMobile`, `@import`, vòng đời `Application`, Compose UI, API `os.*`, lịch hẹn, chia sẻ `/share/<id>` và giới hạn C5.
- App tạo trong Studio nằm ở `~/Apps/<id>`; các template mặc định (`note`, `notepad-pro`, `calculator`, `markdown-preview`, `focus-clock`) được seed sẵn nhưng vẫn gỡ được trong App Store.
- Xuất/nhập dự án dùng một tệp JSON `*.webos-project.json` (không cần thư viện zip): `{ format: "webos-project", formatVersion: 1, exportedAt, manifest, files }`. `manifest.json` được dành riêng cho cấu hình; đường dẫn tệp là POSIX tương đối, từ chối `..`, đường dẫn tuyệt đối, dấu `\`, tệp entry thiếu hoặc engine `native`; tối đa 64 tệp, 2 MB/tệp, 8 MB tổng.
- App Studio chỉ mở/lưu/định dạng tệp tối đa 2 MB (báo lỗi tiếng Việt trước khi đọc/ghi) và kiểm tra mọi đường dẫn thao tác nằm trong `~/`.
- Giới hạn C5: chưa có TypeScript engine / trình quản lý phụ thuộc trong App Studio. Gói chỉ chạy engine `autolang`/`quickjs` có sẵn; `typescript` vẫn là devDependency, không được import vào runtime bundle.
