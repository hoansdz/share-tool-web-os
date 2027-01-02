import { CLI_AUTOLANG } from "../terminal/examples";
export type AutolangDocBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "bullets"; items: readonly string[] }
  | { kind: "code"; language?: string; code: string }
  | { kind: "table"; columns: readonly string[]; rows: readonly (readonly string[])[] };

export interface AutolangDocSection {
  id: string;
  title: string;
  summary: string;
  blocks: readonly AutolangDocBlock[];
}

/**
 * Tài liệu Autolang hiển thị ngay trong App Studio. Nội dung là dữ liệu thuần
 * để test được trong môi trường Node và không phụ thuộc DOM.
 */
export const AUTOLANG_DOC_SECTIONS: readonly AutolangDocSection[] = [
  {
    id: "tong-quan",
    title: "Tổng quan",
    summary: "Autolang chạy trong Web Worker riêng, giao tiếp với OS qua các dịch vụ tĩnh Os* và UI khai báo.",
    blocks: [
      {
        kind: "paragraph",
        text: "Autolang là ngôn ngữ chạy trong Web Worker của WebOS (engine “autolang”). Ứng dụng chỉ mô tả giao diện bằng các builder khai báo dùng enum/Bool và gọi năng lực hệ thống qua các dịch vụ tĩnh Os* (OsFs, OsState, OsData, OsDb, ...). Mỗi lần render hoặc có sự kiện, chương trình chạy lại toàn bộ để sinh schema UI mới; renderer của OS tự so sánh và cập nhật DOM.",
      },
      {
        kind: "bullets",
        items: [
          "Engine khai báo trong manifest.json: “autolang” (entry thường là main.atl) hoặc “quickjs” (entry main.js).",
          "Autolang có sẵn lớp Application, các widget Compose-style như Column, Row, Title, Button, Input, TextArea, Tabs, Table…",
          "Mọi năng lực đi qua các lớp dịch vụ tĩnh Os* (trong Autolang) hoặc os.* (trong QuickJS); app không thấy DOM, không có fetch thật, không có localStorage.",
          "App Studio tạo dự án trong ~/Apps/<id>, lưu manifest.json cùng các tệp nguồn; app mặc định được seed sẵn và vẫn có thể xóa trong App Store.",
          "Giới hạn C5: chưa có TypeScript engine và trình quản lý phụ thuộc. Chỉ chạy engine autolang/quickjs có sẵn; gói typescript là devDependency và không được đưa vào runtime.",
        ],
      },
    ],
  },
  {
    id: "manifest",
    title: "Manifest & hỗ trợ điện thoại",
    summary: "Manifest là hợp đồng duy nhất OS tin tưởng: id, engine, quyền và supportsMobile. Phần còn lại có mặc định sẵn.",
    blocks: [
      {
        kind: "paragraph",
        text: "Manifest được kiểm tra bằng zod ở chế độ strict. Mọi trường không khai báo sẽ bị từ chối; hãy chỉ thêm quyền thật sự dùng và trường khác mặc định.",
      },
      {
        kind: "code",
        language: "json",
        code: `{
  "id": "my-app",
  "name": "Ứng dụng của tôi",
  "version": "1.0.0",
  "author": { "name": "Studio User" },
  "engine": "autolang",
  "entry": "main.atl",
  "description": "Mô tả ngắn hiển thị trong App Store",
  "icon": "notebook",
  "supportsMobile": true,
  "permissions": {
    "ui": true,
    "notifications": true,
    "fs": {
      "read": true,
      "write": true,
      "paths": ["Documents/**"]
    },
    "net": { "allowedOrigins": ["https://api.demo.local"] }
  }
}`,
      },
      {
        kind: "paragraph",
        text: "Hỗ trợ điện thoại phải được khai báo rõ ràng trong manifest. Thiếu trường supportsMobile hoặc đặt false đều được coi là không hỗ trợ điện thoại.",
      },
      {
        kind: "table",
        columns: ["Trường", "Ý nghĩa"],
        rows: [
          ["icon", "Biểu tượng của app: notebook, plug, folder, editor, terminal, store, settings, monitor, calculator, timer. Giá trị khác sẽ hiện notebook."],
          ["supportsMobile: true", "App hiển thị trong Launcher/App Store trên điện thoại và được phép mở."],
          ["supportsMobile: false hoặc thiếu", "Trên màn hình ≤ 767px app bị ẩn khỏi danh sách và nếu cố mở sẽ báo: “Ứng dụng <tên> không hỗ trợ điện thoại.” (Áp dụng cả với danh sách phát hành trên Kho ứng dụng khi đã lưu cờ trong index.)"],
          ["multiInstance: true", "Cho phép mở nhiều cửa sổ của cùng app. Mặc định mỗi app một cửa sổ."],
          ["autoStart: true", "Mở app cùng WebOS. Người dùng bật hoặc tắt được trong Cài đặt → Ứng dụng → Mở cùng WebOS, và lựa chọn đó được ưu tiên. Tối đa 8 app; app dòng lệnh không tự mở."],
          ["ui, modules", "Không cần khai báo. WebOS tự chọn cỡ cửa sổ và nhớ cỡ bạn đã kéo; trình biên dịch tìm module từ @import. Manifest cũ còn hai trường này vẫn chạy."],
          ["keepAlive: true", "Giữ chương trình sống giữa các sự kiện: gọi thẳng callback, mỗi sự kiện dựng giao diện một lần. Gọi OsUi.skipRender() khi sự kiện không đổi gì trên màn hình để bỏ bước dựng lại. Trường var giữ giá trị, nhưng dữ liệu cần giữ vẫn phải dùng rememberSaveable vì app chạy lại từ giá trị đã lưu sau lỗi hoặc khi gần đầy bộ nhớ. Không cất Widget vào trường của app."],
          ["fileAssociations", "Khai báo phần mở rộng và vai trò editor/viewer để mở tệp từ Files hoặc Open With."],
          ["backgroundServices", "Khai báo tối đa 8 dịch vụ nền (id, name, entry, mode: 'once' | 'interval', intervalMinutes?, enabledByDefault?) chạy sau khi đồng bộ khởi động xong và chờ ổn định 3 giây; người dùng bật/tắt được trong Cài đặt → Ứng dụng. Hỗ trợ đường dẫn tương đối ./ cho entry, modules, tests và backgroundServices[].entry (vẫn chặn '..' và '/' đầu/cuối)."],
          ["tests", "Tối đa 16 đường dẫn tệp .json tương đối (không chứa '..', không bắt đầu/kết thúc bằng '/') mô tả kịch bản kiểm thử bắt buộc đạt trước khi phát hành lên App Store; tự động loại bỏ khỏi manifest phát hành."],
          ["permissions", "ui, notifications, fs { read, write, paths }, net { allowedOrigins }, cloud { read, write, readShared }, ai, scheduler — quyền được kiểm tra trong Worker."],
          ["limits", "Chỉ thêm khi cần nhiều hơn mặc định. RAM tối đa, số opcode và timeout (ms) cho mỗi lần chạy; watchdog ở main thread sẽ dừng Worker khi vượt."],
        ],
      },
      {
        kind: "paragraph",
        text: "Khi tạo app từ template trong App Studio, supportsMobile mặc định là true và được ghi rõ vào manifest.json. Có thể bỏ chọn “Hỗ trợ giao diện điện thoại” hoặc sửa manifest.json sau khi tạo.",
      },
    ],
  },
  {
    id: "du-an",
    title: "Cấu trúc dự án & mô-đun",
    summary: "Mỗi app là một thư mục trong ~/Apps/<id> với manifest.json và tệp entry; có thể tách mô-đun.",
    blocks: [
      {
        kind: "code",
        language: "text",
        code: `~/Apps/<id>/
  manifest.json          # id, engine, entry, quyền, giới hạn, supportsMobile
  main.atl               # entry Autolang (hoặc main.js cho QuickJS)
  lib/
    codec.atl            # mô-đun Autolang dùng @import("lib/codec")
  data/
    seed.json            # có thể đọc bằng os.fs nếu có quyền`},
      {
        kind: "paragraph",
        text: "Mô-đun Autolang là các tệp .atl đặt trong dự án. Khai báo @import(\"lib/codec\") ở đầu tệp để nạp thư viện trước khi entry chạy. Đường dẫn import tương đối so với thư mục dự án và bỏ đuôi .atl; App Studio kiểm tra vòng lặp/khai báo khi xuất gói.",
      },
      {
        kind: "code",
        language: "autolang",
        code: `@import("lib/codec")

// Gọi hàm trong lib/codec.atl
val escaped = escField("dòng 1")`,
      },
      {
        kind: "bullets",
        items: [
          "Với engine quickjs, tệp phụ được nạp bằng require(\"./lib/view\") hoặc require(\"./data/meta.json\") và không dùng Node API.",
          "App Studio giới hạn tệp nguồn tối đa 2 MB mỗi tệp, 64 tệp và 8 MB tổng khi xuất/nhập gói *.webos-project.json.",
          "Mọi đường dẫn thao tác trong Studio phải nằm trong thư mục ~; xuất gói không chấp nhận đường dẫn tuyệt đối hay “..”.",
          "Dữ liệu người dùng của app nên đặt trong AppData (os.data) hoặc FS ~/ theo quyền fs đã khai báo, tránh ghi vào thư mục mã nguồn trừ khi đang phát triển.",
        ],
      },
    ],
  },
  {
    id: "vong-doi",
    title: "Vòng đời Application",
    summary: "Khởi tạo onEvent/onResize/onCreate/onBuild; mỗi lần chạy đều trả về một cây Widget mới.",
    blocks: [
      {
        kind: "paragraph",
        text: "Khi tệp entry định nghĩa class extends Application, engine tự tạo runner. Ứng dụng chỉ cần cài các hàm vòng đời; không cần gọi Render thủ công. Nếu tệp đã tự gọi Render hoặc tự khởi tạo app, runner sẽ không chèn thêm.",
      },
      {
        kind: "paragraph",
        text: "Class kế thừa Application bắt buộc khai báo constructor() và gọi super() ở đầu, kể cả khi không có state cần khôi phục. Cả chương trình chạy lại ở mỗi sự kiện, nên constructor() cũng chạy lại ở mỗi lần bấm. Chỉ đọc OsState hoặc OsData ở đó; gọi mạng thì đặt trong onCreate(), nếu không Build sẽ cảnh báo NETWORK_IN_CONSTRUCTOR.",
      },
      {
        kind: "table",
        columns: ["Hàm", "Khi nào chạy", "Dùng để"],
        rows: [
          ["onCreate()", "Lần chạy đầu tiên, chưa có sự kiện", "Khôi phục state ban đầu, chuẩn bị dữ liệu."],
          ["onBuild(): Widget", "Mỗi lần chạy và sau mỗi sự kiện", "Đọc state/dữ liệu rồi trả cây giao diện mới."],
          ["onEvent(type, nodeId, value)", "Trước onBuild khi có sự kiện", "Xử lý thủ công nếu không dùng callback trực tiếp."],
          ["onAsyncResult(id: String, result: AsyncResult)", "Khi lệnh *Async có trả lời", "Nhận result.ok, result.text, result.error, result.code theo mã yêu cầu đã gửi."],
          ["onOpenFile(path: String)", "Khi mở tệp", "Khai báo fileAssociations và permissions.fs.read trong manifest để nhận tệp từ mục Mở bằng."],
          ["onFileChanged(path: String)", "Khi tệp thay đổi", "So sánh với bản đang sửa trước khi tải lại."],
          ["onFocus() / onBlur()", "Khi cửa sổ nhận hoặc mất tiêu điểm", "Cập nhật trạng thái hiển thị."],
          ["onClose()", "Khi đóng cửa sổ", "Dọn dẹp tài nguyên. Dùng OsWindow.setDirty(true) khi có thay đổi và setDirty(false) sau khi lưu để shell biết khi nào cần hỏi trước khi đóng."],
          ["onResize(width, height)", "Khi sự kiện resize từ khung cửa sổ", "Điều chỉnh bố cục theo kích thước."],
        ],
      },
      {
        kind: "code",
        language: "autolang",
        code: `@import("os/fs")

class MyApp extends Application {
    var count: Int = 0

    constructor() {
        super()
        val saved = OsState.get("count")
        if (saved != "") { this.count = saved.toInt() }
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("Đếm"),
            Stat(label = "Hiện tại", value = this.count.toString(), tone = Tone.INFO),
            Button(
                label = "+1",
                modifier = Modifier(fill = 1),
                onClick = {
                    this.count = this.count + 1
                    OsState.set("count", this.count.toString())
                }
            )
        ])
    }
}`,
      },
      {
        kind: "paragraph",
        text: "State của instance được giữ bằng OsState giữa các lần chạy. Dữ liệu bền vững theo app/người dùng nên đặt trong OsData, OsDb hoặc OsFs tùy nhu cầu.",
      },
    ],
  },
  {
    id: "goi-mang-nen",
    title: "Gọi mạng ở nền và trạng thái tải",
    summary: "Dùng bản *Async của OsCloud, OsScheduler, OsAi để app không đứng khi chờ mạng.",
    blocks: [
      {
        kind: "paragraph",
        text: "OsCloud, OsScheduler, OsAi và Scheduler.<lịch>(...).start(...) dừng cả app cho tới khi có trả lời. Trong app có giao diện, dùng bản *Async: cùng tên, cùng tham số, thêm requestId ở đầu. Lệnh trả về ngay, giao diện vẽ ngay, kết quả đến ở onAsyncResult. Với lịch của app, dùng Scheduler.<lịch>(...).startAsync(requestId), lastAsync(requestId) hoặc lastOrStartAsync(requestId). Callback của start/last/lastOrStart chỉ tra kết quả một lần ngay lúc gọi; tác vụ chưa xong thì callback không chạy. Gọi getInfo() trên tác vụ để hỏi lại trạng thái mới nhất.",
      },
      {
        kind: "code",
        language: "autolang",
        code: `@import("os/cloud")

class NotesApp extends Application {
    var loading: Bool = rememberSaveable("loading", false)
    var text: String = rememberSaveable("text", "")
    var error: String = rememberSaveable("error", "")

    constructor() { super() }

    @override
    fun onCreate() {
        this.loading = true
        this.error = ""
        OsCloud.readTextAsync("load", "notes.txt")
    }

    @override
    fun onAsyncResult(id: String, result: AsyncResult) {
        if (id == "load") {
            this.loading = false
            if (result.ok) { this.text = result.text } else { this.error = result.error }
        }
    }

    @override
    fun onBuild(): Widget {
        if (this.error != "") { return Alert(tone = Tone.ERROR, title = "Không tải được", message = this.error) }
        if (this.loading && this.text == "") { return Skeleton(lines = 4) }
        return Text(this.text)
    }
}`,
      },
      {
        kind: "bullets",
        items: [
          "Chỉ vẽ Skeleton khi mở lần đầu và chưa có dữ liệu nào. Khi quay lại, hiện ngay dữ liệu đã lưu rồi tải lại ở nền. Skeleton, Spinner và LoadingOverlay chỉ hiện sau khoảng 0,2 giây nên tải nhanh không bị nháy.",
          "Khi lưu hoặc hỏi AI, chỉ báo đang chạy ở nút (loading = true) hoặc vùng kết quả; phần còn lại vẫn dùng được.",
          "Callback không giữ được tới lúc có trả lời. Đưa ngữ cảnh vào requestId, ví dụ \"day:2026-05-01\", rồi so với ngày đang mở khi kết quả đến.",
          "Gọi lại cùng requestId: lệnh giống hệt đang chạy thì bỏ qua, lệnh đọc hoặc AI khác thì thay lệnh cũ. Lệnh ghi luôn chạy xong và luôn báo kết quả.",
          'OsIntent.editText("write", text, "Tiêu đề", 100) mở Editor và trả văn bản về onAsyncResult("write", result). Mã lỗi: CANCELLED (người dùng huỷ), NO_HANDLER, BUSY, INVALID, UNSUPPORTED, FAILED. minWords chỉ để hiển thị. Ứng dụng nhận yêu cầu khai báo intents trong manifest, đọc OsIntent.request() rồi gọi OsIntent.finish(text) hoặc OsIntent.cancel().',
          "OsAsync.isPending(id) cho biết lệnh còn chạy; OsAsync.cancel(id) bỏ kết quả. Tối đa 32 lệnh cùng lúc.",
          "Tệp trong schedule/ không có giao diện nên dùng bản thường.",
        ],
      },
    ],
  },
  {
    id: "cu-phap",
    title: "Cú pháp Autolang",
    summary: "Biến val/var, hàm fun, class, kiểu cơ bản, điều kiện, vòng lặp, chuỗi và named arguments.",
    blocks: [
      {
        kind: "bullets",
        items: [
          "Khai báo hằng bằng val, biến bằng var và nên ghi rõ kiểu: var count: Int = 0, var title: String = \"\", var items: String[] = [].",
          "Hàm viết bằng fun tenHam(thamSo: Kieu): KieuTraVe { ... }. Có thể dùng typealias Widget = String cho giao diện.",
          "Class dùng class Ten extends Application hoặc class dữ liệu thường với var/constructor; kế thừa hàm vòng đời bằng @override.",
          "If/else, while, for dùng cú pháp quen thuộc; biểu thức điều kiện có thể gán: val x = if (ok) 1 else 0.",
          "Named arguments rất hữu ích cho widget nhiều tham số: Button(label = \"Lưu\", tone = ButtonTone.PRIMARY, onClick = { ... }).",
          "Nối chuỗi bằng +; với JSON hãy dùng @import(\"std/json\") với Json.encodeToString và Json.decodeArrayFromString<T>.",
          "Lambda truyền vào builder không cần khai báo kiểu nếu suy luận được; ví dụ onClick = { ... } hoặc onChange = { next -> ... }.",
        ],
      },
      {
        kind: "code",
        language: "autolang",
        code: `fun nhietDo(celsius: Double): String {
    val f = celsius * 9.0 / 5.0 + 32.0
    return f.toString() + "°F"
}

fun nhanVien(ten: String = "Ẩn danh"): String {
    return "Xin chào " + ten
}

class Profile {
    var name: String = ""
    var age: Int = 0
    var tags: String[] = []
}`,
      },
      {
        kind: "bullets",
        items: [
          "Ưu tiên builder UI thay vì tự ghép chuỗi JSON. Với chuỗi người dùng nhập, builder đã JSON-escape nên không cần xử lý thủ công.",
          "Chữ trong chuỗi Autolang hỗ trợ escape \\n, \\\", \\\\; nếu cần so khớp nhiều dòng hãy tách bằng split(\"\\n\").",
          "Ngôn ngữ không có truy cập DOM, fetch, localStorage, std/file hoặc std/http; ứng dụng gọi dịch vụ Os* theo quyền trong manifest.",
        ],
      },
    ],
  },
  {
    id: "giao-dien",
    title: "Giao diện Compose-style",
    summary: "Widget dùng callback trực tiếp. Để đọc sự kiện thủ công, dùng OsUi.clicked(id) hoặc OsUi.changed(id).",
    blocks: [
      {
        kind: "paragraph",
        text: "Mỗi widget là một hàm builder trả về handle/chuỗi JSON đã escape, đóng gói thành Widget (String). Truyền mảng widget con vào Row/Column/Card hoặc AdaptiveScaffold. Dùng enum Tone (INFO, WARN, ERROR) cho Badge/Stat/Alert/Os.notify; ButtonTone (PRIMARY, SECONDARY, GHOST, OUTLINE, DANGER, SUCCESS, LINK) và ButtonSize (SM, MD, LG) cho Button; SplitDirection, TreeNodeKind, ImageFit, FilePickerMode, Overflow, Cursor, ChartType cho các widget tương ứng; và Theme.* cho màu ngữ nghĩa tự thích ứng sáng/tối.",
      },
      {
        kind: "code",
        language: "autolang",
        code: `@import("ui/navigation")

class DemoApp extends Application {
    var text: String = ""
    var tab: String = "tab.edit"

    constructor() {
        super()
        this.text = OsState.get("text")
    }

    @override
    fun onBuild(): Widget {
        val body = Input(
            label = "Ghi chú",
            value = this.text,
            placeholder = "Nhập nội dung...",
            onChange = { next ->
                this.text = next
                OsState.set("text", next)
            }
        )

        return Column([
            Title("Demo"),
            Muted("Giao diện khai báo, không viết JSON tay"),
            Tabs(
                tabs = [
                    Tab(id = "tab.edit", label = "Sửa"),
                    Tab(id = "tab.preview", label = "Xem")
                ],
                active = this.tab,
                content = if (this.tab == "tab.edit") body else Code(this.text),
                onSelect = { next -> this.tab = next }
            ),
            Row([
                Button(label = "Thông báo", modifier = Modifier(fill = 1), onClick = {
                    Os.notify("Xin chào từ Autolang")
                }),
                Button(label = "Xóa", tone = ButtonTone.GHOST, modifier = Modifier(fill = 1), onClick = {
                    this.text = ""
                })
            ], gap = 8)
        ])
    }
}`,
      },
      {
        kind: "table",
        columns: ["Loại", "Module", "Thành phần chính"],
        rows: [
          ["Mặc định (tự nạp)", "app/core, ui/basic, ui/layout, ui/input, os/core, os/storage, os/intent, os/time, os/theme, os/async, os/scheduler", "Application, Widget, Text/Title/Button/Badge/Icon, Row/Column/Grid/Card/Scaffold/Modifier, Input/TextArea/Checkbox/Switch/Select, Os/OsUi/OsState/OsWindow/OsApp, OsData/OsPreferences, OsIntent, OsTime/OsTimer, OsTheme, OsAsync, OsScheduler"],
          ["UI chuyên dụng (@import)", "ui/navigation, ui/forms, ui/data, ui/overlay, ui/editor, ui/calendar, ui/chart, ui/canvas, ui/media", "Tabs/Sidebar/Breadcrumb/SegmentedControl, DatePicker/Slider/Form/SearchBar, Table/Tree/DataGrid/Kanban, Modal/Drawer/Popover, CodeEditor/Markdown, Calendar/Agenda/Timeline, Chart/Gauge, Canvas, Image/WebView"],
          ["Hệ thống & CLI (@import)", "os/fs, os/db, os/net, os/schedule, os/dialog, os/editor, os/clipboard, os/keyboard, os/env, app/terminal", "OsFs/OsPath/OsSearch/FilePicker, OsDb, OsNet, OsSchedule, OsDialog, OsEditor/OsFormat/OsText, OsClipboard, OsKeyboard, OsEnv/OsAuth, TerminalApplication"],
        ],
      },
      {
        kind: "paragraph",
        text: "Không hỗ trợ @import(\"app/all\") và không duy trì chế độ legacy. Import module không tự cấp quyền hệ thống: ứng dụng vẫn cần khai báo quyền trong manifest.json.",
      },
      {
        kind: "table",
        columns: ["Nhóm", "Widget chuẩn hóa trong Autolang"],
        rows: [
          ["Chữ", "Title(value, level = 1 | 2), Text, Muted"],
          ["Bố cục", "Row(noWrap, onClick), Column(onClick), Card(subtitle, onClick), Panel, Divider, Grid, Scroll (cao 100–900 px, không bọc cả màn hình vì khung app đã tự cuộn), Collapsible(defaultOpen: Bool), Split(ratio, SplitDirection, minFirstWidth, maxFirstWidth), Stack, Wrap, Center, Align, Box, Expanded, AspectRatio, ResponsiveLayout, AdaptiveScaffold(sidebarFooter, activeBar), Section, StickyHeader, Page"],
          ["Điều hướng", "NavigationItem, Sidebar, NavigationRail, BottomNavigation, Drawer, AppBar, MenuDefinition, MenuBar, SegmentedControl, BreadcrumbItem, Breadcrumb, Pagination, StepItem, Stepper, Tabs, Tab, Tree, TreeNode"],
          ["Hành động", "Button(ButtonTone, ButtonSize, disabled, loading, icon), Icon, IconButton, ButtonGroup, DropdownButton, SplitButton, FloatingActionButton, ToggleButton, Link, Chip(selected, onClick), ActionMenu, Tooltip. items của menu nhận chuỗi thường hoặc MenuItem(id = ...); onSelect của menu nhận chuỗi hoặc id đó"],
          ["Biểu mẫu & nhập liệu", "Input(required, disabled, error, helperText, maxLength, prefixIcon, suffixIcon), TextArea(error, helperText, disabled, readOnly, monospace, dark), Select, Checkbox, Switch, Slider, RadioGroup, DatePicker, TimePicker, NumberInput, PasswordInput, CodeEditor, FilePicker, Form, FormField, SearchBar(shortcut, onShortcut), Autocomplete, ComboBox, MultiSelect, TagInput, ColorPicker, DateRangePicker, Rating, FileDropZone, EditorAction, RichTextEditor(extraActions, trailingActions)"],
          ["Hiển thị dữ liệu", "Badge(Tone), Stat(Tone), Alert(Tone), Code, Items, ListItem(Tone), Progress, ProgressPercent, Table, Cells, LazyList, Markdown, Image(ImageFit), WebView, GridColumn, DataGrid(tìm kiếm, sắp xếp, phân trang, onRowClick, onRightClick, editable; onCellEdit nhận JSON {row, col, value}), CalendarEvent, Calendar(showNavigation), WeekCalendar, Agenda, TimelineItem, Timeline, Kanban, Avatar, Tag, KeyValue, DescriptionList, Accordion, EmptyState, Skeleton, VirtualList"],
          ["Phản hồi & lớp phủ", "Modal(footer, maxWidth, maxHeight, scrollable), Spinner, LoadingOverlay, Snackbar, Popover, BottomSheet, SideSheet, Banner, ConfirmDialog, ProgressRing. Phím Escape gọi onClose/onCancel của hộp thoại đang mở; chạm vùng nền mờ bên ngoài đóng Drawer, BottomSheet và SideSheet"],
          ["Biểu đồ & đồ họa", "Chart(ChartType.LINE | BAR | PIE | DONUT | AREA), Sparkline, Gauge, Canvas. Trục tự co theo dữ liệu; max của Chart chỉ nâng trần trục (0.0 = tự động), Gauge mặc định max = 100.0"],
          ["Sự kiện", "OsUi.event(), OsUi.clicked(id), OsUi.changed(id), OsUi.rightClicked(id), OsUi.resized(), OsUi.viewport(), OsUi.value(), OsUi.skipRender()"],
          ["Khác", "Modifier, Theme, Render, Scaffold, Toolbar(noWrap), StatusBar(right, dotColor), Spacer, ContextMenu, OnRightClick, MenuItem"],
        ],
      },
      {
        kind: "paragraph",
        text: "Image(src, alt, fit, modifier) nhận URL HTTPS hoặc data:image/png;base64,... Định dạng PNG, JPEG, WebP, GIF và AVIF. Với URL, thêm origin đầy đủ như https://cdn.example.com vào permissions.net.allowedOrigins. Máy chủ ảnh cần cho phép CORS, không chuyển hướng. Giới hạn 8 MiB mỗi ảnh từ mạng và 400.000 ký tự cho chuỗi data. Tham số fit nhận enum ImageFit (CONTAIN, COVER, FILL, NONE, SCALE_DOWN).",
      },
      {
        kind: "code",
        language: "autolang",
        code: `Image(src = "https://cdn.example.com/photo.webp", alt = "Ảnh bìa", fit = ImageFit.COVER, modifier = Modifier(fillMaxWidth = true, height = 180, rounded = 12))`,
      },
      {
        kind: "paragraph",
        text: "Các widget điều khiển chính (Button, Input, TextArea, Select, Checkbox, CodeEditor, Tabs, Tree, LazyList, DataGrid, Modal, MenuItem) được app_framework định nghĩa kèm callback trực tiếp như onClick/onChange/onSelect/onClose. Nhờ vậy không cần tự đặt id hay tự so chuỗi sự kiện. Nếu cần xử lý thủ công, dùng OsUi.clicked(id)/OsUi.changed(id)/OsUi.event()/OsUi.value().",
      },
      {
        kind: "code",
        language: "autolang",
        code: `// Callback trực tiếp — an toàn và ít lỗi nhất
var name: String = ""
Button(label = "Lưu", onClick = { Os.notify("Đã lưu") })
Input(
    label = "Tên",
    value = name,
    onChange = { next -> name = next; OsState.set("name", next) }
)

// Hoặc đọc sự kiện thủ công với widget có id cố định
Button(id = "save", label = "Lưu")
if (OsUi.clicked("save")) {
    Os.notify("Đã lưu")
}`,
      },
      {
        kind: "paragraph",
        text: "Modifier hỗ trợ padding, fill (trọng số 1–4), width, height, fillMaxWidth, fillMaxHeight, aspectRatio, margin, rounded, align, background, color, border (px), borderColor, shadow (px), opacity (0.0–1.0), textAlign, fontSize, fontWeight, minWidth, maxWidth, minHeight, maxHeight, paddingHorizontal, paddingVertical, overflow (Overflow), cursor (Cursor), visible (Bool), disabled (Bool), fontFamily (\"sans\" | \"mono\" | \"serif\") và noWrap (Bool). Có thể dùng màu hex hoặc màu ngữ nghĩa Theme.SURFACE, Theme.BACKGROUND, Theme.PRIMARY, Theme.SECONDARY, Theme.TEXT, Theme.TEXT_MUTED, Theme.BORDER, Theme.DANGER, Theme.SUCCESS, Theme.WARNING, Theme.ACCENT để tự thích ứng sáng/tối.",
      },
      {
        kind: "code",
        language: "autolang",
        code: `Text("Xin chào", Modifier(background = "#2563EB", color = "#FFFFFF", textAlign = "center", fontSize = 18, fontWeight = "bold", padding = 16, rounded = 12, fillMaxWidth = true))`,
      },
      {
        kind: "paragraph",
        text: "Trường var thường trở về giá trị khởi tạo ở mỗi sự kiện (trừ khi manifest bật keepAlive). Để tự lưu sau mỗi lượt chạy thành công, khai báo rememberSaveable trên một dòng ở cấp trường của lớp Application tự khởi chạy trong main.atl. Hỗ trợ Int, String, Boolean, Double, String[], Int[], lớp dữ liệu và Array<Lớp>. Nếu một sự kiện bị lỗi giữa chừng, giá trị đã lưu trước đó được giữ nguyên. Chỉ dùng OsState khi tên khóa được tạo lúc chạy hoặc khi cần ghi ngay. Mỗi khóa dùng 1–59 ký tự chữ ASCII, số hoặc . _ : -. Dữ liệu thuộc AppData của tài khoản trên trình duyệt hiện tại. Trong QuickJS, dùng const count = rememberSaveable('count', 0) và gán count.value để lưu.",
      },
      {
        kind: "code",
        language: "autolang",
        code: `class App extends Application {
    var count = rememberSaveable("count", 0)
    constructor() { super() }
    fun onBuild(): Widget {
        return Button(label = this.count.toString(), onClick = {
            this.count = this.count + 1
        })
    }
}`,
      },
      {
        kind: "code",
        language: "autolang",
        code: `Row([
    Text("Cột trái", Modifier(fill = 2)),
    Button(label = "Cột phải", modifier = Modifier(fill = 1, width = 120, rounded = 999))
], gap = 12, modifier = Modifier(padding = 16))`,
      },
    ],
  },
  {
    id: "terminal",
    title: "Lệnh Terminal",
    summary: "Tạo ứng dụng CLI hoặc thêm lệnh vào ứng dụng đang có giao diện.",
    blocks: [
      { kind: "paragraph", text: "Trong Terminal, chạy create-app hello autolang cli rồi gõ hello hoặc hello Hoan. Gõ commands để xem các lệnh đã đăng ký. Dùng Tab để hoàn thành tên lệnh. Khi trùng tên, gọi appId:tên-lệnh. Lệnh hệ thống luôn được ưu tiên." },
      { kind: "paragraph", text: "Thêm hai trường sau vào manifest.json. Dùng cli để mở thẳng Terminal, hybrid cho ứng dụng có cả lớp Application và TerminalApplication trong cùng tệp chính. Tên đầu tiên là lệnh mặc định khi mở app CLI." },
      { kind: "code", language: "json", code: '{"mode":"cli","terminal":{"commands":["hello","greet"]}}' },
      { kind: "code", language: "autolang", code: CLI_AUTOLANG },
      { kind: "bullets", items: [
        "command() trả tên lệnh, args() trả mảng tham số. Dùng dấu nháy để nhóm các từ.",
        "print(text), println(text), clear(), color(\"#ffffff #2563eb\"), progress(0–100) điều khiển đầu ra. Dùng color(\"\") để đặt lại màu.",
        "prompt(text) hoặc readPassword(text) yêu cầu một dòng. Lượt sau gọi onInput(value). Ứng dụng nhận nội dung nhập ẩn, nên chỉ nhập vào app đáng tin cậy.",
        "Không yêu cầu thêm dữ liệu thì lượt chạy tự kết thúc. exit(code) đặt mã thoát. Ctrl+C khi đang nhập gọi onInterrupt().",
        "AutoLang khởi tạo lại đối tượng mỗi lượt. Dùng rememberSaveable cho trạng thái cần giữ. QuickJS giữ đối tượng đến khi lệnh kết thúc.",
      ] },
    ],
  },
  {
    id: "widget-api",
    title: "Enum và tham số widget",
    summary: "Dùng hằng enum cho kiểu hiển thị và Bool cho trạng thái bật hoặc tắt.",
    blocks: [
      {
        kind: "table",
        columns: ["Enum", "Giá trị"],
        rows: [
          ["Tone","Tone.INFO, Tone.WARN, Tone.ERROR"],
          ["ButtonTone","ButtonTone.PRIMARY, ButtonTone.SECONDARY, ButtonTone.GHOST, ButtonTone.OUTLINE, ButtonTone.DANGER, ButtonTone.SUCCESS, ButtonTone.LINK"],
          ["ButtonSize","ButtonSize.SM, ButtonSize.MD, ButtonSize.LG"],
          ["SplitDirection","SplitDirection.HORIZONTAL, SplitDirection.VERTICAL"],
          ["TreeNodeKind","TreeNodeKind.FILE, TreeNodeKind.DIR"],
          ["ImageFit","ImageFit.CONTAIN, ImageFit.COVER, ImageFit.FILL, ImageFit.NONE, ImageFit.SCALE_DOWN"],
          ["FilePickerMode","FilePickerMode.FILE, FilePickerMode.DIR, FilePickerMode.SAVE"],
          ["TaskAction","TaskAction.NOTIFY, TaskAction.WEBHOOK, TaskAction.TELEGRAM"],
          ["Overflow","Overflow.VISIBLE, Overflow.HIDDEN, Overflow.AUTO, Overflow.SCROLL"],
          ["Cursor","Cursor.DEFAULT, Cursor.POINTER, Cursor.TEXT, Cursor.MOVE, Cursor.NOT_ALLOWED"],
          ["ChartType","ChartType.LINE, ChartType.BAR, ChartType.PIE, ChartType.DONUT, ChartType.AREA, ChartType.SPARKLINE, ChartType.GAUGE"],
        ],
      },
      {
        kind: "bullets",
        items: [
          "Button(label, onClick = ..., tone: ButtonTone = ButtonTone.PRIMARY, modifier = \"\", id = \"\", disabled: Bool = false, loading: Bool = false, icon = \"\", size: ButtonSize = ButtonSize.MD)",
          "Input(label, value, onChange = ..., placeholder = \"\", modifier = \"\", id = \"\", required: Bool = false, disabled: Bool = false, error = \"\", helperText = \"\", maxLength = 0, prefixIcon = \"\", suffixIcon = \"\")",
          "TextArea(label, value, onChange = ..., rows = 8, placeholder = \"\", modifier = \"\", id = \"\")",
          "Select(label, value, options: String[], onChange = ..., modifier = \"\", id = \"\")",
          "Checkbox(label, checked: Bool, onChange: (Bool) -> Void = ..., modifier = \"\", id = \"\")",
          "Collapsible(title, children, defaultOpen: Bool = true, subtitle = \"\", modifier = \"\")",
          "CodeEditor(value, language = \"txt\", onChange = ..., height = 380, wrap: Bool = false, fontSize = 12, readOnly: Bool = false, label = \"\", modifier = \"\", id = \"\")",
          "Tabs(tabs, active, content, closable: Bool = false, modifier = \"\", onSelect = ..., onClose = ..., id = \"\")",
          "Tree(nodes, selected = \"\", height = 380, emptyText = \"\", modifier = \"\", onSelect = ..., onRightClick = ..., id = \"\")",
          "TreeNode(id, label, children, kind: TreeNodeKind = TreeNodeKind.FILE, expanded: Bool = true, badge = \"\")",
          "LazyList(items, pageSize = 40, height = 340, searchable: Bool = true, modifier = \"\", onSelect = ..., onRightClick = ..., id = \"\")",
          "DataGrid(columns, rows, caption = \"\", sortable = true, filterable = true, editable = false, pageSize = 25, height = 380, onRowClick = ..., onCellEdit = ..., onRightClick = ..., modifier = \"\", id = \"\")",
          "Modal(title, open: Bool, children, modifier = \"\", onClose = ..., closeId = \"\", footer = [], maxWidth = 0, maxHeight = \"\", scrollable: Bool = true)",
          "MenuItem(label, danger: Bool = false, onSelect = ..., id = \"\")",
          "onSelect của MenuItem chạy trong mọi menu: chuột phải, ActionMenu, DropdownButton, SplitButton và MenuBar.",
          "OsState.get(key, fallback) chỉ dùng fallback khi chưa có khóa; chuỗi rỗng đã lưu được trả nguyên. AppBar(onBack/onMenu) và Banner(onDismiss/onAction) tự hiện nút khi có callback, không cần id. Items nhận chuỗi hoặc ListItem(...). NumberInput, Slider và Rating nhận value: Double và gọi onChange với Double; NumberInput(value = null) là ô trống. Popover(onOpenChange) nhận Bool khi mở hoặc đóng. NumberInput(min, max): để cả hai bằng 0 là không giới hạn; có thể chỉ đặt min khác 0 hoặc chỉ đặt max dương.",
          "Badge(label, tone: Tone = Tone.INFO, modifier = \"\")",
          "Stat(label, value, hint = \"\", tone: Tone = Tone.INFO, modifier = \"\")",
          "Alert(tone: Tone, title, message, modifier = \"\")",
          "ListItem(title, subtitle = \"\", meta = \"\", badge = \"\", tone: Tone = Tone.INFO, id = \"\", onClick = ...)",
          "Split(first, second, ratio = 28, direction: SplitDirection = SplitDirection.HORIZONTAL, height = 460, gap = 8, modifier = \"\")",
          "Image(src, alt = \"\", fit: ImageFit = ImageFit.CONTAIN, modifier = \"\")",
          "FilePicker(id, label, value, mode: FilePickerMode = FilePickerMode.FILE, startDir = \"\", placeholder = \"\", height = 320, emptyText = \"\", modifier = \"\")",
        ],
      },
    ],
  },
  {
    id: "su-kien",
    title: "Sự kiện & render lại",
    summary: "Mọi sự kiện gửi type/nodeId/value; callback chạy trong lượt dispatch, sau đó app render lại schema.",
    blocks: [
      {
        kind: "bullets",
        items: [
          "Sự kiện phổ biến: click (nút/tab/tree), change (input/textarea/select/checkbox), rightclick, resize.",
          "Callback trực tiếp trong widget chỉ chạy khi đúng widget phát sự kiện. Nếu callback đổi state, runtime chạy lại onBuild để schema phản ánh state mới.",
          "Với widget thủ công, OsUi.clicked(id) / OsUi.changed(id) trả Bool cho sự kiện hiện tại; OsUi.value() trả giá trị sự kiện; OsUi.event() trả EventInfo.",
          "onCreate chỉ chạy một lần đầu; các lần sau dùng OsState hoặc OsData để khôi phục. Không giữ dữ liệu bền vững trong biến toàn cục hoặc biến instance.",
          "Renderer giới hạn schema tối đa 512 KB, 1200 node và độ sâu 28; hãy phân trang hoặc dùng VirtualList cho danh sách dài.",
        ],
      },
      {
        kind: "code",
        language: "autolang",
        code: `// Lọc nhanh theo sự kiện thủ công khi không dùng callback
var keyword: String = ""
var items: String[] = []
if (OsUi.changed("search")) {
    keyword = OsUi.value()
    OsState.set("keyword", keyword)
}
val hits = items.filter { item -> item.contains(keyword) }
Items(hits)`,
      },
    ],
  },
  {
    id: "state-va-luu-tru",
    title: "State, AppData, FS & DB",
    summary: "Chọn đúng kho lưu trữ: OsState cho phiên chạy, OsData cho dữ liệu app, OsFs cho thư mục ~/, OsDb cho bộ sưu tập JSON.",
    blocks: [
      {
        kind: "table",
        columns: ["Kho", "API chính (Autolang Os*)", "Phạm vi", "Khi nào dùng"],
        rows: [
          ["State instance", "OsState.get/set/remove/clear", "Theo cửa sổ/instance", "Trạng thái UI, bộ đếm, lựa chọn tab, form đang nhập."],
          ["AppData", "OsData.readJson/readJsonList/writeJson/readText/writeText/exists/list/stat/remove", "Theo user + app, riêng tư", "Cấu hình, nhật ký, dữ liệu bền vững không cần cây ~/."],
          ["Hệ thống tệp ~/", "OsFs.readText/writeText/open/read/write/flush/exists/list/stat/walk/remove/mkdir; tìm kiếm bằng OsSearch", "Cây ~/ dùng chung, cần quyền fs", "Tệp người dùng thực sự trong Documents/… hoặc file cần mở bằng app khác."],
          ["App DB", "OsDb.put/get/remove/list/count/clear (JS: os.db.*)", "Bộ sưu tập JSON riêng trong AppData", "Bản ghi có id, lọc theo dot-path; tối đa 32 KB/bản ghi, 2000 bản ghi/bộ sưu tập."],
        ],
      },
      {
        kind: "code",
        language: "autolang",
        code: `// State UI được giữ giữa các lần chạy
OsState.set("draft", "hello")
val draft = OsState.get("draft")

// AppData bền vững: không cần quyền fs (cùng std/json để mã hóa DTO)
if (OsData.exists("sessions.json")) {
    val log = OsData.readText("sessions.json")
}
OsData.writeText("sessions.json", "[]")

// DB bộ sưu tập JSON có id
OsDb.put("notes", "n1", "{\\"title\\":\\"Ghi chú\\"}")
// get trả {"id":"n1","value":{"title":"Ghi chú"},"createdAt":...,"updatedAt":...}
val raw = OsDb.get("notes", "n1")
// list trả mảng bản ghi: khai báo class NoteRecord(var id: String, var value: Note) rồi đọc .value
val rows = OsDb.list("notes")

// FS ~/ theo quyền manifest (ví dụ paths: ["Documents/**"])
val content = OsFs.readText("Documents/note.txt")
OsFs.writeText("Documents/note.txt", content + "\\nDòng mới")`,
      },
      {
        kind: "bullets",
        items: [
          "Quyền fs mặc định bị chặn ngoài các paths khai báo; WorkerHostAPI kiểm tra path traversal (../), ký tự lạ và độ sâu trước khi chạm FS.",
          "Ghi FS qua open/write giữ buffer trong RAM và chỉ flush xuống OPFS khi gọi OsFs.flush; readText/writeText tiện cho tệp nhỏ.",
          "OsData (hoặc os.data trong QuickJS) luôn nằm trong thư mục dữ liệu riêng của app/người dùng nên không cần khai báo quyền fs.",
          "OsDb / os.db có thể lọc theo dot-path: OsDb.list(\"notes\", \"{\\\"meta.tag\\\":\\\"work\\\"}\"); bộ lọc tối đa 8 KB, tên collection chỉ gồm chữ, số, _, -.",
          "Chỉ lưu mỗi dữ liệu ở một nơi. Không chép OsData sang OsDb trước khi ghi tệp: vượt 32 KB mỗi bản ghi hoặc 2000 bản ghi sẽ báo lỗi và tệp chính không được ghi. Trước khi tạo dữ liệu mẫu, hãy kiểm tra tệp dữ liệu đã tồn tại chưa, đừng chỉ dựa vào cờ trong OsState.",
          "Gọi OsWindow.setDirty(true) khi còn nội dung chưa lưu và setDirty(false) sau khi lưu. WebOS dựa vào đó để hỏi lại khi người dùng đóng cửa sổ hoặc tải lại trang.",
          "OsData nhận tối đa 10 MB mỗi tệp và 200 MB mỗi app; vượt hạn mức, lệnh ghi ném lỗi QUOTA_EXCEEDED.",
          "OsFs nhận tối đa 10 MB mỗi tệp. readText và appendText báo lỗi với tệp lớn hơn hoặc không đọc được, nên hãy bọc trong try/catch.",
          "OsData.readText có thể báo lỗi dù OsData.exists trả về true (tệp tạm thời không đọc được). Bọc trong try/catch và đừng ghi dữ liệu mẫu đè lên trong trường hợp này.",
          "OsDb.get/list/query bọc dữ liệu đã lưu trong trường value của từng bản ghi. Giải mã thẳng sang lớp dữ liệu, bỏ qua value, sẽ không đọc được gì. App ghi liên tục cần tự xóa bản ghi cũ trước khi đủ 2000.",
          "Không dùng localStorage, sessionStorage hay IndexedDB trong app sandbox — chúng không tồn tại trong Worker.",
        ],
      },
    ],
  },
  {
    id: "api",
    title: "Tra cứu dịch vụ Os*",
    summary: "Autolang cung cấp các lớp dịch vụ tĩnh @no_constructor (OsFs, OsState, OsData, ...); QuickJS dùng object os.* cùng implementation TS.",
    blocks: [
      {
        kind: "table",
        columns: ["Dịch vụ", "Chữ ký hàm", "Công dụng và quyền"],
        rows: [
          ["Os","Os.notify(message: String, level: Tone = Tone.INFO, durationMs: Int = 0): Void\nOs.log(line: String): Void\nOs.warn(line: String): Void\nOs.error(line: String): Void\nOs.debug(line: String): Void","Thông báo cần quyền notifications"],
          ["OsUi","OsUi.render(schemaJson: String): Void\nOsUi.skipRender(): Void\nOsUi.event(): EventInfo\nOsUi.clicked(id: String): Bool\nOsUi.changed(id: String): Bool\nOsUi.rightClicked(id: String): Bool\nOsUi.resized(): Bool\nOsUi.viewport(): Viewport\nOsUi.value(): String","viewport() trả kích thước khung gần nhất sau lần đo đầu hoặc resize."],
          ["OsWindow","OsWindow.setTitle(title: String, windowId: String = \"\"): Void\nOsWindow.setDirty(dirty: Bool): Void\nOsWindow.create(windowId: String, title: String = \"\", kind: String = \"secondary\", width: Int = 520, height: Int = 420, alwaysOnTop: Bool = false): Bool\nOsWindow.show(windowId: String): Void\nOsWindow.hide(windowId: String): Void\nOsWindow.close(windowId: String): Void\nOsWindow.focus(windowId: String): Void\nOsWindow.render(windowId: String, schemaJson: String): Void\nOsWindow.getCurrent(): String\nOsWindow.getAll(): String[]\nOsWindow.setSize(windowId: String, width: Int, height: Int): Void\nOsWindow.minimize(windowId: String): Void\nOsWindow.maximize(windowId: String): Void\nOsWindow.restore(windowId: String): Void\nOsWindow.setAlwaysOnTop(windowId: String, alwaysOnTop: Bool): Void","Quản lý cửa sổ chính/phụ trong cùng phiên chạy và chỉ báo chưa lưu"],
          ["OsDialog","OsDialog.openFile(requestId: String = \"dialog.open\", startDir: String = \"\", title: String = \"\"): Void\nOsDialog.saveFile(requestId: String = \"dialog.save\", initialPath: String = \"\", startDir: String = \"\", title: String = \"\"): Void\nOsDialog.selectFolder(requestId: String = \"dialog.folder\", startDir: String = \"\", title: String = \"\"): Void\nOsDialog.confirm(requestId: String = \"dialog.confirm\", title: String = \"Xác nhận\", message: String = \"\", confirmLabel: String = \"Xác nhận\", cancelLabel: String = \"Hủy\", danger: Bool = false): Void\nOsDialog.responded(requestId: String): Bool\nOsDialog.result(requestId: String): String\nOsDialog.confirmed(requestId: String): Bool","Hộp thoại hệ thống dùng chung (kiểm tra quyền fs / ui)"],
          ["OsState","OsState.get(key: String, fallback: String = \"\"): String\nOsState.getOrNull(key: String): String?\nOsState.has(key: String): Bool\nOsState.keys(): String[]\nOsState.set(key: String, value: String): Void\nOsState.remove(key: String): Void\nOsState.clear(): Void","Lưu trạng thái giao diện, còn nguyên khi mở lại app (state.json, tách khỏi OsData)"],
          ["OsData","OsData.exists(path: String): Bool\nOsData.readText(path: String): String\nOsData.writeText(path: String, data: String): Void\nOsData.readJson<T>(path: String, fallback: T): T\nOsData.readJsonList<T>(path: String): Array<T>\nOsData.readJsonOrThrow<T>(path: String, fallback: T): T\nOsData.readJsonListOrThrow<T>(path: String): Array<T>\nOsData.writeJson(path: String, value: Json): Void\nOsData.writeJson<T>(path: String, items: Array<T>): Void\nOsData.remove(path: String): Bool\nOsData.mkdir(path: String): Bool\nOsData.list(dir: String = \"\"): Array<FsEntry>\nOsData.stat(path: String): FsEntry?\nOsData.clear(): Void\nOsData.usage(): Int","Kho riêng của ứng dụng, không cần quyền fs. Bản OrThrow ném lỗi khi tệp hỏng; thiếu tệp vẫn trả fallback"],
          ["OsFs","OsFs.exists(path: String): Bool\nOsFs.isFile(path: String): Bool\nOsFs.isDir(path: String): Bool\nOsFs.readText(path: String): String\nOsFs.writeText(path: String, data: String): Void\nOsFs.remove(path: String): Bool\nOsFs.mkdir(path: String): Bool\nOsFs.treeNodes(dir: String = \"\"): String[]\nOsFs.list(dir: String = \"\"): Array<FsEntry>\nOsFs.stat(path: String): FsEntry?\nOsFs.copy(src: String, dest: String): Void\nOsFs.move(src: String, dest: String): Void\nOsFs.appendText(path: String, data: String): Void\nOsFs.writeAtomic(path: String, data: String): FileWriteResult\nOsFs.walk(dir: String = \"\", maxDepth: Int = 4): Array<FsEntry>\nOsFs.open(path: String, mode: String): Int\nOsFs.read(fd: Int): String\nOsFs.write(fd: Int, data: String): Void\nOsFs.flush(fd: Int): Void\nOsFs.close(fd: Int): Void","Cây ~/, kiểm tra theo permissions.fs.paths"],
          ["OsSearch","OsSearch.findInFiles(query: String, dir: String = \"\", caseSensitive: Bool = false): Array<GrepHit>\nOsSearch.findFiles(query: String, dir: String = \"\"): Array<FsEntry>\nOsSearch.findPaged(query: String, dir: String = \"\", offset: Int = 0, limit: Int = 50): SearchPage\nOsSearch.grepPaged(query: String, dir: String = \"\", caseSensitive: Bool = false, offset: Int = 0, limit: Int = 50): SearchPage","Tìm kiếm tệp và nội dung trong ~/ theo quyền fs.read"],
          ["OsEditor","OsEditor.format(text: String, language: String = \"auto\"): String\nOsEditor.highlight(text: String, language: String = \"auto\"): String\nOsEditor.highlightRange(text: String, language: String = \"auto\", startLine: Int = 1, maxLines: Int = 500): String\nOsEditor.detect(pathOrLang: String): String","Định dạng mã nguồn và tô sáng cú pháp (JSON { language, lines })"],
          ["OsPath","OsPath.join(a: String, b: String): String\nOsPath.dirname(path: String): String\nOsPath.basename(path: String): String\nOsPath.ext(path: String): String\nOsPath.normalize(path: String): String\nOsPath.relative(from: String, to: String): String\nOsPath.withoutExtension(path: String): String\nOsPath.changeExtension(path: String, newExt: String): String\nOsPath.equals(a: String, b: String): Bool","Chuẩn hóa đường dẫn"],
          ["OsText","OsText.stats(text: String): TextStats\nOsText.countCharacters(text: String): Int\nOsText.truncate(text: String, maxChars: Int, suffix: String = \"...\"): String\nOsText.findCount(text: String, query: String, matchCase: Bool = false): Int\nOsText.replaceAll(text: String, search: String, replacement: String, matchCase: Bool = false): ReplaceResult\nOsText.lines(text: String): String[]","Xử lý văn bản"],
          ["OsFormat","OsFormat.code(text: String, language: String = \"auto\"): String\nOsFormat.json(text: String, pretty: Bool = true): String\nOsFormat.minifyJson(text: String): String\nOsFormat.detect(pathOrLang: String): String\nOsFormat.currency(amount: Double, code: String = \"VND\"): String\nOsFormat.number(value: Double, decimals: Int = 0): String\nOsFormat.fileSize(bytes: Int): String\nOsFormat.percent(value: Double, decimals: Int = 1): String","Ném ngoại lệ nếu JSON lỗi (dùng try/catch)"],
          ["OsTime","OsTime.now(): Int\nOsTime.iso(): String\nOsTime.local(): String\nOsTime.addMinutes(base: String = \"\", minutes: Int = 0): String\nOsTime.addMinutesOrNull(base: String = \"\", minutes: Int = 0): String?\nOsTime.diffMinutes(target: String): Int\nOsTime.diffMinutesOrNull(target: String): Int?\nOsTime.addDays(base: String = \"\", days: Int = 0): String\nOsTime.addDaysOrNull(base: String = \"\", days: Int = 0): String?\nOsTime.diffDays(target: String): Int\nOsTime.diffDaysOrNull(target: String): Int?\nOsTime.format(ms: Int, pattern: String = \"local\"): String\nOsTime.isValid(dateStr: String): Bool","Giờ địa phương dạng YYYY-MM-DD HH:mm"],
          ["OsSchedule","OsSchedule.set(id: String, title: String, atTime: String, repeatMinutes: Int = 0, message: String = \"\"): Bool\nOsSchedule.enqueue(id: String, title: String, atTime: String, repeatMinutes: Int = 0, message: String = \"\", action: TaskAction = TaskAction.NOTIFY, targetUrl: String = \"\", payloadJson: String = \"\"): Bool\nOsSchedule.cancel(id: String): Void\nOsSchedule.runNow(id: String): Bool\nOsSchedule.get(id: String): String\nOsSchedule.listJson(): String","Hàng đợi tác vụ Edge Function (TaskAction.NOTIFY \\| WEBHOOK \\| TELEGRAM) và nhắc việc định kỳ"],
          ["OsDb","OsDb.put(collection: String, id: String, valueJson: String): String\nOsDb.get(collection: String, id: String): String\nOsDb.getOrNull(collection: String, id: String): String?\nOsDb.exists(collection: String, id: String): Bool\nOsDb.update(collection: String, id: String, patchJson: String): String\nOsDb.updateOrNull(collection: String, id: String, patchJson: String): String?\nOsDb.remove(collection: String, id: String): Bool\nOsDb.list(collection: String, filterJson: String = \"\"): String\nOsDb.query(collection: String, filterJson: String = \"\", sortBy: String = \"id\", sortDir: String = \"asc\", offset: Int = 0, limit: Int = 50): String\nOsDb.count(collection: String): Int\nOsDb.clear(collection: String): Int","Kho JSON riêng theo collection. sortBy nhận id, createdAt, updatedAt hoặc tên trường trong value. update chỉ dùng cho giá trị là đối tượng"],
          ["OsNet","OsNet.fetch(requestJson: String): String\nOsNet.get(url: String): String\nOsNet.post(url: String, body: String = \"\"): String\nOsNet.put(url: String, body: String = \"\"): String\nOsNet.patch(url: String, body: String = \"\"): String\nOsNet.del(url: String): String","Chỉ gọi tới miền trong permissions.net.allowedOrigins"],
          ["OsEnv","OsEnv.profile(): String\nOsEnv.sdkVersion(): Int\nOsEnv.locale(): String\nOsEnv.timezone(): String\nOsEnv.hasCapability(name: String): Bool","Hồ sơ môi trường ảo và năng lực host"],
          ["OsApp","OsApp.launchFile(): String\nOsApp.open(appId: String, filePath: String = \"\"): Void\nOsApp.openWith(filePath: String, appId: String = \"\"): Void","Đọc tệp mở kèm, khởi chạy app hoặc mở tệp bằng app phù hợp"],
          ["OsAuth","OsAuth.userId(): String\nOsAuth.can(key: String): Bool","Định danh và quyền từ shell"],
          ["OsClipboard","OsClipboard.get(): String\nOsClipboard.set(text: String): Void\nOsClipboard.clear(): Void\nOsClipboard.hasText(): Bool","Bộ nhớ tạm dùng chung giữa các ứng dụng đang mở (tối đa 100.000 ký tự) và đồng bộ best-effort với bộ nhớ tạm hệ thống khi cửa sổ hoặc tab lấy lại tiêu điểm"],
          ["OsTimer","OsTimer.setTimeout(id: String, delayMs: Int): Bool\nOsTimer.setInterval(id: String, intervalMs: Int): Bool\nOsTimer.cancel(id: String): Void\nOsTimer.cancelAll(): Void","Hẹn giờ theo instance, kích hoạt onTimer(id). Nhịp đến khi app bận được gộp lại; timer có callback lỗi bị hủy. Không dùng trong app Terminal"],
          ["OsPreferences","OsPreferences.setString(key: String, value: String): Void\nOsPreferences.getString(key: String, fallback: String = \"\"): String\nOsPreferences.setInt(key: String, value: Int): Void\nOsPreferences.getInt(key: String, fallback: Int = 0): Int\nOsPreferences.setBool(key: String, value: Bool): Void\nOsPreferences.getBool(key: String, fallback: Bool = false): Bool\nOsPreferences.has(key: String): Bool\nOsPreferences.remove(key: String): Void\nOsPreferences.clear(): Void","Kho cấu hình bền vững của ứng dụng"],
          ["OsKeyboard","OsKeyboard.register(id: String, shortcut: String): Void\nOsKeyboard.unregister(id: String): Void\nOsKeyboard.clear(): Void\nOsKeyboard.listJson(): String","Đăng ký phím tắt theo cửa sổ, kích hoạt onShortcut(id). Trong ô nhập một dòng, phím đơn chỉ nhận Enter"],
          ["OsTheme","OsTheme.isDark(): Bool\nOsTheme.mode(): String\nOsTheme.primary(): String\nOsTheme.background(): String\nOsTheme.foreground(): String\nOsTheme.accent(): String","Thông tin giao diện hiện tại của WebOS (hiện luôn là light)"],
          ["OsScheduler", "OsScheduler.list(script: String = \"\"): String\nOsScheduler.get(script: String, taskName: String): String\nOsScheduler.cancel(script: String, taskName: String): Bool\nOsScheduler.restart(script: String, taskName: String): Bool\nOsScheduler.delete(script: String, taskName: String): Bool\nOsScheduler.enable(script: String, taskName: String): Bool\nOsScheduler.disable(script: String, taskName: String): Bool\nOsScheduler.getLogs(script: String, taskName: String): String\nOsScheduler.getHistory(script: String, taskName: String): String\nOsScheduler.getOutput(script: String, taskName: String): String", "Xem, hủy, chạy lại và đọc kết quả tác vụ trên máy chủ Scheduler. Yêu cầu khai báo permissions.scheduler: true trong manifest.json (thiếu sẽ ném PERMISSION_DENIED). getOutput trả chuỗi rỗng khi tác vụ chưa có kết quả. Thời gian chờ máy chủ không tính vào timeoutMs, tối đa 60 giây mỗi lượt"],
          ["OsCloud", "OsCloud.writeText(path: String, content: String): Bool\nOsCloud.readText(path: String): String\nOsCloud.writeBase64(path: String, content: String): Bool\nOsCloud.readBase64(path: String): String\nOsCloud.exists(path: String): Bool\nOsCloud.delete(path: String): Bool\nOsCloud.list(path: String = \"\"): String\nOsCloud.readShared(appId: String, path: String): String\nOsCloud.existsShared(appId: String, path: String): Bool\nOsCloud.listShared(appId: String, path: String): String\nOsCloud.size(path: String): Int\nOsCloud.copy(source: String, destination: String): Bool\nOsCloud.move(source: String, destination: String): Bool\nOsCloud.getUsage(): Int\nOsCloud.getQuota(): Int\nOsCloud.set(key: String, value: String): Bool\nOsCloud.get(key: String, defaultValue: String = \"\"): String\nOsCloud.setInt(key: String, value: Int): Bool\nOsCloud.getInt(key: String, defaultValue: Int = 0): Int\nOsCloud.setDouble(key: String, value: Double): Bool\nOsCloud.getDouble(key: String, defaultValue: Double = 0.0): Double\nOsCloud.setBool(key: String, value: Bool): Bool\nOsCloud.getBool(key: String, defaultValue: Bool = false): Bool\nOsCloud.has(key: String): Bool\nOsCloud.remove(key: String): Bool\nOsCloud.keys(): String", "Kho đám mây riêng của ứng dụng, dùng chung với script lịch, tối đa 200 MB mỗi app và 20 MB mỗi tệp. Cần @import(\"os/cloud\"). Đọc thư mục shared/ của ứng dụng khác (chỉ đọc) bằng readShared/existsShared/listShared với quyền riêng cloud.readShared (permissions.cloud.readShared ở ứng dụng, \"cloud.readShared\" ở lịch); cloud.read không tự cấp quyền này."],
          ["OsAsync", "OsAsync.isPending(requestId: String): Bool\nOsAsync.cancel(requestId: String): Void", "Theo dõi hoặc bỏ lệnh *Async đang chạy; luôn có sẵn, không cần @import. Lệnh ghi đã gửi vẫn hoàn tất sau cancel."],
          ["OsIntent", "OsIntent.start(requestId: String, action: String, dataJson: String, appId: String = \"\"): Void\nOsIntent.editText(requestId: String, text: String, title: String = \"\", minWords: Int = 0): Void\nOsIntent.request(): IntentRequest?\nOsIntent.finish(text: String): Void\nOsIntent.cancel(): Void", "Mở ứng dụng khác xử lý tác vụ và nhận văn bản trả về ở onAsyncResult; luôn có sẵn, không cần @import. Không dùng trong script lịch hoặc ứng dụng Terminal."],
          ["OsAi", "OsAi.ask(prompt: String, system: String = \"\", maxTokens: Int = 0): String\nOsAi.askJson(prompt: String, system: String = \"\", maxTokens: Int = 0): String\nOsAi.remaining(): Int", "Gọi AI qua máy chủ. Cần @import(\"os/ai\") và quyền ai (manifest ứng dụng permissions.ai: true; lịch \"ai\"). Mặc định 50 lượt/ngày (tính trước khi gửi, gồm cả retry), tối đa 24000 ký tự prompt + system. Trong ứng dụng, dùng askAsync/askJsonAsync (nhận kết quả ở onAsyncResult); bản thường dừng cả ứng dụng và tổng thời gian chờ mạng tối đa 60 giây mỗi lượt chạy (vượt mức sẽ dừng ứng dụng, không bắt được bằng try/catch). Trong lịch, máy chủ chờ AI tối đa 120 giây mỗi lượt gọi. Máy chủ tự chọn nhà cung cấp và chuyển sang nơi khác khi lỗi. Nội dung mặc định là riêng tư, chỉ gửi tới nơi được tin cậy; lịch chỉ gửi nội dung không riêng tư thì khai báo thêm quyền ai.public."],
          ["OsTask (chỉ trong lịch)", "OsTask.getId(): String\nOsTask.getName(): String\nOsTask.getRunId(): String\nOsTask.now(): Int\nOsTask.iso(): String\nOsTask.parentId(): String\nOsTask.rootId(): String\nOsTask.log(message: String): Void\nOsTask.setMessage(message: String): Void\nOsTask.setProgress(percent: Int): Void\nOsTask.isCancelled(): Bool\nOsTask.fail(message: String): Void\nOsTask.getCheckpoint(): String\nOsTask.setCheckpoint(data: String): Void\nOsTask.spawn(scriptName: String, inputJson: String = \"{}\", childKey: String = \"\"): String\nOsTask.wait(childId: String): String\nOsTask.waitAll(): String\nOsTask.waitAny(): String\nOsTask.children(): String\nOsTask.result(childId: String): String\nOsTask.cancelChild(childId: String): Bool\nOsTask.retryChild(childId: String): String", "Tiến độ, nhật ký, điểm lưu và tác vụ con của lượt chạy hiện tại"],
          ["OsCache (chỉ trong lịch)", "OsCache.set(key: String, value: String, ttlSeconds: Int = 300): Bool\nOsCache.get(key: String, defaultValue: String = \"\"): String\nOsCache.has(key: String): Bool\nOsCache.remove(key: String): Bool\nOsCache.clear(): Bool\nOsCache.keys(): String\nOsCache.ttl(key: String): Int\nOsCache.getUsage(): Int\nOsCache.getQuota(): Int", "Bộ nhớ đệm có hạn dùng. Cần quyền cache trong manifest của lịch"],
          ["OsTemp (chỉ trong lịch)", "OsTemp.writeText(path: String, content: String): Bool\nOsTemp.readText(path: String): String\nOsTemp.appendText(path: String, content: String): Bool\nOsTemp.writeBase64(path: String, content: String): Bool\nOsTemp.readBase64(path: String): String\nOsTemp.exists(path: String): Bool\nOsTemp.delete(path: String): Bool\nOsTemp.list(path: String = \"\"): String\nOsTemp.size(path: String): Int\nOsTemp.mkdir(path: String): Bool\nOsTemp.copy(source: String, destination: String): Bool\nOsTemp.move(source: String, destination: String): Bool\nOsTemp.clear(): Bool\nOsTemp.getUsage(): Int\nOsTemp.getQuota(): Int\nOsTemp.downloadFromCloud(cloudPath: String, tempPath: String): Bool\nOsTemp.uploadToCloud(tempPath: String, cloudPath: String): Bool", "Tệp tạm của lượt chạy. Cần quyền temp trong manifest của lịch"],
          ["OsNotify", "OsNotify.send(title: String, body: String = \"\", key: String = \"\"): Bool", "Chỉ dùng trong script lịch (không có trong app). Cần @import(\"os/notify\") và quyền \"notify\" trong manifest lịch. Đưa thông báo vào hàng đợi gửi tới thiết bị đã bật thông báo; trả true nếu đã xếp hàng, false nếu trùng. Giới hạn 100 thông báo/ngày (tính cả gửi thử). Chạy thử chỉ kiểm tra hợp lệ và không gửi thật."],
        ],
      },
      {
        kind: "table",
        columns: ["Kiểu trả về (DTO)", "Trường dữ liệu"],
        rows: [
          ["FsEntry","path: String, kind: String, size: Int, updatedAt: Int"],
          ["GrepHit","path: String, line: Int, text: String"],
          ["AsyncResult", "ok: Bool, text: String, error: String, code: String"],
          ["IntentRequest", "action: String, data: String, callerName: String"],
          ["TextStats","lines: Int, words: Int, chars: Int, bytes: Int"],
          ["ReplaceResult","text: String, count: Int"],
          ["EventInfo","hasEvent: Bool, type: String, nodeId: String, value: String"],
          ["Viewport","width: Int, height: Int"],
          ["FileWriteResult","ok: Bool, path: String, bytes: Int, error: String"],
          ["DbPage","itemsJson: String, total: Int, offset: Int, limit: Int, hasMore: Bool"],
          ["SearchPage","itemsJson: String, total: Int, offset: Int, limit: Int, hasMore: Bool, truncated: Bool, skipped: Int"],
        ],
      },
      {
        kind: "bullets",
        items: [
          "Khi mở hộp thoại, truyền requestId riêng. Trong lượt xử lý sự kiện tiếp theo, kiểm tra OsDialog.responded(requestId) trước khi đọc OsDialog.result(requestId) hoặc OsDialog.confirmed(requestId). Cũng có thể @override fun onDialogResult(id: String, result: String).",
          "Các hàm phẳng kiểu cũ (os_* / ui_*) và overload chuỗi đã được loại bỏ khỏi Autolang; QuickJS vẫn giữ đầy đủ os.*.",
          "Với JSON, dùng lớp @json và @import(\"std/json\") với Json.encodeToString và Json.decodeArrayFromString<T>; bắt lỗi từ Os* hoặc JSON bằng try { ... } catch (e) { ... }.",
          "Mọi lời gọi đều đi qua WorkerHostAPI: kiểm tra quyền, giới hạn kích thước, làm sạch chuỗi, chặn path ngoài phạm vi.",
          "Nếu manifest thiếu quyền cần thiết, lời gọi sẽ lỗi hoặc bị từ chối; luôn khai báo permissions khớp tính năng.",
        ],
      },
    ],
  },
  {
    id: "lich-hen",
    title: "Lịch hẹn & thời gian",
    summary: "Hẹn giờ trong app để OS phát thông báo theo lịch, kể cả khi cửa sổ app đã đóng (trong phiên trình duyệt).",
    blocks: [
      {
        kind: "code",
        language: "autolang",
        code: `// Tính thời điểm hẹn từ chuỗi giờ địa phương "YYYY-MM-DD HH:mm"
val nowLocal = OsTime.local()
val at = OsTime.addMinutes(nowLocal, 15)
OsSchedule.set("nhac-uong-nuoc", "Uống nước", at, 0, "Nghỉ 5 phút nhé")
OsSchedule.enqueue(
    "bao-cao-webhook",
    "Gửi báo cáo",
    at,
    1440,
    "Tổng hợp cuối ngày",
    TaskAction.WEBHOOK,
    "https://hooks.example.com/daily",
    "{\\"source\\":\\"note\\"}"
)
OsSchedule.runNow("bao-cao-webhook")
val snapshot = OsSchedule.listJson()
OsSchedule.cancel("nhac-uong-nuoc")`,
      },
      {
        kind: "bullets",
        items: [
          "OsSchedule.set(id, title, atTime, repeatMinutes, message) lưu lịch hẹn thông báo theo người dùng với atTime dạng \"YYYY-MM-DD HH:mm\"; repeatMinutes > 0 để lặp lại.",
          "OsSchedule.enqueue(id, title, atTime, repeatMinutes, message, action, targetUrl, payloadJson) đẩy tác vụ vào hàng đợi Edge Function với action thuộc TaskAction.NOTIFY, TaskAction.WEBHOOK hoặc TaskAction.TELEGRAM.",
          "OsSchedule.runNow(id) kích hoạt thực thi tác vụ ngay lập tức; OsSchedule.listJson() trả về danh sách JSON trạng thái và kết quả chạy gần nhất từ hàng đợi.",
          "Khi đến giờ, shell hoặc Supabase Edge Function phát thông báo / gọi Webhook / gửi Telegram; cần quyền notifications để hiển thị kết quả.",
          "OsTime.addMinutes / diffMinutes / isValid dùng cho chuỗi thời gian địa phương; OsTime.local() trả thời gian hiện tại.",
          "Lịch hẹn gắn với app id nên khi xóa app, lịch hẹn liên quan cũng bị dọn.",
        ],
      },
    ],
  },
  {
    id: "chia-se",
    title: "Chia sẻ & chế độ độc lập",
    summary: "Liên kết /share/<appId> hoặc /?shared=<appId> chỉ chạy app, không có menu bar, dock hay taskbar của OS.",
    blocks: [
      {
        kind: "bullets",
        items: [
          "Chọn Chia sẻ trong App Store để xem, sao chép hoặc mở thử liên kết /share/<appId>. Liên kết chỉ chứa mã app. Dự án riêng cần được phân phối và cài trên máy nhận trước.",
          "Mở /share/<appId> hoặc /?shared=<appId> sẽ khởi động engine, nạp manifest và render đúng ứng dụng đó toàn màn hình — không chrome OS, không nút đóng cửa sổ.",
          "Chế độ chia sẻ vẫn dùng dữ liệu AppData/FS của app theo tài khoản hiện tại nên app vẫn có dữ liệu; nếu chưa cài app mẫu, shell thử seed từ template trước khi báo lỗi.",
          "Nếu manifest không khai báo supportsMobile: true và người mở đang trên điện thoại, chế độ chia sẻ cũng bị chặn với thông báo tiếng Việt thay vì mở app.",
          "Mã app trong liên kết phải là slug hợp lệ (chữ thường, số, dấu gạch ngang); liên kết sai hiển thị màn hình lỗi tiếng Việt.",
        ],
      },
      {
        kind: "code",
        language: "text",
        code: `https://<host>/share/calculator
https://<host>/?shared=calculator`,
      },
    ],
  },
  {
    id: "gioi-han",
    title: "Giới hạn C5 & bảo mật",
    summary: "Không có TypeScript engine hay dependency manager; app chạy sandbox, giới hạn tài nguyên và kích thước gói.",
    blocks: [
      {
        kind: "bullets",
        items: [
          "Giới hạn C5: App Studio chưa có TypeScript engine và chưa có trình quản lý phụ thuộc. Chỉ viết app bằng Autolang hoặc JavaScript thuần cho QuickJS; không cài npm package vào app.",
          "typescript chỉ là devDependency của dự án WebOS, không được import vào runtime bundle; đừng tìm cách dùng nó trong app sandbox.",
          "Mỗi app chạy trong một Web Worker riêng; không có DOM, window, document, fetch thật, localStorage, std/file, std/http, process hay require của Node.",
          "Watchdog nằm ở main thread, giới hạn RAM/opcode/timeout theo manifest; Worker bị terminate nếu vượt giới hạn.",
          "Schema UI bị validate theo src/runtime/contracts/ui.ts và giới hạn 512 KB / 600 node / độ sâu 24.",
          "Gói dự án xuất/nhập tối đa 2 MB mỗi tệp, 64 tệp và 8 MB tổng, chỉ nhận đường dẫn POSIX tương đối, không có .. hay đường dẫn tuyệt đối; từ chối engine native.",
          "App Studio từ chối mở/lưu/định dạng tệp > 2 MB và mọi thao tác ngoài thư mục ~.",
          "Với QuickJS, mỗi lần chạy/ sự kiện tạo context mới; giữ dữ liệu qua state/AppData/FS, không dựa vào biến toàn cục.",
        ],
      },
    ],
  },
  {
    id: "compiler",
    title: "Quy tắc biên dịch và JSON",
    summary: "Các lưu ý khi dùng autolang-compiler 0.0.41 (Golang v0.0.9) với JSON, mảng đối tượng, chẩn đoán có cấu trúc và ngoại lệ runtime.",
    blocks: [
      {
        kind: "bullets",
        items: [
          "Khai báo lớp dữ liệu bằng @json và đọc bằng Json.decodeFromString<T> hoặc Json.decodeArrayFromString<T>. Dùng thẳng đối tượng nhận được, không sao chép từng trường bằng + \"\" và không tự ghép chuỗi JSON.",
          "Ghi một đối tượng @json: val json: Json = item, rồi json.toString(). Ghi một mảng: val payload: String = Json.encodeToString(items), gán vào biến trước khi truyền cho hàm có overload như OsData.writeText.",
          "Trường có thể vắng mặt phải là T? và nhận null. Giá trị mặc định trong constructor không áp dụng khi giải mã; thiếu trường bắt buộc sẽ ném lỗi nêu tên trường.",
          "Trong schedule/, khai báo input và output ở manifest: getInput() trả đối tượng có kiểu với giá trị mặc định đã điền, còn setOutput(...) nhận tham số có tên hoặc một đối tượng @json. Không có manifest, viết val input: JobInput = getInput() với lớp @json của bạn.",
          "for (x in arr) trên Array<Class>, truyền trực tiếp thuộc tính đối tượng vào hàm và lambda đều dùng được.",
          "Dùng OsFs.treeNodes(\"\") để lấy các nút cho Tree và giảm cấp phát trong WASM. Native DTO từ OsFs vẫn được SDK sao chép an toàn phía trong.",
          "s[i] trả về Char. So sánh ký tự với '0' và '9', tránh dùng > hoặc < giữa hai String (hãy dùng a.compareTo(b) < 0).",
          "assert(x != null) không thực hiện smart cast; hãy dùng if (x != null) hoặc x?.prop. Để ghép chuỗi lớn dùng StringBuilder / buildString { |sb| ... }; tạo tập hợp dùng buildList, buildMap, buildSet.",
          "std/json hỗ trợ Json.parse, Json.fromObject, Json.decodeFromString<T>, Json.decodeArrayFromString<T>, Json.encodeToString và các hàm optString/getString; std/regex, std/bytes, std/math, std/date, std/time (giờ cục bộ, chưa có Duration hay múi giờ riêng).",
          "Khi dùng when để trả về giá trị, thêm nhánh else. Bọc điều kiện có && trong ngoặc hoặc dùng when { cond -> ... }. Sau khi kiểm tra khác null, truy cập trực tiếp để tránh cảnh báo về ?.",
          "Lỗi UNCLOSED_BRACKET chỉ đúng dấu ngoặc chưa được đóng. Sửa lỗi này trước các lỗi khác trong cùng tệp.",
          "Cảnh báo UNDECLARED_ASSIGNMENT nghĩa là mã đang gán cho một tên chưa khai báo, thường do gõ sai. Sửa lại tên, hoặc viết var ten = ... nếu muốn tạo biến mới.",
          "Dùng Icons.CALENDAR, Icons.SAVE, Icons.TRASH... cho tham số icon: Button(\"Lưu\", icon = Icons.SAVE). Gõ sai tên icon, dù là hằng hay chuỗi, đều bị Build báo lỗi; với chuỗi, mã lỗi là UNKNOWN_ICON.",
          "Không trộn indexOf/lastIndexOf (vị trí theo byte) với substring hoặc s[i] (vị trí theo ký tự) trên chữ ngoài ASCII như tiếng Việt; hãy dùng split, replace, contains.",
          "Compiler 0.0.41 / Go v0.0.9 cung cấp structured diagnostics (mã AL_*, range, suggestions, relatedInformation), báo cáo thực thi (getExecutionReport), takeOutput, requestCancel, format/formatRange, lint/lintAnalysis (AL_LINT_*), getCodeActions/getCodeActionsAnalysis, getDependencies, getRequiredCapabilities, getSideEffects, exportApiSchema, dryRun, compileProgram (runValue, callValue, runBatch, runBatchAsync, runBatchColumns) và runtime exception kèm stack trace.",
        ],
      },
      {
        kind: "paragraph",
        text: "Ví dụ đọc và ghi danh sách công việc. readJsonList trả về mảng rỗng khi thiếu tệp; tệp hỏng được chép sang todos.json.unreadable trước. Với một đối tượng, dùng OsData.readJson<T>(path, fallback).",
      },
      {
        kind: "code",
        language: "autolang",
        code: `@import("std/json")

@json
class TodoItem(var id: String, var title: String, var done: Bool)

fun loadTodos(): Array<TodoItem> {
    return OsData.readJsonList<TodoItem>("todos.json")
}

fun saveTodos(items: Array<TodoItem>) {
    OsData.writeJson("todos.json", items)
}`,
      },
    ],
  },
  {
    id: "kiem-tra",
    title: "Kiểm tra biên dịch",
    summary: "Dùng HTTP hoặc dòng lệnh từ môi trường phát triển WebOS, bên ngoài ứng dụng .atl.",
    blocks: [
      {
        kind: "bullets",
        items: [
          "GET /api/autolang/compile-all kiểm tra toàn bộ mẫu. Thêm ?app=notepad-pro để kiểm tra một app theo id. HTTP 404 báo không tìm thấy app.",
          "Trong schedule/<ten>.manifest.json, tên trường không được trùng từ khóa hoặc kiểu có sẵn như in, import, Int, String. Trường không bắt buộc và không có default nhận null khi bị bỏ trống.",
          "Khi Build hoặc triển khai, máy chủ chạy thử từng lịch một lần rồi mới thay bản đang chạy cho mọi tác vụ. Lịch nào lỗi thì Build dừng và bản cũ vẫn chạy. Nếu input có trường bắt buộc, thêm \"test\": { \"input\": { ... } } vào manifest của lịch. Lúc chạy thử OsCloud và OsCache rỗng, nên kiểm tra OsCloud.exists trước khi đọc tệp; với thư mục hãy gọi thẳng OsCloud.list, vì exists trả false cho thư mục còn list trả JSON mảng đối tượng {name, path, isDir, size, updatedAt} (khi chạy thật, lỗi kho lưu trữ ném exception và dừng script, không trả false); với OsAi, máy chủ trả câu trả lời giả (hoặc đối tượng trong \"test\": { \"ai\": { ... } } cho askJson). Lịch dùng AI nên đặt execution.timeoutSeconds ít nhất 60.",
          "Thêm \"export\": { \"rateLimitPerMinute\": 30 } vào schedule/<ten>.manifest.json để lịch có thể được mở cho chương trình ngoài WebOS gọi (1–120 lượt mỗi phút). Khai báo chưa mở link: lưu để triển khai rồi chọn Lấy link API trong menu ... của App Studio. Lịch phải trả kết quả trong 30 giây và coi mọi input là không đáng tin.",
          "Các tác vụ nền trong schedule/ có thể dùng OsHttp (get, head, request) khi khai báo quyền network trong manifest để gửi yêu cầu HTTP/HTTPS có bảo vệ SSRF phía Scheduler Server. Ba hàm này chỉ trả trạng thái; dùng OsHttp.getText(url, timeoutSeconds, followRedirects, maxBytes) khi cần đọc nội dung: JSON trả về có thêm body và truncated, chỉ nhận văn bản, tối đa 256 KB.",
          "POST /api/autolang/compile-all nhận JSON như bên dưới, tối đa 40 tệp và tổng 512 KB.",
          "HTTP 200 khi errorCount và warningCount đều bằng 0. Với HTTP 422, xem results[].diagnostics để tìm tệp, dòng, cột và thông báo. HTTP 400 báo yêu cầu sai định dạng hoặc vượt giới hạn.",
          "Từ thư mục dự án, chạy npm run test:autolang để kiểm tra biên dịch và thực thi, npm run typecheck để kiểm tra TypeScript hoặc npm test để chạy toàn bộ kiểm thử.",
          "App GUI tự tải lại khi mã thay đổi. Dùng OsWindow.setDirty(true) khi có bản nháp và OsWindow.setDirty(false) sau khi lưu. ~/Apps được ưu tiên hơn app public cùng id.",
          "Phát hành lên App Store qua POST /api/apps/publish (GET để xem danh sách đã phát hành), Local Terminal bằng atl publish [appId|path] [--dry-run] hoặc webos publish. Hệ thống kiểm tra manifest, kiểm tra tĩnh, biên dịch 0 lỗi/0 cảnh báo, chạy thử giao diện, chạy toàn bộ kịch bản trong manifest.tests, đóng gói một tệp sạch bằng buildStoreArtifact (loại bỏ schedule/**, tests/**, *.webos-project.json, gắn integrity.sha256) và lưu phiên bản bất biến (HTTP 409 nếu trùng version).",
          "Giữ WebOS đang đăng nhập trên localhost khi chạy test. Vitest yêu cầu quét mới ~/Apps của phiên Supabase và báo lỗi nếu không nhận được dự án. Studio cũng báo lỗi nếu compiler trả về false dù không gửi chi tiết.",
        ],
      },
      {
        kind: "code",
        language: "json",
        code: `{
  "id": "hello",
  "entryFile": "main.atl",
  "files": { "main.atl": "Render(Text(\\\"Xin chào\\\"))" }
}`,
      },
    ],
  },
  {
    id: "mcp",
    title: "Kết nối MCP",
    summary: "Tra cứu SDK, biên dịch và chạy thử dự án bằng công cụ bên ngoài App Studio.",
    blocks: [
      {
        kind: "bullets",
        items: [
          "Chạy WebOS từ thư mục gốc với Node 24. GET /api/mcp trả metadata. Gửi JSON-RPC 2.0 qua POST /api/mcp với header Authorization: Bearer <token>. Dùng HTTPS khi truy cập từ xa.",
          "Trong .env.local, đặt token riêng theo quyền cần dùng rồi khởi động lại WebOS. WEBOS_MCP_READ_TOKEN cho phép đọc, WEBOS_MCP_PREVIEW_TOKEN thêm biên dịch và chạy thử, WEBOS_MCP_WRITE_TOKEN thêm tạo app, WEBOS_MCP_OVERWRITE_TOKEN thêm ghi đè app do MCP tạo.",
          "Với stdio, chạy node scripts/webos-mcp.mjs và cấp WEBOS_MCP_TOKEN qua môi trường của client. Giữ token ngoài mã nguồn và manifest.",
          "Đọc webos://docs/autolang-guide để xem hướng dẫn đầy đủ hoặc webos://sdk/autolang-api để tra khai báo SDK.",
          "Dùng get_autolang_guide để tìm hướng dẫn, list_autolang_apps để liệt kê app, compile_autolang để kiểm tra (partial: true cho mã đang viết dở) và run_autolang_preview để mô phỏng sự kiện.",
          "Để cập nhật, dùng read_autolang_app với public/<id>, rồi gọi create_autolang_app với id gốc, overwrite: true, expectedRevision bằng revision vừa đọc và toàn bộ cấu hình cùng tệp cần giữ. Nếu có xung đột, đọc lại và đối chiếu trước khi ghi.",
        ],
      },
    ],
  },
  {
    id: "vi-du",
    title: "Ví dụ hoàn chỉnh",
    summary: "Manifest + main.atl tối giản có state, callback trực tiếp, danh sách và hỗ trợ điện thoại.",
    blocks: [
      {
        kind: "code",
        language: "json",
        code: `{
  "id": "checklist",
  "name": "Danh sách việc",
  "version": "1.0.0",
  "author": { "name": "Studio User" },
  "engine": "autolang",
  "entry": "main.atl",
  "description": "Ghi việc nhanh và lưu trong AppData",
  "icon": "notebook",
  "supportsMobile": true,
  "permissions": { "ui": true, "notifications": true }
}`,
      },
      {
        kind: "code",
        language: "autolang",
        code: `@import("std/json")

class ChecklistApp extends Application {
    var input: String = ""
    var items: String[] = []

    constructor() {
        super()
        this.items = OsData.readJsonList<String>("items.json")
    }

    fun save() {
        OsData.writeJson("items.json", this.items)
    }

    @override
    fun onBuild(): Widget {
        val rows: Widget = if (this.items.size() == 0) {
            Muted("Chưa có việc nào.")
        } else {
            Items(this.items)
        }
        return Column([
            Title("Danh sách việc"),
            Input(
                label = "Việc mới",
                value = this.input,
                placeholder = "Nhập việc cần làm",
                onChange = { next -> this.input = next }
            ),
            Row([
                Button(label = "Thêm", modifier = Modifier(fill = 1), onClick = {
                    val clean = this.input.trim()
                    if (clean != "") {
                        this.items.add(clean)
                        this.input = ""
                        this.save()
                        Os.notify("Đã thêm việc")
                    }
                }),
                Button(label = "Xóa hết", tone = ButtonTone.GHOST, onClick = {
                    this.items = []
                    this.save()
                })
            ], gap = 8),
            Card("Hôm nay", [rows])
        ])
    }
}`,
      },
      {
        kind: "paragraph",
        text: "Dán hai tệp trên vào một dự án mới trong App Studio (hoặc thay nội dung dự án mẫu), bấm Chạy app để thử. Khi sẵn sàng, dùng Xuất gói dự án để chia sẻ hoặc nút chia sẻ trong App Store để lấy liên kết /share/checklist.",
      },
    ],
  },
];

/** Gộp toàn bộ văn bản docs để tìm kiếm/test không cần render. */
export function autolangDocsPlainText(): string {
  return AUTOLANG_DOC_SECTIONS.map((section) => {
    const parts: string[] = [section.title, section.summary];
    for (const block of section.blocks) {
      if (block.kind === "paragraph") parts.push(block.text);
      else if (block.kind === "bullets") parts.push(...block.items);
      else if (block.kind === "code") parts.push(block.code);
      else {
        parts.push(block.columns.join(" | "));
        for (const row of block.rows) parts.push(row.join(" | "));
      }
    }
    return parts.join("\n");
  }).join("\n");
}
