# `src/runtime/worker/engine/autolang/` — engine Autolang WASM

| File | Vai trò |
| --- | --- |
| `AutolangEngineAdapter.ts` | `ACompiler.create()` → `validateModuleImports(...)` → `registerAutolangModules(...)` → `compile()`; `run()` gọi `compiler.run()` |
| `framework/` | Registry, resolver (`@import` tự giải quyết phụ thuộc, mỗi module nạp đúng một lần, cấm `app/all`), `core.ts`, `lifecycle.ts`, `saveable.ts`, `terminal.ts` và các module giao diện `ui/basic`, `ui/layout`, `ui/input` (mặc định `autoImport: true`) cùng `ui/navigation`, `ui/forms`, `ui/data`, `ui/overlay`, `ui/editor`, `ui/calendar`, `ui/chart`, `ui/canvas`, `ui/media` (phải khai báo `@import`) |
| `sdk/` | Registry và module dịch vụ hệ thống: `os/core`, `os/storage`, `os/time`, `os/theme` (mặc định `autoImport: true`) cùng `os/fs`, `os/db`, `os/net`, `os/schedule`, `os/dialog`, `os/editor`, `os/clipboard`, `os/keyboard`, `os/env` (phải khai báo `@import`) |
| `autolang-design-system.ts` | Nguồn định nghĩa các enum (`ButtonSize`, `Overflow`, `Cursor`, `ChartType`), `Theme`, `ModifierEx` và widget Design System được tách vào từng module `framework/ui/*` |
| `os_sdk.auto.ts` | Adapter mỏng: re-export `OS_SDK_SOURCE` + `createOsSdkMethods(host)` từ `src/runtime/api` |
| `os_sdk_ui.test.ts` | Compile các app mẫu thật bằng `registerAutolangModules`, validate schema + kiểm tra escape |
| `sdk-behavior.test.ts` | Chạy app trên engine thật và gửi sự kiện: `MenuItem.onSelect`, nút của `AppBar`/`Banner`, `OsState.get`, `Items`, `try/catch` |

## Cấu hình cố định

```ts
libraries: { file: { enabled: false }, http: { enabled: false } }
```

Không gọi `loadBuiltInLibraries()`: file/http built-in bị tắt, tool chỉ thấy `os_sdk` với `autoImport: true`. WASM (~6.4 MB base64) nằm trong `dist/index.mjs` của package, nạp bằng `import()` động nên không nằm trên critical path của shell.

Giới hạn: `maxOpcodeCount` + `maxMemoryBytes` từ manifest; exception lấy qua `compiler.hasException()`.

## ABI phải nhớ (0.0.31)

1. Hàm native top-level nhận **đúng tham số khai báo**, không có `thisArg` (khác ví dụ method trong README của package). Vì vậy implementation JS dùng rest parameter và `args[0]` là tham số đầu tiên.
2. Hàm khai báo `Void` phải `return undefined` — trả `null` sẽ lỗi `Void function should not return a value`.
3. `String` native trả về `string`; `Int`/`Double` trả về `number`; `String[]` nhận và trả về `string[]` thật (đã kiểm chứng: phần tử là string, `Array.isArray === true`).
4. Khai báo `@native` **hỗ trợ default argument** (`tone: String = "primary"`). Compiler điền default trước khi gọi native, nên JS luôn nhận đủ tham số.
5. Tên hàm native **khớp đúng** tên trong `OS_SDK_SOURCE`.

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

`OS_SDK_SOURCE` chỉ còn **khai báo `@native`** sinh tự động từ spec TS. Toàn bộ builder nằm trong `src/runtime/api/ui-api.ts`:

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

## Thêm một native mới

1. Thêm spec trong `src/runtime/api/os-api.ts` (năng lực) hoặc `ui-api.ts` (UI).
2. Khai báo `params`/`returns` đúng kiểu Autolang; handler nhận `(host, args)`.
3. Nếu native mở quyền mới → thêm field vào `permissions` trong `contracts/manifest.ts` và kiểm tra trong `WorkerHostAPI`.
4. Cập nhật `public/apps/README.md` (tài liệu cho người viết app).
5. Chạy `npx tsc --noEmit` + `npm test`: test sẽ báo nếu spec trùng tên, default sai vị trí, hoặc khai báo không sinh ra.

### Lưu trạng thái tự động

Khai báo trường trên một dòng trong lớp Application tự khởi chạy ở main.atl, ví dụ `var count = rememberSaveable("count", 0)`. Trình chạy đọc lại giá trị khi tạo đối tượng và lưu sau mỗi lần dựng giao diện. Hỗ trợ Int, Boolean, Double và String. Khóa riêng của từng trường dài tối đa 59 ký tự ASCII gồm chữ, số, dấu chấm, gạch dưới, gạch ngang hoặc dấu hai chấm. Tiền tố `save:` được dành cho các giá trị JSON này trong AppData. Khi trình duyệt không cung cấp OPFS, trạng thái chỉ tồn tại trong bộ nhớ tạm.


## Scheduler

Adapter đăng ký binding của os/scheduler bằng tham số methods của registerBuiltInLibrary.

## `rememberSaveable` và vị trí lỗi

- `rememberSaveable` hoạt động cả trong app lai (tự khai báo điểm chạy và tự lưu trạng thái).
- Mã khôi phục JSON được chèn trên cùng một dòng, nên số dòng trong lỗi khớp với tệp gốc.
- Khung lệnh của phần chạy ẩn do hệ thống thêm vào bị lọc khỏi call stack.
- `OsTheme` mặc định báo nền sáng, khớp với giao diện WebOS.
