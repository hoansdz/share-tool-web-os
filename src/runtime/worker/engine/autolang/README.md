# `src/runtime/worker/engine/autolang/` — engine Autolang WASM

| File | Vai trò |
| --- | --- |
| `AutolangEngineAdapter.ts` | `ACompiler.create()` → `validateModuleImports(...)` → `registerAutolangModules(...)` → `compile()`; `run()` gọi `compiler.run()` |
| `framework/` | `define.ts` (`defineAutolangModule`, `specNatives`), `registry.ts`, `resolver.ts` (`@import` tự giải quyết phụ thuộc, mỗi module nạp đúng một lần, cấm `app/all`), `core.ts`, `terminal.ts` và các module giao diện `ui/basic`, `ui/layout`, `ui/input` (mặc định `autoImport: true`) cùng `async-methods.ts` (sinh bản `*Async` cho hàm mạng của dịch vụ) và `ui/navigation`, `ui/forms`, `ui/data`, `ui/overlay`, `ui/editor`, `ui/calendar`, `ui/chart`, `ui/canvas`, `ui/media` (phải khai báo `@import`) |
| `sdk/` | Module dịch vụ hệ thống: `os/core`, `os/storage`, `os/intent`, `os/time`, `os/theme`, `os/async`, `os/scheduler` (mặc định `autoImport: true`) cùng `os/fs`, `os/db`, `os/net`, `os/schedule`, `os/dialog`, `os/editor`, `os/clipboard`, `os/keyboard`, `os/env`, `os/cloud`, `os/ai` (phải khai báo `@import`). Mỗi tệp chứa trọn khai báo Autolang, binding và mô tả của module |
| `modules.test.ts` | Kiểm tra mọi module: id không trùng, phụ thuộc tồn tại, mỗi lớp khai báo một lần, native khớp binding, dịch vụ có mô tả, tệp mới đã vào registry |
| `os_sdk_ui.test.ts` | Compile các app mẫu thật bằng `registerAutolangModules`, validate schema + kiểm tra escape |
| `sdk-behavior.test.ts` | Chạy app trên engine thật và gửi sự kiện: `MenuItem.onSelect`, nút của `AppBar`/`Banner`, `OsState.get`, `Items`, `try/catch` |

## Cấu hình cố định

```ts
libraries: { file: { enabled: false }, http: { enabled: false } }
```

Không gọi `loadBuiltInLibraries()`: file/http built-in bị tắt, tool chỉ thấy các module trong `framework/` và `sdk/`. WASM (~6.4 MB base64) nằm trong `dist/index.mjs` của package, nạp bằng `import()` động nên không nằm trên critical path của shell.

Giới hạn: `maxOpcodeCount` + `maxMemoryBytes` từ manifest; exception lấy qua `compiler.hasException()`. `enableGC: true` cho phép thu hồi các đối tượng tham chiếu vòng khi sắp chạm giới hạn bộ nhớ (kiểm tra bằng `gc.test.ts`).

## ABI phải nhớ (0.0.31)

1. Hàm native top-level nhận **đúng tham số khai báo**, không có `thisArg` (khác ví dụ method trong README của package). Vì vậy implementation JS dùng rest parameter và `args[0]` là tham số đầu tiên.
2. Hàm khai báo `Void` phải `return undefined` — trả `null` sẽ lỗi `Void function should not return a value`.
3. `String` native trả về `string`; `Int`/`Double` trả về `number`; `String[]` nhận và trả về `string[]` thật (đã kiểm chứng: phần tử là string, `Array.isArray === true`).
4. Khai báo `@native` **hỗ trợ default argument** (`tone: String = "primary"`). Compiler điền default trước khi gọi native, nên JS luôn nhận đủ tham số.
5. Tên hàm native **khớp đúng** tên trong khai báo `@native` của module. Thiếu binding thì app dừng ngay khi nạp, không chờ tới lúc gọi.

## Bẫy chuỗi trong raw string

Trong Autolang 0.0.31, chuỗi `"""…"""` có nội suy `$var`/`${expr}`, **nhưng không nội suy khi ký tự ngay trước là dấu `"`**. Vì JSON luôn có `"value":"…"`, mẫu sau sẽ in ra literal `${x}`:

```autolang
"""{"value":"${x}"}"""   // ❌ in ra ${x}
```

Cách đúng — placeholder + `replace` với `os_json_escape` (an toàn injection, template vẫn đọc được):

```autolang
val tpl = """{"value":"__X__"}"""
val schema = tpl.replace("__X__", os_json_escape(x))
```

Đã kiểm chứng bằng script chạy trực tiếp `autolang-compiler`; xem `public/apps/README.md`. App mẫu giờ dùng bộ `ui_*` nên không còn cần placeholder — section này chỉ còn giá trị khi viết JSON tay.

## UI library — Compose-style surface, hiện thực bằng TypeScript

Khai báo `@native` của widget sinh từ spec TS bằng `specNatives(...)`. Toàn bộ builder nằm trong `src/runtime/api/ui-api.ts`:

- `uiApi.*` là hàm thuần TS trả chuỗi JSON schema; `JSON.stringify` lo escape.
- `UI_SPECS_BASE` bind các tên cũ `ui_*`; `COMPOSE_UI_SPECS` là alias viết hoa (`Row`, `TextArea`, `Button`, …) trỏ cùng handler.
- `UI_SPECS = base + alias`, nên hai surface không bao giờ lệch nhau.
- `Render(children)` gộp `os_ui_render(Page(children))`; `Clicked(id)` / `Changed(id)` trả `Boolean` cho `if`.
- `Row(children, gap = 8)` và `Column(children, gap = 10)` nhận khoảng cách ngay trên builder.
- Mọi builder nhận `modifier: String = ""`; `Modifier(padding, fill, width, rounded, align, background, color, textAlign, fontSize, fontWeight, height, margin, border, borderColor, shadow, opacity, fillMaxWidth, fillMaxHeight, aspectRatio)` sinh object style đã whitelist trong `contracts/ui.ts`, renderer áp lên chính node đó.
- Con của `Row`/`Column`/`Card`/`Page` là `String[]` các node đã serialize; `Table` nhận `String[]` row từ `Cells`.
- `ui_quote`/`ui_strings`/`ui_children`/`ui_flag` vẫn là native TS, giữ tên cũ để app cũ không phải sửa.
- Autolang hỗ trợ named arguments, function type và trailing lambda (đã kiểm chứng bằng compiler); app mẫu dùng named args cho dễ đọc.

Mẫu tối thiểu:

```autolang
Render([
    Title("Note"),
    TextArea(id = "editor", label = "Nội dung", value = text, rows = 10),
    Row([
        Button(id = "save", label = "Lưu ngay", modifier = Modifier(fill = 1)),
        Button(id = "env", label = "Env ảo", tone = "ghost")
    ])
])
```

Danh sách đầy đủ ở `public/apps/README.md`. Khi thêm helper: thêm hàm vào `uiApi`, thêm một entry `builder(...)` trong `UI_SPECS_BASE`, rồi thêm alias vào `COMPOSE_UI_SPECS` nếu muốn tên Compose-style; test tổng hợp trong `os_sdk_ui.test.ts` sẽ compile cả hai surface.

## Mở rộng SDK

Thêm một dịch vụ hoặc nhóm widget là tạo một tệp và thêm một dòng vào registry:

```ts
// sdk/weather.ts
export const OS_WEATHER = defineAutolangModule({
  id: "os/weather",
  category: "os",
  autoImport: false,
  description: "Dự báo thời tiết: OsWeather",
  deps: ["os/core"],
  services: { OsWeather: "Đọc dự báo thời tiết." },
  source: `
@no_constructor
class OsWeather {
    @native("weather_today")
    static fun today(city: String): String
}`,
  natives: ({ host }) => ({ weather_today: (city: string) => host.weather.today(city) }),
});
```

1. Tạo tệp trong `sdk/` (dịch vụ) hoặc `framework/ui/` (widget).
2. Thêm hằng vừa tạo vào `sdk/registry.ts` hoặc `framework/registry.ts`. Engine, App Studio, gợi ý mã và tài liệu tự động đều đọc từ đây.
3. Widget dùng builder có sẵn thì khai báo native bằng `specNatives("TenNative")` và thêm builder trong `src/runtime/api/ui-api.ts`.
4. Nếu cần quyền mới, thêm vào `permissions` trong `contracts/manifest.ts` và kiểm tra trong `WorkerHostAPI`.
5. Thêm dịch vụ vào bảng `api` trong `autolang-docs.ts`, rồi chạy `npm run test:autolang`. Bộ thử báo nếu quên registry, thiếu binding, trùng tên hoặc thiếu tài liệu.

### Giữ app sống (`keepAlive`)

App có `"keepAlive": true` trong manifest chỉ chạy chương trình một lần. Sau đó adapter gọi `__os_handle()` qua `callFunction`: `__os_fire` gọi callback đã đăng ký ở lần dựng gần nhất, lưu các trường `rememberSaveable` rồi dựng giao diện một lần. Widget đăng ký callback bằng `__os_on` / `__os_on_match` khi `__os_dispatch_active != 0` (0: chỉ vẽ, 1: chạy ngay khi dựng, 2: giữ lại để gọi sau).

Adapter bỏ chương trình bằng `releaseProgram()` khi sự kiện lỗi, hoặc khi bộ nhớ vẫn quá nửa `maxMemoryBytes` sau `collectGarbage()`; sự kiện kế tiếp chạy lại từ giá trị đã lưu. Bước kiểm tra bộ nhớ là cần thiết vì compiler 0.0.39 không giải phóng giá trị cũ khi gán lại một trường của đối tượng. Kiểm thử: `keep-alive.test.ts`.

`OsUi.skipRender()` đặt cờ `__os_skip_render`; `__os_handle()` bỏ qua bước dựng của sự kiện đó. Lần chạy đầu và lần chạy lại sau lỗi luôn dựng, vì lúc đó chưa có callback nào được đăng ký.

### Lưu trạng thái tự động

Khai báo trường trên một dòng trong lớp Application tự khởi chạy ở main.atl, ví dụ `var count = rememberSaveable("count", 0)`. Trình chạy đọc lại giá trị khi tạo đối tượng và lưu sau mỗi lượt chạy thành công. Sự kiện bị lỗi giữa chừng không ghi gì, nên trạng thái hỏng không theo app sang lần mở sau. Hỗ trợ Int, Boolean, Double, String, String[], Int[], lớp dữ liệu và Array<Lớp>. Khai báo sai chỗ, sai dạng hoặc trùng khóa bị báo lỗi biên dịch tại đúng dòng (`explainAutolangMessage`). Khóa riêng của từng trường dài tối đa 59 ký tự ASCII gồm chữ, số, dấu chấm, gạch dưới, gạch ngang hoặc dấu hai chấm. Tiền tố `save:` được dành cho các giá trị JSON này trong AppData. Khi trình duyệt không cung cấp OPFS, trạng thái chỉ tồn tại trong bộ nhớ tạm.


## Scheduler

`sdk/scheduler.ts` và `sdk/cloud.ts` lấy khai báo từ `src/runtime/autolang/scheduler/sdk/`. Adapter chỉ đăng ký thêm API sinh riêng cho từng dự án có thư mục `schedule/`.

## `rememberSaveable` và vị trí lỗi

- `rememberSaveable` hoạt động cả trong app lai (tự khai báo điểm chạy và tự lưu trạng thái).
- Mã khôi phục JSON được chèn trên cùng một dòng, nên số dòng trong lỗi khớp với tệp gốc.
- Khung lệnh của phần chạy ẩn do hệ thống thêm vào bị lọc khỏi call stack.
- `OsTheme` mặc định báo nền sáng, khớp với giao diện WebOS.
