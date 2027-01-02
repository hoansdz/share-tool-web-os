# WebOS Autolang Agent & MCP Specification Guide

Tài liệu đặc tả ngữ cảnh chuẩn cho AI Agent, Skill hoặc MCP Server khi tạo mới, nâng cấp hoặc kiểm lỗi ứng dụng **Autolang** (`.atl`) chạy trên nền tảng WebOS. Ngôn ngữ và bề mặt SDK trong tài liệu này khớp 1-1 với bộ kiểm thử và trình biên dịch tích hợp (`autolang-compiler` 0.0.41).

---

## 1. Vai trò và Ranh giới Sandbox

- Mọi ứng dụng Autolang thực thi trong **Web Worker riêng** (cô lập tài nguyên qua `limits` trong `manifest.json`).
- **Tuyệt đối không** truy cập DOM, `window`, `document`, `fetch` mạng thật, `localStorage`, `sessionStorage`, `IndexedDB`, hay module `std/file`, `std/http`.
- Mọi thao tác hệ thống đều đi qua các lớp dịch vụ tĩnh `Os*` đã cấp quyền trong `manifest.json`.
- Mỗi lượt chạy hoặc mỗi sự kiện người dùng, trình thực thi dựng lại cây giao diện và trả về qua `Render(...)` hoặc `onBuild(): Widget`; SDK quản lý node bằng **Widget Handle** trên host rồi gửi bản vá giao diện từng phần (`ui.patch`) hoặc schema đầy đủ để React đối chiếu và cập nhật.
- Hỗ trợ thiết bị di động được quyết định bởi `supportsMobile: true | false` trong `manifest.json` (khuyến nghị `true` kèm bố cục co giãn `Modifier(fill = 1)` hoặc `fillMaxWidth = true`).

---

## 2. Cấu trúc dự án & Vòng đời ứng dụng

### 2.1. Tệp cấu hình `manifest.json`

Các trường chính của một ứng dụng Autolang:

```json
{
  "id": "ten-ung-dung",
  "name": "Tên hiển thị",
  "version": "1.0.0",
  "author": { "name": "Studio User" },
  "engine": "autolang",
  "entry": "main.atl",
  "description": "Mô tả ngắn gọn",
  "icon": "notebook",
  "supportsMobile": true,
  "permissions": {
    "ui": true,
    "notifications": true,
    "fs": { "read": true, "write": true, "paths": ["Documents/**"] },
    "net": { "allowedOrigins": [] }
  }
}
```

Valid `icon` values: `notebook`, `plug`, `folder`, `editor`, `terminal`, `store`, `settings`, `monitor`, `calculator`, `timer`. Any other value shows `notebook`.

- Chỉ khai báo trường khác mặc định. Các trường bỏ được:
  - `ui` (kích thước cửa sổ): bỏ hẳn. WebOS mở cửa sổ theo cỡ mặc định và nhớ cỡ người dùng đã kéo trên thiết bị đó.
  - `modules`: bỏ hẳn. Trình biên dịch tìm module từ các lệnh `@import`; quy tắc duy nhất là mã app không import file trong `schedule/`.
  - `limits`: chỉ thêm khi app cần nhiều hơn mặc định (`DEFAULT_LIMITS` trong `src/runtime/contracts/manifest.ts`).
  - `multiInstance: true`: chỉ thêm khi app cần mở nhiều cửa sổ cùng lúc. Mặc định mỗi app một cửa sổ.
  - `keepAlive: true`: tùy chọn, xem mục 2.2.
  - `autoStart: true`: mở app cùng WebOS. Người dùng đổi được trong Cài đặt → Ứng dụng → **Mở cùng WebOS**, và lựa chọn đó được ưu tiên. Tối đa 8 app; app dòng lệnh không tự mở.
  - Manifest cũ còn `ui`, `modules`, `limits` vẫn chạy bình thường.
- Cho phép thêm `"mode": "cli" | "gui" | "hybrid"` và `"terminal": { "commands": ["ten-lenh"] }` cho ứng dụng dòng lệnh hoặc ứng dụng lai.
- Có thể khai báo `"fileAssociations": [{ "extensions": ["txt", "md"], "label": "Mở bằng...", "role": "editor" }]` (yêu cầu `permissions.fs.read: true`).
- Có thể khai báo `"tests": ["tests/smoke.json"]` (tối đa 16 đường dẫn `.json` tương đối, không chứa `..`, không bắt đầu/kết thúc bằng `/`). Mỗi tệp kiểm thử có dạng `{ "name"?: "...", "launchPath"?: "...", "seedFiles"?: { ... }, "steps": [...] }` và phải chứa ít nhất một bước `assert_ui` hoặc `assert_file`. Trường `tests` chỉ dùng khi kiểm duyệt phát hành và được loại bỏ khỏi manifest trong gói phát hành cuối cùng.

### 2.2. Vòng đời GUI (`class ... extends Application`)

- Bắt buộc khai báo `constructor() { super() }`. WebOS chạy lại toàn bộ chương trình ở mỗi lần bấm hoặc gõ phím, nên `constructor()` chạy lại mỗi lần: chỉ đọc dữ liệu trên máy (`OsData`, `OsState`) ở đó. `onCreate()` chỉ chạy một lần khi mở app: bắt đầu tải mạng ở đây. Build cảnh báo khi `constructor()` gọi `OsCloud`, `OsScheduler`, `Scheduler` hoặc `OsAi`.
- Trả cây giao diện trong `fun onBuild(): Widget`. Hệ điều hành tự khởi chạy và thực hiện cơ chế hai lượt để xử lý callback trực tiếp trên widget (`onClick`, `onChange`, `onSelect`, `onClose`, `onRightClick`).
- Các hàm vòng đời có thể `@override`: `fun onCreate()`, `fun onOpenFile(path: String)`, `fun onFocus()`, `fun onBlur()`, `fun onFileChanged(path: String)`, `fun onClose()`, `fun onEvent(eventType: String, nodeId: String, value: String)`, `fun onResize(width: Int, height: Int)`, `fun onTimer(id: String)`, `fun onAsyncResult(id: String, result: AsyncResult)`, `fun onShortcut(id: String)`, `fun onThemeChanged()`, `fun onBuild(): Widget`.
- `"keepAlive": true` trong `manifest.json` (tùy chọn, cần compiler 0.0.39+): WebOS giữ chương trình sống và gọi thẳng callback của widget, mỗi sự kiện chỉ dựng giao diện một lần. Khi bật:
  - `constructor()` không chạy lại ở mỗi sự kiện và trường `var` thường giữ giá trị. Dữ liệu cần giữ vẫn phải dùng `rememberSaveable`: khi callback lỗi, vượt giới hạn hoặc bộ nhớ đã dùng quá nửa `maxMemoryBytes`, sự kiện kế tiếp chạy lại từ giá trị đã lưu gần nhất.
  - Callback chạy là callback của lần dựng gần nhất. Dựng widget trong `onBuild()`, không cất `Widget` vào trường của app.
  - Opcode và thời gian tính riêng cho từng sự kiện; bộ nhớ tính cho cả chương trình đang sống.
  - App dòng lệnh và app tự khai báo điểm chạy bỏ qua cờ này. App không khai báo vẫn chạy như trước.
  - Gọi `OsUi.skipRender()` khi sự kiện không đổi gì trên màn hình (ví dụ `onTimer` chạy mà dữ liệu vẫn vậy) để WebOS giữ nguyên giao diện, không dựng lại. Chỉ gọi khi chắc chắn không có trường nào đang hiển thị bị đổi. Không có `keepAlive` thì lệnh này không có tác dụng.
- Khi cửa sổ bật `OsWindow.setDirty(true)`, shell sẽ tự hiển thị hộp thoại xác nhận trước khi đóng.
- Hỗ trợ tự động lưu trường ở cấp top-level của lớp `Application` qua `rememberSaveable("key", defaultValue)` cho các kiểu `Int`, `String`, `Bool`/`Boolean`, `Double`, `String[]`, `Int[]`, lớp dữ liệu JSON và `Array<Class>`.
- Trường `var` thường trở về giá trị khởi tạo ở mỗi sự kiện. Dữ liệu cần giữ giữa hai lần bấm nên dùng `rememberSaveable`. Khai báo trên một dòng, mỗi khóa một lần; viết sai chỗ hoặc sai dạng sẽ bị báo lỗi biên dịch. Giá trị được lưu sau mỗi lượt chạy thành công; nếu sự kiện bị lỗi giữa chừng, giá trị đã lưu trước đó được giữ nguyên. Chỉ dùng `OsState` khi tên khóa được tạo lúc chạy hoặc khi cần ghi ngay, và `OsPreferences` cho cài đặt của người dùng.
- Chỉ lưu mỗi dữ liệu ở một nơi. `OsDb.put` báo lỗi khi vượt 32 KB mỗi bản ghi hoặc 2000 bản ghi, nên chép sang `OsDb` trước khi ghi `OsData` có thể làm mất dữ liệu. Chỉ tạo dữ liệu mẫu khi tệp dữ liệu chưa tồn tại, không chỉ dựa vào cờ trong `OsState`.
- Gọi `OsWindow.setDirty(true)` khi còn nội dung chưa lưu và `setDirty(false)` sau khi lưu. WebOS dựa vào đó để hỏi lại khi người dùng đóng cửa sổ hoặc tải lại trang.
- `OsData` nhận tối đa 10 MB mỗi tệp và 200 MB mỗi app; vượt hạn mức, lệnh ghi ném lỗi `QUOTA_EXCEEDED`.
- `OsFs` nhận tối đa 10 MB mỗi tệp. `readText` và `appendText` báo lỗi với tệp lớn hơn hoặc không đọc được, nên hãy bọc trong `try/catch`.
- `OsData.readText` có thể báo lỗi dù `OsData.exists` trả về `true` (tệp tạm thời không đọc được). Bọc trong `try/catch` và đừng ghi dữ liệu mẫu đè lên trong trường hợp này.

### 2.2.1. Gọi mạng không làm đứng app (`*Async`)

`OsCloud`, `OsScheduler`, `OsAi` và `Scheduler.<lịch>(...).start(...)` dừng cả app cho tới khi có trả lời. Trong app có giao diện, dùng bản `*Async`: cùng tên, cùng tham số, thêm `requestId` ở đầu. Lệnh trả về ngay, giao diện vẽ ngay, và kết quả đến ở `onAsyncResult`.

```autolang
var loading: Bool = rememberSaveable("loading", false)
var text: String = rememberSaveable("text", "")
var error: String = rememberSaveable("error", "")

@override
fun onCreate() {
    this.loading = true
    OsCloud.readTextAsync("load", "notes.txt")
}

@override
fun onAsyncResult(id: String, result: AsyncResult) {
    if (id == "load") {
        this.loading = false
        if (result.ok) { this.text = result.text } else { this.error = result.error }
    }
}
```

- Có sẵn: mọi hàm mạng của `OsCloud`, `OsAi`, `OsScheduler` (ví dụ `OsAi.askJsonAsync("review", prompt, system)`, `OsScheduler.listAsync("list", "sync")`, `OsScheduler.disableAsync("pause", "sync", taskName)`), và `Scheduler.sync(...).every(600).startAsync("start")` cho lịch của app. Không dùng được trong file lịch: lịch không có giao diện nên gọi bản thường.
- `AsyncResult`: `ok`, `text` (giá trị trả về ở dạng chuỗi: `"true"`, `"12"`, JSON…; với `startAsync` là tên tác vụ), `error` (cả câu lỗi, giống `e.message`), `code` (mã đứng đầu câu lỗi, ví dụ `AI_TIMEOUT`).
- Hàm callback không giữ được tới lúc có trả lời, nên nhận kết quả theo `requestId`. Đưa ngữ cảnh vào mã, ví dụ `"day:2026-05-01"`, và so với ngày đang mở khi kết quả đến.
- Gọi lại cùng mã: lệnh giống hệt đang chạy thì bỏ qua; lệnh đọc hoặc AI khác thì thay lệnh cũ, câu trả lời cũ không đến nữa. Lệnh ghi luôn chạy xong và luôn báo kết quả.
- Lệnh ghi chạy lần lượt; lệnh đọc cùng dịch vụ đợi các lệnh ghi trước nó. AI chạy riêng. Đừng trộn bản thường và bản `*Async` trên cùng một tệp.
- `OsAsync.isPending(id)` cho biết lệnh còn chạy. `OsAsync.cancel(id)` bỏ kết quả; lệnh ghi đã gửi vẫn hoàn tất.
- **Gọi ứng dụng khác**: `OsIntent.editText("write", text, "Tiêu đề", 100)` mở Editor; văn bản trả về ở `onAsyncResult("write", result)`. Mỗi ứng dụng chỉ có một yêu cầu mở: gọi lại cùng mã thì đưa cửa sổ đó lên, mã khác nhận `BUSY`. Mã lỗi: `CANCELLED` (người dùng huỷ, nên bỏ qua), `NO_HANDLER`, `BUSY`, `INVALID`, `UNSUPPORTED`, `FAILED`. `minWords` chỉ để hiển thị, bên gọi tự kiểm tra. Nếu kết quả gắn với một ngày hay một mục, đưa mã đó vào `requestId` và kiểm tra lại khi nhận. Muốn ứng dụng của mình nhận yêu cầu: khai báo `"intents": [{ "action": "text.edit", "label": "Viết văn bản" }]` trong `manifest.json` (tối đa 8), đọc `OsIntent.request()` trong `init`, rồi gọi `OsIntent.finish(text)` hoặc `OsIntent.cancel()`.
- Tối đa 32 lệnh cùng lúc; lệnh thừa nhận lỗi `TOO_MANY_REQUESTS`. Khi đóng app, lệnh đọc và AI bị hủy, lệnh ghi được chờ tối đa 10 giây.

**Trạng thái tải:**

- Chưa có dữ liệu nào: vẽ `Skeleton(...)` đúng chỗ nội dung sẽ hiện. WebOS chỉ cho `Skeleton`, `Spinner` và `LoadingOverlay` hiện ra sau khoảng 0,2 giây nên tải nhanh không bị nháy; app không cần tự hẹn giờ.
- Đã có dữ liệu lần trước: hiện ngay dữ liệu đó (lưu bằng `OsData` hoặc `rememberSaveable`) và tải lại ở nền. Đừng thay nó bằng `Skeleton`.
- Khi lưu hoặc hỏi AI: chỉ báo đang chạy ở nút (`loading = true`) hoặc vùng kết quả; phần còn lại vẫn dùng được.

### 2.3. Vòng đời Terminal (`class ... extends TerminalApplication`)

- Định nghĩa các hàm: `fun onStart()`, `fun onInput(value: String)`, `fun onInterrupt()`.
- Các hàm Terminal tích hợp: `args(): String[]`, `command(): String`, `print(text: String)`, `println(text: String = "")`, `prompt(text: String)`, `readPassword(text: String)`, `progress(value: Int)`, `clear()`, `color(value: String)`, `exit(code: Int = 0)`.

### 2.4. Kiến trúc mô-đun & `@import`

- **11 module mặc định (`autoImport: true`, không cần import)**: `app/core`, `ui/basic`, `ui/layout`, `ui/input`, `os/core`, `os/storage`, `os/intent`, `os/time`, `os/theme`, `os/async`, `os/scheduler`.
- **Module giao diện chuyên dụng (bắt buộc `@import`)**: `ui/navigation`, `ui/forms`, `ui/data`, `ui/overlay`, `ui/editor`, `ui/calendar`, `ui/chart`, `ui/canvas`, `ui/media`.
- **Module hệ thống & CLI chuyên dụng (bắt buộc `@import`)**: `os/fs` (gồm `OsFs`, `OsPath`, `OsSearch`, `FilePicker`), `os/db`, `os/net`, `os/schedule`, `os/dialog`, `os/editor` (`OsEditor`, `OsFormat`, `OsText`), `os/clipboard`, `os/keyboard`, `os/env` (`OsEnv`, `OsAuth`), `os/cloud` (`OsCloud`), `os/ai` (`OsAi`), `os/notify` (`OsNotify`, chỉ dùng trong script lịch), `app/terminal`.
- **Không hỗ trợ** `@import("app/all")`, không còn chế độ legacy hay gộp toàn bộ SDK vào một không gian tên duy nhất.
- Import module không tự cấp quyền hệ thống — vẫn phải khai báo `permissions` tương ứng trong `manifest.json`.
- Module nội bộ trong cùng dự án dùng `@import("lib/ten-module")` (không ghi đuôi `.atl`); thư viện chuẩn dùng `@import("std/json")`, `@import("std/math")`, `@import("std/regex")`, `@import("std/bytes")`, `@import("std/date")`.

---

## 3. API tĩnh chuẩn hóa (`Os*`) và DTO

Không khởi tạo các lớp dịch vụ (`@no_constructor`); gọi trực tiếp qua tên lớp.

### 3.1. Các đối tượng giá trị (DTO)

- `FsEntry(val path: String, val kind: String, val size: Int, val updatedAt: Int)`
- `GrepHit(val path: String, val line: Int, val text: String)`
- `TextStats(val lines: Int, val words: Int, val chars: Int, val bytes: Int)`
- `ReplaceResult(val text: String, val count: Int)`
- `EventInfo(val hasEvent: Bool, val type: String, val nodeId: String, val value: String)`
- `Viewport(val width: Int, val height: Int)`

### 3.2. Danh sách các lớp dịch vụ tĩnh

| Lớp | Phương thức chính | Ghi chú / Quyền |
| --- | --- | --- |
| `Os` | `notify(message: String, level: Tone = Tone.INFO, durationMs: Int = 0): Void`, `log(line: String): Void` | Thông báo cần quyền `notifications` |
| `OsUi` | `render(schemaJson: String)`, `event(): EventInfo`, `clicked(id: String): Bool`, `changed(id: String): Bool`, `rightClicked(id: String): Bool`, `resized(): Bool`, `viewport(): Viewport`, `value(): String` | `viewport()` lưu và trả kích thước khung gần nhất sau lần đo đầu tiên hoặc sự kiện `resize` (kể cả khi đổi cỡ khung xem trước) |
| `OsWindow` | `setTitle(title, windowId = "")`, `setDirty(dirty: Bool)`, `create(windowId, title = "", kind = "secondary", width = 520, height = 420, alwaysOnTop = false): Bool`, `show(windowId)`, `hide(windowId)`, `close(windowId)`, `focus(windowId)`, `render(windowId, schemaJson)`, `getCurrent(): String`, `getAll(): String[]`, `setSize(windowId, width, height)`, `minimize(windowId)`, `maximize(windowId)`, `restore(windowId)`, `setAlwaysOnTop(windowId, alwaysOnTop: Bool)` | Quản lý cửa sổ chính/phụ trong cùng phiên chạy (giới hạn an toàn theo `instanceId`) và chỉ báo chưa lưu |
| `OsDialog` | `openFile(requestId = "dialog.open", startDir = "", title = "")`, `saveFile(requestId = "dialog.save", initialPath = "", startDir = "", title = "")`, `selectFolder(requestId = "dialog.folder", startDir = "", title = "")`, `confirm(requestId, title, message, confirmLabel = "Xác nhận", cancelLabel = "Hủy", danger = false)`, `responded(requestId): Bool`, `result(requestId): String`, `confirmed(requestId): Bool` | Hộp thoại hệ thống dùng chung (kiểm tra quyền `fs` / `ui`). Kết quả cũng đến ở `fun onDialogResult(id: String, result: String)` |
| `OsState` | `get(key: String, fallback: String = ""): String`, `getOrNull(key: String): String?`, `has(key: String): Bool`, `keys(): String[]`, `set(key: String, value: String)`, `remove(key: String)`, `clear()` | Lưu trạng thái giao diện, còn nguyên khi mở lại app (`state.json`, tách khỏi `OsData`); phân biệt khóa không tồn tại với chuỗi rỗng |
| `OsData` | `exists(path: String): Bool`, `readText(path: String): String`, `writeText(path: String, data: String)`, `readJson<T>(path: String, fallback: T): T`, `readJsonList<T>(path: String): Array<T>`, `readJsonOrThrow<T>(path: String, fallback: T): T`, `readJsonListOrThrow<T>(path: String): Array<T>`, `writeJson(path: String, value: Json)`, `writeJson<T>(path: String, items: Array<T>)`, `remove(path: String): Bool`, `mkdir(path: String): Bool`, `list(dir: String = ""): Array<FsEntry>`, `stat(path: String): FsEntry?`, `usage(): Int`, `clear(): Void` | Kho riêng của ứng dụng, không cần quyền `fs` |
| `OsFs` | `exists(path): Bool`, `isFile(path): Bool`, `isDir(path): Bool`, `readText(path): String`, `writeText(path, data)`, `writeAtomic(path, data)`, `remove(path): Bool`, `mkdir(path): Bool`, `list(dir = ""): Array<FsEntry>`, `treeNodes(dir = ""): String[]`, `stat(path): FsEntry?`, `copy(src, dest)`, `move(src, dest)`, `walk(dir = "", maxDepth = 4): Array<FsEntry>`, `open(path, mode): Int`, `read(fd): String`, `write(fd, data)`, `flush(fd)`, `close(fd)` | Cây `~/`, kiểm tra theo `permissions.fs.paths`; tìm kiếm dùng `OsSearch` |
| `OsSearch` | `findInFiles(query: String, dir: String = "", caseSensitive: Bool = false): Array<GrepHit>`, `findFiles(query: String, dir: String = ""): Array<FsEntry>`, `findPaged(query, dir = "", offset = 0, limit = 50)` | Tìm kiếm tệp và nội dung trong `~/` theo quyền `fs.read` |
| `OsEditor` | `format(text: String, language: String = "auto"): String`, `highlight(text: String, language: String = "auto"): String`, `detect(pathOrLang: String): String` | Định dạng mã nguồn và tô sáng cú pháp (JSON `{ language, lines }`) |
| `OsPath` | `join(a, b): String`, `dirname(path): String`, `basename(path): String`, `ext(path): String`, `normalize(path): String`, `relative(from, to): String`, `withoutExtension(path): String`, `changeExtension(path, newExt): String`, `equals(a, b): Bool` | Chuẩn hóa đường dẫn |
| `OsText` | `stats(text): TextStats`, `countCharacters(text): Int`, `truncate(text, maxChars, suffix = "..."): String`, `findCount(text, query, matchCase = false): Int`, `replaceAll(text, search, replacement, matchCase = false): ReplaceResult`, `lines(text): String[]` | Xử lý văn bản |
| `OsFormat` | `code(text, language = "auto"): String`, `json(text, pretty = true): String`, `minifyJson(text): String`, `detect(pathOrLang): String`, `currency(amount, code = "VND"): String`, `number(value, decimals = 0): String`, `fileSize(bytes): String`, `percent(value, decimals = 1): String` | Ném ngoại lệ nếu JSON lỗi (dùng `try/catch`) |
| `OsTime` | `now(): Int`, `iso(): String`, `local(): String`, `addMinutes(base = "", minutes = 0): String`, `addMinutesOrNull(base = "", minutes = 0): String?`, `diffMinutes(target): Int`, `diffMinutesOrNull(target): Int?`, `addDays(base = "", days = 0): String`, `addDaysOrNull(base = "", days = 0): String?`, `diffDays(target): Int`, `diffDaysOrNull(target): Int?`, `format(ms, pattern = "local"): String`, `isValid(dateStr): Bool` | Giờ địa phương dạng `YYYY-MM-DD HH:mm` |
| `OsSchedule` | `set(id, title, atTime, repeatMinutes = 0, message = ""): Bool`, `enqueue(id, title, atTime, repeatMinutes = 0, message = "", action: TaskAction = TaskAction.NOTIFY, targetUrl = "", payloadJson = ""): Bool`, `cancel(id)`, `runNow(id): Bool`, `get(id): String`, `listJson(): String` | Hàng đợi tác vụ Edge Function (`TaskAction.NOTIFY \| WEBHOOK \| TELEGRAM`) và nhắc việc định kỳ |
| `OsDb` | `put(collection, id, valueJson): String`, `get(collection, id): String`, `getOrNull(collection, id): String?`, `exists(collection, id): Bool`, `update(collection, id, patchJson): String`, `updateOrNull(collection, id, patchJson): String?`, `remove(collection, id): Bool`, `list(collection, filterJson = ""): String`, `query(collection, filterJson = "", sortBy = "id", sortDir = "asc", offset = 0, limit = 50): String`, `count(collection): Int`, `clear(collection): Int` | Kho JSON riêng theo collection |
| `OsNet` | `fetch(requestJson): String`, `get(url): String`, `post(url, body = ""): String`, `put(url, body = ""): String`, `patch(url, body = ""): String`, `del(url): String` | Chỉ gọi tới miền trong `permissions.net.allowedOrigins` |
| `OsEnv` | `profile(): String`, `sdkVersion(): Int`, `locale(): String`, `timezone(): String`, `hasCapability(name: String): Bool` | Hồ sơ môi trường ảo và phiên bản SDK |
| `OsApp` | `launchFile(): String`, `open(appId: String, filePath: String = "")`, `openWith(filePath: String, appId: String = "")` | Đọc tệp mở kèm, khởi chạy app hoặc mở tệp bằng app phù hợp |
| `OsAuth` | `userId(): String`, `can(key: String): Bool` | Định danh và quyền từ shell |
| `OsClipboard` | `get(): String`, `set(text: String)`, `clear(): Void`, `hasText(): Bool` | Bộ nhớ tạm dùng chung giữa các ứng dụng đang mở (tối đa 100.000 ký tự) và đồng bộ best-effort với bộ nhớ tạm hệ thống khi cấp quyền / lấy lại tiêu điểm |
| `OsTimer` | `setTimeout(id: String, delayMs: Int): Bool`, `setInterval(id: String, intervalMs: Int): Bool`, `cancel(id: String): Void`, `cancelAll(): Void` | Hẹn giờ trong phiên chạy; gọi callback `@override fun onTimer(id: String)`. Nhịp đến khi app bận được gộp lại; timer có callback lỗi bị hủy. Không dùng trong app Terminal |
| `OsPreferences` | `setString/getString`, `setInt/getInt`, `setBool/getBool`, `has(key): Bool`, `remove(key): Void`, `clear(): Void` | Cấu hình bền vững theo ứng dụng (lưu trong `preferences.json`). Không đọc được tệp thì lệnh ghi ném lỗi thay vì xóa các cài đặt khác; tệp hỏng được chép sang `preferences.json.unreadable` |
| `OsKeyboard` | `register(id: String, shortcut: String): Void`, `unregister(id: String): Void`, `clear(): Void`, `listJson(): String` | Đăng ký phím tắt cục bộ (tối đa 64 mục); tự động đồng bộ lên cửa sổ đang focus và gọi `@override fun onShortcut(id: String)` (bỏ qua khi đang gõ bộ gõ IME hoặc nhấn phím đơn không kèm `Ctrl`/`Alt`/`Meta` trong ô nhập liệu, trừ `Enter` trong ô một dòng) |
| `OsTheme` | `isDark(): Bool`, `mode(): String`, `primary(): String`, `background(): String`, `foreground(): String`, `accent(): String` | Đọc chủ đề giao diện (WebOS hiện luôn báo `light`); cập nhật qua `@override fun onThemeChanged()` |
| `OsScheduler` | `list(script: String = ""): String`, `get(script: String, taskName: String): String`, `cancel(script: String, taskName: String): Bool`, `restart(script: String, taskName: String): Bool`, `delete(script: String, taskName: String): Bool`, `enable(script: String, taskName: String): Bool`, `disable(script: String, taskName: String): Bool`, `getLogs(script: String, taskName: String): String`, `getHistory(script: String, taskName: String): String`, `getOutput(script: String, taskName: String): String` | Quản lý tác vụ trên máy chủ Scheduler (tự nạp). Yêu cầu khai báo `"scheduler": true` trong `permissions` của `manifest.json` |
| `OsCloud` | `writeText(path: String, content: String): Bool`, `readText(path: String): String`, `writeBase64(path: String, content: String): Bool`, `readBase64(path: String): String`, `exists(path: String): Bool`, `delete(path: String): Bool`, `list(path: String = ""): String`, `size(path: String): Int`, `copy(source: String, destination: String): Bool`, `move(source: String, destination: String): Bool`, `getUsage(): Int`, `getQuota(): Int`, `set(key: String, value: String): Bool`, `get(key: String, defaultValue: String = ""): String`, `setInt(key: String, value: Int): Bool`, `getInt(key: String, defaultValue: Int = 0): Int`, `setDouble(key: String, value: Double): Bool`, `getDouble(key: String, defaultValue: Double = 0.0): Double`, `setBool(key: String, value: Bool): Bool`, `getBool(key: String, defaultValue: Bool = false): Bool`, `has(key: String): Bool`, `remove(key: String): Bool`, `keys(): String` | Kho đám mây riêng của ứng dụng, dùng chung với script lịch, tối đa 200 MB mỗi app và 20 MB mỗi tệp. Cần `@import("os/cloud")` |
| `OsAi` | `ask(prompt: String, system: String = "", maxTokens: Int = 0): String`, `askJson(prompt: String, system: String = "", maxTokens: Int = 0): String`, `remaining(): Int` | Gọi AI qua máy chủ. Cần `@import("os/ai")` và quyền `ai` (`permissions.ai: true` ở app, `"ai"` ở lịch). Mặc định 50 lượt/ngày (tính trước khi gửi, gồm cả retry), tối đa 24000 ký tự `prompt + system`. Trong app, dùng `askAsync`/`askJsonAsync` (mục 2.2.1); bản thường dừng cả app cho tới khi có trả lời, tối đa 60 giây mỗi lượt chạy (vượt quá sẽ dừng app, không bắt được bằng `try/catch`). Trong lịch, máy chủ chờ AI tối đa 120 giây mỗi lượt gọi (trong app là 90 giây với `askAsync`/`askJsonAsync`, 55 giây với bản thường), nên đặt `timeoutSeconds` lớn hơn 120 × số lượt gọi. Lúc chạy thử dùng câu trả lời giả và `test.ai` cho `askJson`. Máy chủ tự chọn nhà cung cấp và chuyển sang nơi khác khi lỗi. Nội dung mặc định là riêng tư, chỉ gửi tới nơi được tin cậy; lịch chỉ gửi nội dung không riêng tư thì khai báo thêm quyền `ai.public` để dùng được cả nhà cung cấp miễn phí. Mọi lỗi ném ngoại lệ bắt đầu bằng mã (`AI_NOT_CONFIGURED`, `PERMISSION_DENIED`, `AI_BAD_REQUEST`, `AI_INPUT_TOO_LARGE`, `AI_QUOTA_EXCEEDED`, `AI_TIMEOUT`, `AI_UNAVAILABLE`, `AI_BAD_RESPONSE`, `AI_TRUNCATED`). |
| `OsNotify` | `send(title: String, body: String = "", key: String = ""): Bool` | Chỉ dùng trong script lịch (không có trong app). Cần `@import("os/notify")` và quyền `"notify"` trong manifest lịch. Đưa thông báo vào hàng đợi gửi tới thiết bị đã đăng ký qua Web Push; trả `true` nếu đã xếp hàng, `false` nếu trùng `key`. Giới hạn 100 thông báo/ngày (tính cả gửi thử). Lúc chạy thử chỉ kiểm tra hợp lệ và không gửi thật. |
| `OsIntent` | `start(requestId: String, action: String, dataJson: String, appId: String = ""): Void`, `editText(requestId: String, text: String, title: String = "", minWords: Int = 0): Void`, `request(): IntentRequest?`, `finish(text: String): Void`, `cancel(): Void` | Gọi ứng dụng khác xử lý tác vụ và nhận văn bản trả về qua `onAsyncResult`. Luôn tự nạp (`os/intent`), không dùng trong script lịch hoặc ứng dụng Terminal. |

---

## 4. Enum & Hệ thống Widget chuẩn hóa

### 4.1. Danh sách Enum chuẩn hóa

- `Tone`: `Tone.INFO`, `Tone.WARN`, `Tone.ERROR`
- `ButtonTone`: `ButtonTone.PRIMARY`, `ButtonTone.SECONDARY`, `ButtonTone.GHOST`, `ButtonTone.OUTLINE`, `ButtonTone.DANGER`, `ButtonTone.SUCCESS`, `ButtonTone.LINK`
- `ButtonSize`: `ButtonSize.SM`, `ButtonSize.MD`, `ButtonSize.LG`
- `SplitDirection`: `SplitDirection.HORIZONTAL`, `SplitDirection.VERTICAL`
- `TreeNodeKind`: `TreeNodeKind.FILE`, `TreeNodeKind.DIR`
- `ImageFit`: `ImageFit.CONTAIN`, `ImageFit.COVER`, `ImageFit.FILL`, `ImageFit.NONE`, `ImageFit.SCALE_DOWN`
- `FilePickerMode`: `FilePickerMode.FILE`, `FilePickerMode.DIR`, `FilePickerMode.SAVE`
- `TaskAction`: `TaskAction.NOTIFY`, `TaskAction.WEBHOOK`, `TaskAction.TELEGRAM`
- `Overflow`: `Overflow.VISIBLE`, `Overflow.HIDDEN`, `Overflow.AUTO`, `Overflow.SCROLL`
- `Cursor`: `Cursor.DEFAULT`, `Cursor.POINTER`, `Cursor.TEXT`, `Cursor.MOVE`, `Cursor.NOT_ALLOWED`
- `ChartType`: `ChartType.LINE`, `ChartType.BAR`, `ChartType.PIE`, `ChartType.DONUT`, `ChartType.AREA`, `ChartType.SPARKLINE`, `ChartType.GAUGE`
- Màu ngữ nghĩa `Theme`: `Theme.SURFACE`, `Theme.BACKGROUND`, `Theme.PRIMARY`, `Theme.SECONDARY`, `Theme.TEXT`, `Theme.TEXT_MUTED`, `Theme.BORDER`, `Theme.DANGER`, `Theme.SUCCESS`, `Theme.WARNING`, `Theme.ACCENT` (tự động thích ứng giao diện sáng/tối).
- Icon `Icons`: dùng `Icons.CALENDAR`, `Icons.SAVE`, `Icons.ALERT_TRIANGLE`... thay cho chuỗi, ví dụ `Button("Lưu", icon = Icons.SAVE)`. Chuỗi như `"save"` vẫn dùng được, nhưng tên không tồn tại viết thẳng trong lời gọi widget sẽ bị Build báo lỗi `UNKNOWN_ICON`. Tên ghép lúc chạy không kiểm được. Danh sách nằm ở `src/runtime/contracts/icon-names.ts`.

### 4.2. Các Widget chuẩn hóa chính

- **Khung & Bố cục**: `Render(widget)`, `Page(children, modifier)`, `Scaffold(body, topBar, bottomBar, gap, modifier)`, `Toolbar(children, gap = 6, modifier, noWrap)`, `StatusBar(items, modifier, right, dotColor)`, `Spacer(modifier)`, `Row(children, gap = 8, modifier, noWrap, onClick, id)`, `Column(children, gap = 10, modifier, onClick, id)`, `Grid(columns, children, gap = 10, modifier)`, `Scroll(height, children, modifier)` (giới hạn 100–900 px, `height = 0` thành 100 px; không bọc cả màn hình vì khung app đã tự cuộn), `Card(title, children, modifier, subtitle, onClick, id)`, `Panel(children, modifier)`, `Divider(modifier)`.
- **Văn bản & Hiển thị**: `Title(value, modifier, level = 1)` (`level = 2` cho tiêu đề nhỏ), `Text(value, modifier)`, `Muted(value, modifier)`, `Code(value, modifier)`, `Markdown(value, modifier)`, `Items(items, modifier)`, `Progress(value: Double, modifier)`, `ProgressPercent(percent: Int, modifier)`, `Table(caption, columns, rows, modifier)`, `Cells(values)`, `WebView(url, title, height = 360, modifier)`, `ContextMenu(node, items)`, `OnRightClick(node)`, `Tab(id, label)`.
- **Widget dùng Enum / `Bool` / Callback trực tiếp**:
  - `Button(label, onClick = ..., tone: ButtonTone = ButtonTone.PRIMARY, modifier = "", id = "", disabled: Bool = false, loading: Bool = false, icon = "", size: ButtonSize = ButtonSize.MD)`
  - `Input(label, value, onChange = ..., placeholder = "", modifier = "", id = "", required: Bool = false, disabled: Bool = false, error = "", helperText = "", maxLength = 0, prefixIcon = "", suffixIcon = "")`
  - `TextArea(label, value, onChange = ..., rows = 8, placeholder = "", modifier = "", id = "", error = "", helperText = "", disabled: Bool = false, readOnly: Bool = false, monospace: Bool = false, dark: Bool = false)`
  - `Select(label, value, options: String[], onChange = ..., modifier = "", id = "")`
  - `Checkbox(label, checked: Bool, onChange: (Bool) -> Void = ..., modifier = "", id = "")`
  - `Switch(label, checked: Bool, onChange: (Bool) -> Void = ..., modifier = "", id = "")`
  - `DatePicker(label, value, onChange: (String) -> Void = ..., modifier = "", id = "")`
  - `TimePicker(label, value, onChange: (String) -> Void = ..., modifier = "", id = "")`
  - `NumberInput(label, value: Double?, onChange: (Double) -> Void = ..., min = 0.0, max = 0.0, step = 1.0, placeholder = "", modifier = "", id = "")`
  - `OsState.get(key, fallback)` chỉ dùng `fallback` khi chưa có khóa; chuỗi rỗng đã lưu được trả nguyên. `AppBar(onBack/onMenu)` và `Banner(onDismiss/onAction)` tự hiện nút khi có callback, không cần id. `Items` nhận chuỗi hoặc `ListItem(...)`. `NumberInput` với `value = null` là ô trống, và không gọi `onChange` khi người dùng xóa hết số. `NumberInput(min, max)`: để cả hai bằng 0 là không giới hạn; có thể chỉ đặt `min` khác 0 hoặc chỉ đặt `max` dương.
  - `PasswordInput(label, value, onChange: (String) -> Void = ..., placeholder = "", modifier = "", id = "")`
  - `RadioGroup(label, value, options: String[], onChange: (String) -> Void = ..., modifier = "", id = "")`
  - `Slider(label, value: Double, min = 0.0, max = 100.0, step = 1.0, onChange: (Double) -> Void = ..., modifier = "", id = "")`
  - `Rating(label, value: Double, max = 5, onChange: (Double) -> Void = ..., ...)`
  - `Popover(triggerLabel, children, open: Bool = false, onOpenChange: (Bool) -> Void = ..., modifier = "", id = "")`: báo khi người dùng mở hoặc đóng
  - `Collapsible(title, children, defaultOpen: Bool = true, subtitle = "", modifier = "")`
  - `CodeEditor(value, language = "txt", onChange = ..., height = 380, wrap: Bool = false, fontSize = 12, readOnly: Bool = false, label = "", modifier = "", id = "")`
  - `Tabs(tabs, active, content, closable: Bool = false, modifier = "", onSelect = ..., onClose = ..., id = "")`
  - `Tree(nodes, selected = "", height = 380, emptyText = "", modifier = "", onSelect = ..., onRightClick = ..., id = "")`
  - `TreeNode(id, label, children, kind: TreeNodeKind = TreeNodeKind.FILE, expanded: Bool = true, badge = "")`
  - `LazyList(items, pageSize = 40, height = 340, searchable: Bool = true, modifier = "", onSelect = ..., onRightClick = ..., id = "")`
  - `DataGrid(columns, rows, caption = "", sortable = true, filterable = true, editable = false, pageSize = 25, height = 380, onRowClick = ..., onCellEdit = ..., onRightClick = ..., modifier = "", id = "")`: `columns` nhận nhãn (`"Tên"`) hoặc `GridColumn(label, key, sortable, editable, width)`; callback hàng nhận chỉ số dòng gốc
  - `Modal(title, open: Bool, children, modifier = "", onClose = ..., closeId = "", footer = [], maxWidth = 0, maxHeight = "", scrollable: Bool = true)`
  - `MenuItem(label, danger: Bool = false, onSelect = ..., id = "")`
  - `Badge(label, tone: Tone = Tone.INFO, modifier = "")`
  - `Stat(label, value, hint = "", tone: Tone = Tone.INFO, modifier = "")`
  - `Alert(tone: Tone, title, message, modifier = "")`
  - `ListItem(title, subtitle = "", meta = "", badge = "", tone: Tone = Tone.INFO, id = "", onClick: () -> Void = ...)`: `onClick` chạy khi bấm đúng dòng đó
  - `Split(first, second, ratio = 28, direction: SplitDirection = SplitDirection.HORIZONTAL, height = 460, gap = 8, modifier = "")`
  - `Image(src, alt = "", fit: ImageFit = ImageFit.CONTAIN, modifier = "")`
  - `FilePicker(id, label, value, mode: FilePickerMode = FilePickerMode.FILE, startDir = "", placeholder = "", height = 320, emptyText = "", modifier = "")`
- **Layout `Modifier(...)`**:
  - `Modifier(...)` hỗ trợ `padding`, `fill` (1..4), `width`, `height`, `rounded`, `align`, `background`, `color`, `textAlign`, `fontSize`, `fontWeight`, `margin`, `border`, `borderColor`, `shadow`, `opacity`, `fillMaxWidth`, `fillMaxHeight`, `aspectRatio`.
  - Cũng nhận `minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `paddingHorizontal`, `paddingVertical`, `overflow: Overflow`, `cursor: Cursor`, `visible: Bool`, `disabled: Bool`, `fontFamily` (`"sans" | "mono" | "serif"`), `noWrap: Bool` và chấp nhận màu ngữ nghĩa từ `Theme.*`.
- **WebOS Design System (7 nhóm widget cấp cao)**:
  - **Điều hướng**: `NavigationItem`, `Sidebar`, `NavigationRail`, `BottomNavigation`, `Drawer`, `AppBar`, `MenuDefinition`, `MenuBar`, `SegmentedControl`, `BreadcrumbItem`, `Breadcrumb`, `Pagination`, `StepItem`, `Stepper`.
  - **Bố cục**: `Stack`, `Wrap`, `Center`, `Align`, `Box`, `Expanded`, `AspectRatio`, `ResponsiveLayout`, `AdaptiveScaffold` (tự chuyển Sidebar / NavigationRail / AppBar + Drawer + BottomNavigation theo kích thước cửa sổ; hỗ trợ `sidebarFooter`, `activeBar`), `Split(first, second, ratio = 28, direction, height = 460, gap = 8, modifier, minFirstWidth, maxFirstWidth)` (kéo được), `Section`, `StickyHeader`.
  - **Hành động**: `Icon`, `IconButton`, `ButtonGroup`, `DropdownButton`, `SplitButton`, `FloatingActionButton`, `ToggleButton`, `Link`, `Chip(label, selected, onClick)`, `ActionMenu`, `Tooltip`. `items` của `DropdownButton`, `SplitButton`, `ActionMenu` nhận chuỗi thường (`["Sửa", "Xóa"]`) hoặc `MenuItem(label, danger, id = ...)`. `onSelect` của chính menu nhận chuỗi đó hoặc `id` của mục; `onSelect` của từng `MenuItem` chạy trong mọi menu (chuột phải, `ActionMenu`, `DropdownButton`, `SplitButton`, `MenuBar`); ở menu thường nó nhận `id` của mục.
  - **Biểu mẫu**: `Form`, `FormField`, `SearchBar` (hỗ trợ `shortcut`, `onShortcut`), `Autocomplete`, `ComboBox`, `MultiSelect`, `TagInput`, `ColorPicker`, `DateRangePicker`, `Rating`, `FileDropZone`, `EditorAction`, `RichTextEditor` (hỗ trợ `extraActions`, `trailingActions`).
  - **Hiển thị dữ liệu**: `GridColumn`, `DataGrid`, `CalendarEvent`, `Calendar` (hỗ trợ `showNavigation`), `WeekCalendar`, `Agenda`, `TimelineItem`, `Timeline`, `Kanban`, `Avatar`, `Tag`, `KeyValue`, `DescriptionList`, `Accordion`, `EmptyState`, `Skeleton`, `VirtualList`.
  - **Phản hồi & Lớp phủ**: `Spinner`, `LoadingOverlay`, `Snackbar`, `Popover`, `BottomSheet`, `SideSheet`, `Banner`, `ConfirmDialog`, `ProgressRing`.
  - **Biểu đồ & Đồ họa**: `Chart(ChartType.LINE | BAR | PIE | DONUT | AREA, ...)`, `Sparkline`, `Gauge`, `Canvas`. Trục giá trị tự co theo dữ liệu, kể cả số âm. Truyền `max` cho `Chart` để nâng trần của trục; bỏ trống hoặc `0.0` là tự động. Riêng `Gauge` dùng `max = 100.0` khi không khai báo.
  - **Sửa ô trong `DataGrid`**: `editable = true` cho sửa mọi cột; dùng `GridColumn("Tên", editable = false)` để khóa một cột. `onCellEdit` nhận JSON `{"row", "col", "value"}` khi nhấn Enter hoặc rời ô.
  - **Đóng bằng bàn phím & chạm ngoài**: phím Escape gọi `onClose` của `Modal`, `Drawer`, `BottomSheet`, `SideSheet` và `onCancel` của `ConfirmDialog`. Chạm vùng nền mờ bên ngoài cũng gọi `onClose` với `Drawer`, `BottomSheet` và `SideSheet`. App phải đổi biến trạng thái trong callback này thì hộp thoại mới đóng.
  - **Hiển thị trên màn hình hẹp (`< 620px`)**: `Grid` từ 3–6 cột tự thu về 2 cột; `Split` ngang xếp chồng dọc; `BottomNavigation` và thanh điều hướng dưới của `AdaptiveScaffold` hiển thị `badge` (tối đa 5 mục ở thanh dưới của `AdaptiveScaffold`, toàn bộ mục nằm trong ngăn kéo menu); `BottomSheet`, `Snackbar` và chế độ chia sẻ toàn màn hình chừa vùng an toàn (`safe-area-inset`).

Với cây thư mục, dùng `Tree(nodes = OsFs.treeNodes(""))`. SDK đọc theo quyền của app, tối đa 4 cấp, 200 mục mỗi thư mục và tổng cộng 800 mục. Các mục vượt giới hạn không hiện trong cây.

### 4.3. Danh sách API cũ bị cấm (đã xóa khỏi Autolang)

Các hàm và overload dưới đây **sẽ báo lỗi biên dịch**, tuyệt đối không sinh ra:
- Toàn bộ hàm phẳng cũ: `os_state_*`, `os_data_*`, `os_fs_*`, `os_notify`, `os_log`, `os_schedule_*`, `os_time_*`, `os_db_*`, `os_net_*`, `os_env_*`, `os_json_escape`, `os_ui_*`.
- Toàn bộ builder UI cũ và hàm đọc sự kiện toàn cục: `ui_*`, `Clicked(...)`, `Changed(...)`, `RightClicked(...)`, `Resized()`, `ViewportWidth()`, `ViewportHeight()`, `Value()`, `EventNode()`, `EventType()`.
- Cách gọi hướng đối tượng kiểu cũ `os.fs.*`, `os.state.*`, `os.notify(...)` (chỉ dùng trong QuickJS `.js`, không dùng trong `.atl`).
- Mọi overload truyền chuỗi cho `tone`, `direction`, `kind`, `fit`, `mode` (ví dụ `tone = "ghost"` hoặc `Alert("warn", ...)`) và `Checkbox(label, 1)`.

---

## 5. Quy tắc bắt buộc cho `autolang-compiler` 0.0.41

Các quy tắc dưới đây đã kiểm chứng trên `autolang-compiler` 0.0.41 (NPM/WASM) và v0.0.9 (Golang).

1. **Dữ liệu JSON luôn đi qua lớp `@json`**, không tự ghép chuỗi JSON và không tự viết hàm escape:
   - Đọc: `Json.decodeFromString<T>(raw)`, `Json.decodeArrayFromString<T>(raw)`, hoặc gán `val item: T = json` khi đã có `Json`.
   - Ghi một đối tượng: `val json: Json = item`, rồi `json.toString()`. `Json.encodeToString(item)` báo `Ambiguous Call` với lớp `@json`.
   - Đọc và ghi tệp JSON trong AppData: `OsData.readJson<T>(path, fallback)` cho một đối tượng, `OsData.readJsonList<T>(path)` cho danh sách, `OsData.writeJson(path, value)` cho cả hai. Thiếu tệp hoặc tệp rỗng trả về fallback/danh sách rỗng. Tệp hỏng được chép sang `<path>.unreadable` rồi mới trả về fallback. Lỗi đọc tệp vẫn được ném ra để app không ghi đè dữ liệu còn tốt. Khi app phải báo cho người dùng biết tệp hỏng, dùng `readJsonOrThrow` / `readJsonListOrThrow`: thiếu tệp vẫn trả fallback, tệp hỏng thì ném lỗi.
   - Ghi một mảng: `val payload: String = Json.encodeToString(items)`, gán vào biến trước khi truyền cho hàm có overload như `OsData.writeText`.
   - Truyền thẳng đối tượng `@json` vào tham số kiểu `Json` được.
   - Mọi trường phải là `Int`, `Float`, `Bool`, `String`, `Json`, lớp `@json` khác, hoặc dạng nullable, `Array`, `Map<String, T>`, `Set` của các kiểu đó. Lớp generic không dùng được `@json`.
2. **Trường có thể vắng mặt phải khai báo `T?`**:
   - Thiếu trường `T?` thì nhận `null`. Thiếu trường không nullable thì ném lỗi nêu tên trường và lớp. Trường lạ bị bỏ qua.
   - Giá trị mặc định trong constructor **không** được áp dụng khi giải mã. Khi thêm trường mới vào dữ liệu đã lưu, khai báo `T?` rồi thay `null` ở nơi đọc.
3. **Dùng đối tượng giải mã trực tiếp**: `for (x in items)`, truyền `item.title` vào hàm hoặc widget và giữ đối tượng qua nhiều lượt render đều an toàn. Không sao chép từng trường bằng `+ ""`.
4. **`OsDb` bọc dữ liệu trong `value`**: `get` trả `{ id, value, createdAt, updatedAt }`, `list` trả mảng các bản ghi đó, `query` trả `{ items, total, offset, limit, hasMore }`. Khai báo lớp bọc, ví dụ `@json class NoteRecord(val id: String, val value: Note)`, rồi đọc `record.value`. Mỗi bộ sưu tập tối đa 2000 bản ghi; app ghi liên tục phải tự xóa bản ghi cũ. `sortBy` nhận `id`, `createdAt`, `updatedAt` hoặc tên trường trong `value`; bản ghi thiếu trường xếp cuối. `update` chỉ gộp vào giá trị là đối tượng, giá trị khác ném lỗi và cần `put`. Tệp bộ sưu tập bị hỏng được chép sang `db/<collection>.json.unreadable` trước lần ghi kế tiếp.
5. **Thao tác ký tự bằng `Char`, không so sánh `String > String`**:
   - Dùng `s[i]` trả về `Char`, so sánh với `'0'`, `'9'`, `'#'`, `' '` hoặc chuyển số bằng `(ch - '0')`.
   - Không so sánh bất đẳng thức `>` / `<` giữa hai `String`.
6. **Cấu trúc `when` và biểu thức điều kiện**:
   - Biểu thức `when` trả về giá trị **bắt buộc** có nhánh `else`.
   - Nhánh kiểm tra phức hợp trong `when` (có `&&`) cần bọc trong ngoặc đơn `(...)` hoặc tách rõ bằng `when { cond -> ... }`.
   - Không đặt `?.` lên biến đã được kiểm tra khác `null` (`smart cast` sẽ phát cảnh báo trình biên dịch).
7. **Đóng đủ ngoặc**: lỗi `UNCLOSED_BRACKET` chỉ đúng dấu mở chưa được đóng. Sửa lỗi này trước, vì các lỗi khác trong tệp có thể do nó gây ra.
8. **Khuyến nghị dùng `OsFs.treeNodes("")` cho cây thư mục**:
   - Lỗi hỏng chuỗi con khi kết hợp DTO đệ quy và `String[]` trên `0.0.32` đã được khắc phục ở `0.0.34` (`node scripts/check-autolang-native-strings.mjs`).
   - Tuy vậy, để dựng cây thư mục cho `Tree`, nên ưu tiên `OsFs.treeNodes("")` vì SDK dựng sẵn node giới hạn an toàn bằng Widget Handle, giảm cấp phát trong WASM.
9. **Khai báo biến bằng `var` hoặc `val`**: gán cho một tên chưa khai báo sẽ tạo biến mới, nên gõ sai tên vẫn biên dịch được. Bước kiểm mã cảnh báo `UNDECLARED_ASSIGNMENT` tại đó; sửa lại tên, hoặc viết `var ten = ...` nếu muốn có biến mới.
10. **Ngôn ngữ & thư viện chuẩn (đối chiếu `AutolangC/docs`)**:
    - So sánh thứ tự `String` dùng `a.compareTo(b) < 0` (hoặc `ignoreCase = true`); không dùng `<`, `<=`, `>`, `>=` trực tiếp trên hai `String`.
    - `assert(found != null)` **không** thực hiện smart cast; hãy dùng `if (found != null)` hoặc `found?.prop`.
    - Tạo chuỗi nhiều đoạn nên dùng `StringBuilder` / `buildString { |sb| ... }`; tạo tập hợp dùng `buildList`, `buildMap`, `buildSet`.
    - Chuỗi thô `"""..."""` hỗ trợ nhiều dòng và nội suy `$name` / `${expr}`; `$` ở cuối không kèm định danh hợp lệ được giữ nguyên.
    - Hàm bậc cao chuẩn: `map`, `filter`, `any`, `all`, `none`, `count`, `contains`, `forEach` (cả `Array`, `Map`, `Set`); `first`, `firstOrNull`, `sorted`, `distinct`, `groupBy`, `sum`, `sumOf`, `min`, `max`, `joinToString` (`Array`, `Set`); `reduce`, `fold`, `find`, `findIndex`, `sortedBy`, `reversed`, `associate` (`Array`).
    - Lambda cốt lõi Autolang dùng cú pháp `{ |param: Type| expr }`; hàm `std/date` dùng giờ cục bộ (`localtime_s`/`localtime_r`), chưa hỗ trợ múi giờ riêng; chưa có `Duration`, `interface`, `abstract class`, `data class`, `fun` lồng trong `fun`, hay `Iterator` tùy chỉnh cho lớp người dùng.
    - `@import` gộp biểu tượng vào bảng toàn cục (chưa có namespace riêng); tránh đặt trùng tên hàm/biến toàn cục giữa các tệp.
    - Cột trong chẩn đoán (`line`, `col`, `endCol` exclusive) tính theo **Unicode code point**; IDE cần quy đổi sang UTF-16 khi dòng có emoji ngoài BMP.
11. **Tính năng mới trên `autolang-compiler` `0.0.41` (`src/runtime/worker/engine/autolang/compiler-compat.ts`)**:
    - WebOS đã cài `autolang-compiler@0.0.41` và `github.com/hoansdz/autolang-compiler v0.0.9`, tích hợp sẵn:
      - `getStructuredDiagnostics()` (mã `AL_*`, `range`, `suggestions`, `relatedInformation`), `getExecutionReport()` (phân loại lỗi giới hạn `opcode_limit_exceeded`, `memory_limit_exceeded`, `execution_timeout`, `native_call_limit_exceeded`, `cancelled`), `takeOutput()`, `requestCancel()`.
      - `disposeAnalysis(analysisId)` dùng `AAnalysisResult.id` để giải phóng đúng snapshot; `lintAnalysis(analysisId)` / `lint()` (`AL_LINT_*`), `getCodeActionsAnalysis()` / `getCodeActions()`, `format()` / `formatRange()` (trả về `string`, idempotent).
      - `analyzeDependencies()` / `getDependencies()`, `getRequiredCapabilities()`, `getSideEffects()`, `exportApiSchema()` / `exportApiMarkdown()` / `exportCompactSchema()`, `dryRun()`, `compileProgram()` (`runValue`, `callValue`, `runBatch`, `runBatchAsync`, `runBatchColumns`).
    - Lưu ý bản `0.0.41`: gói tách riêng `dist/autolang.wasm` (~7.9 MB) thay vì nhúng base64; `format()` trả `string`; đã khắc phục lỗi `Bool` biến thành `Null@0x437a8`, `AL_LINT_VARIABLE_SHADOWING` báo sai/lặp, `import("node:fs/promises")` tĩnh trong bản đóng gói, tên mã lỗi `AErrorCode` và `takeOutput()` với `println`.

---

- **Không trộn `indexOf`/`lastIndexOf` với `substring`/`s[i]` trên chữ ngoài ASCII**: hai hàm đầu trả vị trí theo byte UTF-8, còn `substring`, `s[i]` và `length()` tính theo ký tự. Với tiếng Việt, `“ ”` hay `–`, vị trí bị lệch: cắt sai chuỗi, thậm chí lặp vô hạn trong `while`. Dùng `split`, `replace` (thay mọi chỗ khớp), `contains`, `startsWith`, `endsWith`. Chỉ dùng `indexOf` khi chắc chắn chuỗi là ASCII.

## 6. Quy trình kiểm tra & Giao tiếp công cụ (MCP / HTTP / CLI)

### 6.1. Điểm kiểm tra biên dịch HTTP trong WebOS (`/api/autolang/compile-all`)

Route Handler đặt tại `src/app/api/autolang/compile-all/route.ts` cho phép MCP server, công cụ tự động hoặc Agent gọi HTTP trực tiếp để biên dịch kiểm tra mã Autolang thật:

- **`GET /api/autolang/compile-all`**:
  Biên dịch toàn bộ ứng dụng Autolang tích hợp sẵn (Studio templates, gói trong `public/apps/*`, tệp mẫu `Projects/hello.atl`, mẫu tạo từ Terminal, và toàn bộ ví dụ `Application` trong tài liệu).
  - HTTP `200` khi tất cả sạch 100% (`errorCount: 0` và `warningCount: 0`).
  - HTTP `422` nếu có ít nhất một mục gặp lỗi hoặc cảnh báo.
- **`GET /api/autolang/compile-all?app=<id>`**:
  Biên dịch đúng một mục theo `id` hoặc `appId` (ví dụ `?app=notepad-pro`, `?app=note`, `?app=public/mock-api-tester`). Trả HTTP `404` nếu không tồn tại.
- **`POST /api/autolang/compile-all`**:
  Gửi JSON `{ "id": "ten-app", "entryFile": "main.atl", "files": { "main.atl": "...", "lib/helper.atl": "..." } }` để biên dịch kiểm tra dự án bất kỳ (giới hạn tối đa 40 tệp, tổng 512 KB).
  - Phản hồi chuẩn gồm `{ ok, total, passed, failed, durationMs, results: [{ id, ok, errorCount, warningCount, diagnostics: [{ severity, file, line, column, message }] }] }`.
  - HTTP `200` khi sạch lỗi và cảnh báo; HTTP `422` khi có lỗi biên dịch kèm chi tiết dòng/cột; HTTP `400` khi payload sai định dạng hoặc vượt giới hạn.

### 6.2. Lệnh kiểm tra dòng lệnh

- `npm run test:autolang`: chạy toàn bộ bộ kiểm thử chuyên biệt cho Autolang (biên dịch mọi mẫu, gọi `/api/autolang/compile-all`, chạy thực tế GUI/Terminal kèm kiểm tra schema giao diện).
- `npm run typecheck`: kiểm tra kiểu TypeScript toàn dự án (`tsc --noEmit`).
- `npm test`: chạy toàn bộ bộ kiểm thử tự động của hệ thống.

### 6.3. Quy trình chuẩn dành cho Agent khi sửa hoặc tạo ứng dụng `.atl`

1. Kiểm tra mục tiêu: GUI (`Application`), CLI (`TerminalApplication`), hay Hybrid; xác định quyền cần thiết cho `manifest.json`.
2. Soạn mã chỉ dùng dịch vụ tĩnh `Os*`, enum chuẩn (`Tone`, `ButtonTone`, `SplitDirection`, `TreeNodeKind`, `ImageFit`, `FilePickerMode`), kiểu `Bool`, và tuân thủ đầy đủ các quy tắc `autolang-compiler` 0.0.41 ở mục 5.
3. Gửi mã qua `POST /api/autolang/compile-all` (hoặc `GET /api/autolang/compile-all` nếu sửa app có sẵn) để xác nhận `errorCount == 0` và `warningCount == 0`.
4. Chạy `npm run test:autolang` và `npm run typecheck` để xác nhận không chỉ biên dịch sạch mà còn dựng schema giao diện hợp lệ khi chạy thực tế.

### 6.4. Kết nối trực tiếp qua MCP Server (`webos-autolang-mcp`)

WebOS cung cấp sẵn **MCP Server** theo chuẩn JSON-RPC 2.0 tại `src/app/api/mcp/route.ts` (`/api/mcp`) cùng cầu nối dòng lệnh `scripts/webos-mcp.mjs`:

Chạy server từ thư mục gốc repo với Node 24 và ổ đĩa cho phép ghi. Worker nạp trực tiếp tệp TypeScript trong `src` bằng Node. Mỗi lần compile hoặc preview có giới hạn 30 giây, tối đa 4 worker mỗi tiến trình.

Cấu hình các biến sau trong `.env.local` rồi khởi động lại WebOS. Chỉ đặt biến cho quyền cần cấp. Dùng token ngẫu nhiên khác nhau, tạo bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Không commit token.

| Biến server | Quyền cộng dồn |
|---|---|
| WEBOS_MCP_READ_TOKEN | Đọc tài liệu và app |
| WEBOS_MCP_PREVIEW_TOKEN | Thêm compile và preview |
| WEBOS_MCP_WRITE_TOKEN | Thêm tạo mới |
| WEBOS_MCP_OVERWRITE_TOKEN | Thêm thay thế app do MCP phiên bản này tạo |

Mọi POST cần header `Authorization: Bearer <token>`. Stdio lấy token từ biến môi trường `WEBOS_MCP_TOKEN` của client. GET chỉ công bố metadata. Mỗi POST tối đa 1 MiB và 8 lệnh, mỗi mức quyền tối đa 120 lệnh/phút trên một tiến trình. Dùng HTTPS khi kết nối từ xa.

Để cập nhật, gọi `read_autolang_app` với id `public/<id>`, sau đó gọi `create_autolang_app` với id gốc, `overwrite: true`, `expectedRevision` bằng `revision` vừa đọc và toàn bộ file cùng cấu hình cần giữ. Nếu xung đột, đọc lại và đối chiếu thay đổi. Module dùng đường dẫn như `lib/helper.atl`, mỗi phần tên chỉ gồm chữ ASCII, số, gạch dưới và gạch ngang. Server tự tạo danh sách `modules` trong manifest.

- **Kết nối HTTP trực tiếp**: `POST http://localhost:3000/api/mcp` (hoặc `GET http://localhost:3000/api/mcp` để xem danh sách công cụ).
- **Kết nối Stdio (cho client MCP dùng lệnh cục bộ)**:

```json
{
  "mcpServers": {
    "webos-autolang": {
      "command": "node",
      "args": ["D:/code/webos/scripts/webos-mcp.mjs"],
      "env": {
        "WEBOS_MCP_URL": "http://localhost:3000/api/mcp"
      }
    }
  }
}
```

- **Resources sẵn có**:
  - `webos://docs/autolang-guide`: toàn bộ nội dung hướng dẫn này.
  - `webos://sdk/autolang-api`: khai báo chính thức của `os_sdk` và `app_framework`.
- **Tools sẵn có**:
  - Nhóm tạo, đọc và biên dịch (6):
    - `get_autolang_guide`: tra cứu hướng dẫn (có lọc `query`).
    - `list_autolang_apps`: liệt kê mọi ứng dụng Autolang trong Studio và `public/apps`.
    - `read_autolang_app`: đọc `manifest.json`, mã nguồn `.atl` và mã phiên bản (`revision`) hiện tại theo `id`.
    - `compile_autolang`: biên dịch kiểm lỗi mã dự án gửi lên hoặc ứng dụng tích hợp sẵn. Thêm `partial: true` cùng `files` để kiểm mã đang viết dở: ngoặc hay chuỗi chưa đóng không bị tính là lỗi. Luôn chạy lại không có `partial` khi viết xong. Không dùng cho tệp trong `schedule/`.
    - `run_autolang_preview`: chạy thử thực tế trong sandbox RAM kèm mô phỏng sự kiện UI hoặc tham số CLI, kiểm tra schema giao diện và lịch hàng đợi (`scheduledTasks`).
    - `create_autolang_app`: kiểm tra manifest, biên dịch sạch, chạy thử schema (và kịch bản `steps` nếu truyền vào), gán chủ sở hữu là quản trị viên rồi ghi gói vào `public/apps/<id>/` (cần `expectedRevision` khi `overwrite: true`).
  - Nhóm MCP Runtime Inspector & kiểm thử hành vi (8):
    - `launch_app`: khởi chạy ứng dụng Autolang trong tiến trình cô lập và trả về `sessionId`.
    - `inspect_ui`, `interact_ui`, `assert_ui`: đọc cây UI hiện tại, thao tác (`click`, `change`, `contextmenu`, `restart`) và kiểm tra widget mong đợi.
    - `get_runtime_logs`, `get_app_metrics`, `close_app`: đọc log runtime, đo thời gian/bộ nhớ và đóng phiên kiểm tra.
    - `run_app_tests`: chạy chuỗi 1–50 bước thao tác kèm `assert_ui` / `assert_file` trên hệ thống tệp ảo thật.
    - `click` và `change` dùng được với mọi widget có sự kiện tương ứng, kể cả nút trong chân `Modal`, `Tooltip` và nút đóng, xác nhận, hủy của hộp thoại. Ô nằm trong `FormField` tìm được theo nhãn của `FormField`.
    - Hộp thoại, drawer và sheet đang đóng không có trong kết quả. Nội dung `Collapsible` và `Popover` luôn tìm được vì mở chúng không tạo sự kiện cho app.
    - `change` trên `Switch`, `Checkbox`, `ToggleButton` nhận `"1"`/`"0"` hoặc `"true"`/`"false"`. Danh sách nhiều giá trị dùng chuỗi JSON.
  - Nhóm quản lý phiên bản & danh mục (3):
    - `list_app_registry`: liệt kê danh mục ứng dụng (native, Studio template, gói `public/` và alias).
    - `list_app_versions`, `rollback_app`: xem lịch sử phiên bản và khôi phục bản ổn định trước đó của ứng dụng MCP.
  - Nhóm kiểm thử trình duyệt cục bộ (2, bật qua `WEBOS_BROWSER_TESTS=1` trên `scripts/webos-mcp.mjs`):
    - `capture_screenshot`, `run_browser_tests`: mở `/share/<appId>` trong Chromium độc lập, thao tác theo nhãn truy cập và chụp ảnh màn hình PNG.

---

## 7. Mẫu khởi đầu tối thiểu chuẩn hóa

### 7.1. Ứng dụng GUI tối giản dùng `rememberSaveable` và `Tone`

```kotlin
class DemoGuiApp extends Application {
    var count: Int = rememberSaveable("count", 0)

    constructor() { super() }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("Bộ đếm chuẩn"),
            Stat(label = "Hiện tại", value = this.count.toString(), tone = Tone.INFO),
            Row([
                Button(label = "Tăng +1", tone = ButtonTone.PRIMARY, modifier = Modifier(fill = 1), onClick = {
                    this.count = this.count + 1
                    Os.notify("Giá trị mới: " + this.count.toString())
                }),
                Button(label = "Đặt lại", tone = ButtonTone.GHOST, modifier = Modifier(fill = 1), onClick = {
                    this.count = 0
                })
            ], gap = 8)
        ])
    }
}
```

### 7.2. Lưu trữ mảng đối tượng an toàn với `std/json` và `OsData`

```kotlin
@import("std/json")

@json
class TodoItem(var id: String, var title: String, var done: Bool)

fun loadTodos(): Array<TodoItem> {
    return OsData.readJsonList<TodoItem>("todos.json")
}

fun saveTodos(items: Array<TodoItem>) {
    OsData.writeJson("todos.json", items)
}
```

### Kiểm tra app đã lưu

Vitest bỏ qua thư mục sao lưu `~/Apps/.history` và đọc cả `schedule/*.manifest.json` để sinh đúng chữ ký hàm Scheduler. Nếu tab WebOS đang chạy mã thu thập cũ, tải lại tab trước khi kiểm thử.

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

### Tự tải lại ứng dụng

Khi cập nhật bằng AI, sửa đúng dự án đang chạy. `~/Apps/<id>` được ưu tiên trước `public/apps/<id>`. Khi mở WebOS, app mẫu và app có gói public được ép lên bản mới nhất, kể cả khi đã sửa. Muốn giữ bản riêng thì dùng mã app khác. Nếu dự án cá nhân hỏng, kiểm tra manifest và entry trong App Studio.

Shell kiểm tra lại app GUI sandbox sau khi ghi file (gom thay đổi trong 500 ms), khi mở lại hoặc quay về tab, và mỗi 10 giây khi tab hiển thị. Khi manifest, mã chính hoặc module thay đổi, shell chờ Worker rảnh, cửa sổ đã lưu và hộp thoại đã đóng rồi thay Worker, giữ cửa sổ và file đang mở. App có bản nháp cần báo `OsWindow.setDirty(true)` và đặt lại `false` khi đã lưu. Dữ liệu đã lưu vẫn còn. Trạng thái chỉ giữ trong RAM sẽ khởi tạo lại. Lệnh CLI đọc bản mới ở lần chạy tiếp theo.


## 8. Chương trình nền Schedule (tùy chọn)

Dự án Autolang có thể khai báo thêm thư mục `schedule/` cho các tác vụ nền và `shared/` cho mã dùng chung:

- Mỗi tệp `schedule/<ten>.atl` là một điểm vào độc lập; `<ten>.manifest.json` là tệp tùy chọn khai báo `input`, `output`, `execution` (`maxTasks`, `maxConcurrent`, `timeoutSeconds`, `onDuplicate`, `onBusy`, `retry`), `result` (`enabled`, `retentionDays` tối đa 7 ngày) và `permissions`. Hỗ trợ đồng thời cú pháp rút gọn Autolang (`String`, `Int`, `Double`, `Bool`, `Array<T>`, `Object`) lẫn JSON Schema tiêu chuẩn.
- Manifest được phân tích bằng JSON AST có vị trí dòng/cột (không dùng regex) và phát chẩn đoán `SCH001`–`SCH012` (tham số bắt buộc sau mặc định, sai kiểu mặc định, định danh không hợp lệ, trùng tên hệ thống, vượt giới hạn, ngoài enum, kiểu không hỗ trợ, thiếu trường bắt buộc, mâu thuẫn khai báo, trùng thuộc tính JSON, manifest mồ côi, cấu hình execution/result sai).
- Target **client** có dịch vụ tĩnh `OsScheduler` (`list`, `get`, `cancel`, `restart`, `delete`, `enable`, `disable`, `getLogs`, `getHistory`, `getOutput`), `ScheduleTrigger` và API tự sinh theo **Builder Pattern** (yêu cầu `"scheduler": true` trong `permissions` của `manifest.json`, thiếu quyền sẽ ném `PERMISSION_DENIED`):
  - `Scheduler.<ten>(..., taskName: String = "none")` chỉ khởi tạo builder, **không** thực thi ngay.
  - Chuỗi cấu hình: `.every(seconds)`, `.cron(expression, timezone)`, `.delay(seconds)`, `.at(isoTime)`, `.autoDelete(bool)`, `.maxAge(seconds)`.
  - Thực thi kèm callback lambda tùy chọn: `.start { result -> ... }`, `.last { result -> ... }`, `.lastOrStart { result -> ... }`. Callback chỉ tra kết quả một lần ngay lúc gọi: nếu tác vụ chưa xong thì callback không chạy và không được gọi lại sau.
  - App có giao diện dùng `.startAsync(id)`, `.lastAsync(id)`, `.lastOrStartAsync(id)`; tên tác vụ đến ở `onAsyncResult`. Sau đó đọc `Scheduler.get<Lịch>(taskName)` để lấy kết quả.
  - `status`, `progress`, `message` của tác vụ là giá trị lúc lấy về. Gọi `getInfo()` để hỏi lại máy chủ (trả JSON).
  - Khi bỏ qua `taskName` hoặc truyền `"none"`, Go Server tự cấp tên `none1`, `none2`, ... và mặc định `autoDelete = true`. Tác vụ định kỳ không tự xóa sau mỗi lượt chạy.
  - `Scheduler.get<Ten>(taskName)` dùng để khôi phục tay cầm tác vụ hiện có.
  - Callback chỉ được gọi nếu đã có kết quả ngay lúc đó. Tác vụ vừa đưa vào hàng đợi thường chưa xong: `getOutput()` trả `null`, nên hãy đọc lại ở lần làm mới sau.
  - Thời gian chờ mạng của `Scheduler`, `OsScheduler` và `OsCloud` không tính vào `timeoutMs`, nhưng tối đa 60 giây cho mỗi lượt chạy.
- **Đọc thư mục `shared/` của app khác**: `OsCloud.readShared(appId, path): String`, `existsShared(appId, path): Bool`, `listShared(appId, path): String` (app có thêm bản `*Async`). Chỉ đọc, chỉ trong dữ liệu của chính người dùng, `path` phải bắt đầu bằng `shared/`. Khai báo quyền riêng: `"cloud": { "readShared": true }` trong `manifest.json`, hoặc `"cloud.readShared"` trong manifest của lịch. App muốn chia sẻ thì tự ghi vào `shared/` của mình; đừng để dữ liệu riêng tư ở đó. Ví dụ: Nhật ký ghi `shared/done/YYYY-MM/DD.txt`, Trợ lý đọc để tự tick.
- `OsCloud` giới hạn 20 MB mỗi tệp và 200 MB mỗi app (tệp và key-value), áp dụng cho cả app và script schedule. Vượt hạn mức, lệnh ghi ném lỗi `QUOTA_EXCEEDED`; ghi bản nhỏ hơn hoặc xóa vẫn chạy. Key-value cần migration Supabase 0008. Tên tệp được dùng dấu tiếng Việt và ký tự Unicode. Trong schedule, mọi lỗi `OsCloud` (mất kết nối kho, thiếu quyền, hết hạn mức) ném exception và dừng script nếu không có `try/catch`; `exists` chỉ trả `false` khi tệp thật sự không có. `exists` chỉ dùng cho tệp: với thư mục trên máy chủ nó luôn trả `false`, nên hãy gọi thẳng `list(thư mục)` (thư mục chưa có thì trả `[]`). `list` trả JSON mảng đối tượng `{name, path, isDir, size, updatedAt}`, không phải mảng chuỗi.
- Target **schedule** có `OsTask` (bao gồm `parentId()`, `rootId()`, `spawn(scriptName, inputJson, childKey)`, `wait(childId)`, `waitAll()`, `waitAny()`, `children()`, `result(childId)`, `cancelChild(childId)`, `retryChild(childId)`, `getCheckpoint()`, `setCheckpoint(data)`), `OsHttp` (yêu cầu quyền `network`, chặn SSRF, chỉ hỗ trợ `GET`/`HEAD`; `get`/`head`/`request` chỉ trả trạng thái, `getText(url, timeoutSeconds, followRedirects, maxBytes)` trả thêm `body` và `truncated`, chỉ nhận nội dung dạng văn bản, tối đa 256 KB, loại khác báo `UNSUPPORTED_CONTENT`), `OsCache` (quyền `cache`), `OsTemp` (quyền `temp`), `OsCloud` (quyền `cloud.read`/`cloud.write`), `getInput()` và `setOutput(...)` kèm module trong `shared/` và `schedule/libs/`; không có widget giao diện, `Modifier`, `Render`, `OsUi`, `OsWindow`, `Scheduler`, `OsScheduler`.
- Hỗ trợ khai báo tường minh `@import("os/cache")`, `@import("os/temp")`, `@import("os/cloud")`, `@import("os/http")` trong script nền để bộ thực thi chỉ đăng ký những SDK thực sự cần dùng (giữ tương thích ngược cho script cũ chưa ghi `@import`).
- `execution` trong `*.manifest.json` hỗ trợ thêm `recovery` (`restart` | `resume` | `manual` | `none`), `retryDelaySeconds`, `target` (`auto` | `edge` | `server` | `prefer-edge` | `prefer-server`), `workload` (`auto` | `io` | `cpu` | `memory` | `mixed`), `memoryMB`, `priority`, `misfirePolicy` (`skip` | `run-once` | `catch-up`), `maxCatchUp` và `childConcurrency`.
- Tên trường trong `input`/`output` và tên tệp lịch không được trùng từ khóa hoặc kiểu có sẵn của Autolang (`in`, `import`, `Int`, `String`, ...). Trường không bắt buộc và không có `default` nhận `null` khi bị bỏ trống, nên cần kiểm tra `null` trước khi dùng.
- **Cách viết chuẩn cho input và output**:
  - Khai báo `input`/`output` trong `<ten>.manifest.json`, kể cả `default`. App Studio sinh lớp `@json` từ đó, nên `val input = getInput()` trả về đối tượng có kiểu và máy chủ điền sẵn giá trị mặc định. Đọc thẳng `input.url`, không chép từng trường ra biến riêng và không giải mã lại.
  - Trả kết quả bằng tham số có tên: `setOutput(status = check.status, durationMs = check.durationMs)`. Nếu app và script dùng chung một lớp `@json` trong `shared/`, truyền thẳng đối tượng: `setOutput(CheckOutput(...))`.
  - Script không có manifest: `getInput()` trả `Json`, nhận bằng lớp của mình `val input: JobInput = getInput()`.
  - Phía app đọc `Scheduler.get<Ten>(taskName)?.getOutput()`; hàm này trả đối tượng có kiểu hoặc `null` khi chưa có kết quả.

```kotlin
val input = getInput()
val label = if (input.note == null) "không ghi chú" else "có ghi chú"
setOutput(id = input.id, label = label)
```

- Sau khi nâng cấp Scheduler Server, triển khai lại từ App Studio các lịch có `input` hoặc `output` để gửi kèm mã `getInput()`/`setOutput()`.
- **Chạy thử trước khi đăng**: mỗi lần Build hoặc triển khai, máy chủ chạy từng lịch một lần. Có lịch lỗi thì Build dừng và bản đang chạy được giữ nguyên. Đạt hết thì bản mới thay bản cũ cho mọi tác vụ đã đặt; không lưu bản cũ để quay lại.
  - `input` có trường bắt buộc thì phải khai báo dữ liệu chạy thử trong `<ten>.manifest.json`, cạnh `input`: `"test": { "input": { "url": "https://example.com" } }`. Thiếu hoặc sai kiểu báo `SCH013`.
  - Khi chạy thử, `OsCloud` và `OsCache` rỗng, mỗi lịch có 30 giây. Script phải tự xử lý trường hợp chưa có tệp (`OsCloud.exists`) thay vì ném lỗi. `OsHttp` gọi mạng thật.
- Dự án không có `schedule/` tiếp tục hoạt động bình thường.
- **Cho chương trình bên ngoài gọi lịch** (ví dụ game offline lưu dữ liệu): thêm `"export": { "rateLimitPerMinute": 30 }` vào `<ten>.manifest.json` (1–120, mặc định 30; cần `result.enabled` là `true`, sai báo `SCH012`).
  - Khai báo chưa mở link. Sau khi triển khai, chủ tài khoản chọn **Lấy link API** trong menu "..." của App Studio để mở, tắt, đổi khóa và gọi thử, hoặc quản lý tất cả trong **Lịch chạy → Link API**; không ghi khóa vào manifest hay mã nguồn.
  - Bên ngoài gửi `POST <link>` với `Authorization: Bearer <khóa>` và body là JSON `input`, nhận `{"output": ...}` hoặc `{"code", "error"}`. Lịch phải xong trong 30 giây, body tối đa 256 KB.
  - Khóa đặt trong game có thể bị lấy ra. Coi mọi `input` là không đáng tin: khai báo `input` chặt, giới hạn kích thước, không trả dữ liệu riêng của chủ tài khoản.
- Các tên thuộc tính cấp gốc `taskName`, `trigger`, `autoDelete`, `maxAgeSeconds` được dành riêng cho hệ thống.

---

## 9. Đóng gói & Phát hành lên App Store

- **Đóng gói một tệp sạch (`buildStoreArtifact`)**: tự động loại bỏ `schedule/**`, `tests/**`, mọi tệp `*.webos-project.json` và các đường dẫn trong `manifest.tests`; nén gọn mã nguồn bằng `compactProjectFiles()`; tính mã băm `integrity.sha256` và bỏ trường `tests` khỏi manifest phát hành trong tệp `<appId>.webos-project.json`.
- **Cổng phát hành `GET|POST /api/apps/publish`**: yêu cầu Bearer token (`WEBOS_PUBLISH_TOKEN`) hoặc phiên đăng nhập Supabase hợp lệ. Nhận `{ path, dryRun? }` (đọc dưới `WEBOS_PUBLISH_ROOT`, mặc định `public/apps`) hoặc `{ files, dryRun? }` (từ Local Terminal). Giới hạn body `2 MB`, tối đa `64` tệp.
  - Quy trình kiểm duyệt bắt buộc đạt 100% trước khi ghi: (1) kiểm tra manifest nghiêm ngặt, (2) kiểm tra tĩnh `validateProjectFiles`, (3) biên dịch sạch `0` lỗi và `0` cảnh báo với Autolang, (4) chạy thử giao diện `previewInWorker`, (5) chạy mọi kịch bản trong `manifest.tests` qua `run_app_tests`, (6) đóng gói qua `buildStoreArtifact`, (7) lưu bất biến tại `<WEBOS_STORE_DIR>/releases/<appId>/<version>/<appId>.webos-project.json` (từ chối ghi đè phiên bản đã phát hành bằng HTTP `409`).
- **Dòng lệnh**:
  - Local Terminal: `atl publish [appId|path] [--dry-run]`.
  - CLI ngoài trình duyệt: `webos publish` (gọi cùng API `/api/apps/publish`).
