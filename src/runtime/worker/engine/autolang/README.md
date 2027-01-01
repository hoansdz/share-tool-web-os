# `src/runtime/worker/engine/autolang/` — engine Autolang WASM

Adapter thực thi ứng dụng Autolang bằng `autolang-compiler` (`0.0.41`) bên trong Web Worker, nạp module `framework/` và `sdk/` với thư viện `file`/`http` mặc định đã tắt.

## Nội dung

| Tệp / Thư mục | Vai trò |
| --- | --- |
| `AutolangEngineAdapter.ts` | `ACompiler.create()` → `validateModuleImports(...)` → `registerAutolangModules(...)` → `compile()`; `run()` gọi `compiler.run()`, ưu tiên `getStructuredDiagnostics()`, `takeOutput()` và `getExecutionReport()` khi trình biên dịch hỗ trợ `0.0.40+` (tự phân loại lỗi giới hạn `kind: "limit"`) |
| `compiler-compat.ts` | Lớp tương thích `autolang-compiler` `0.0.41` (cấu hình `wasmUrl: "/wasm/autolang.wasm"` cho trình duyệt/Web Worker, chẩn đoán `AL_*`, `ExecutionReport`, `takeOutput`, `requestCancel`, `disposeAnalysis(id)`, chuẩn hóa `AL_LINT_*`, định dạng, code actions, phân tích phụ thuộc/quyền/side-effect, xuất schema API) |
| `compiler-compat.test.ts` | Kiểm thử lớp tương thích `0.0.40+` và fallback `0.0.39` |
| `framework/` | Module `app/*`, `ui/*`, bộ giải quyết `@import` và registry thống nhất — xem [framework/README.md](framework/README.md) |
| `sdk/` | Các module dịch vụ hệ thống `os/*` — xem [sdk/README.md](sdk/README.md) |
| `modules.test.ts` | Kiểm tra registry, phụ thuộc, khai báo lớp, native binding và mô tả dịch vụ |
| `os_sdk_ui.test.ts` | Biên dịch app mẫu thật bằng `registerAutolangModules`, kiểm tra schema và escape |
| `sdk-behavior.test.ts` | Chạy app trên engine thật và kiểm tra sự kiện (`MenuItem.onSelect`, `AppBar`/`Banner`, `OsState.get`, `Items`, `try/catch`) |

## Cách hoạt động

### Giữ app sống (`keepAlive`)

App có `"keepAlive": true` trong manifest chỉ chạy chương trình một lần. Sau đó adapter gọi `__os_handle()` qua `callFunction`: `__os_fire` gọi callback đã đăng ký ở lần dựng gần nhất, lưu các trường `rememberSaveable` rồi dựng giao diện một lần. Widget đăng ký callback bằng `__os_on` / `__os_on_match` khi `__os_dispatch_active != 0` (`0`: chỉ vẽ, `1`: chạy ngay khi dựng, `2`: giữ lại để gọi sau).

Adapter bỏ chương trình bằng `releaseProgram()` khi sự kiện lỗi, hoặc khi bộ nhớ vẫn quá nửa `maxMemoryBytes` sau `collectGarbage()`; sự kiện kế tiếp chạy lại từ giá trị đã lưu. `OsUi.skipRender()` đặt cờ `__os_skip_render` để `__os_handle()` bỏ qua bước dựng của sự kiện đó.

### Lưu trạng thái tự động (`rememberSaveable`)

Khai báo trường trên một dòng trong lớp `Application` ở `main.atl`, ví dụ `var count = rememberSaveable("count", 0)`. Trình chạy đọc lại giá trị khi tạo đối tượng và lưu sau mỗi lượt chạy thành công. Sự kiện bị lỗi giữa chừng không ghi gì. Hỗ trợ `Int`, `Boolean`, `Double`, `String`, `String[]`, `Int[]`, lớp dữ liệu và `Array<Lớp>`. Khóa dài tối đa `59` ký tự ASCII (`[A-Za-z0-9._:-]`), tiền tố `save:` dành riêng cho AppData. Khi thiếu OPFS, trạng thái chỉ tồn tại trong bộ nhớ tạm. Mã khôi phục JSON chèn trên cùng một dòng nên số dòng trong lỗi khớp tệp gốc; khung lệnh ẩn của hệ thống được lọc khỏi call stack.

### Scheduler và `OsTheme`

- `sdk/scheduler.ts` và `sdk/cloud.ts` lấy khai báo từ `src/runtime/autolang/scheduler/sdk/`. Adapter chỉ đăng ký thêm API sinh riêng cho dự án có `schedule/`.
- `OsTheme` mặc định báo nền sáng, khớp giao diện WebOS.

### Mở rộng SDK

1. Tạo tệp trong `sdk/` (dịch vụ) hoặc `framework/ui/` (widget) bằng `defineAutolangModule`.
2. Thêm hằng vừa tạo vào `sdk/registry.ts` hoặc `framework/registry.ts`.
3. Widget dùng builder có sẵn thì khai báo native bằng `specNatives("TenNative")` và thêm builder trong `src/runtime/api/ui-api.ts`.
4. Nếu cần quyền mới, thêm vào `permissions` trong `src/runtime/contracts/manifest.ts` và kiểm tra trong `WorkerHostAPI`.
5. Thêm dịch vụ vào bảng `api` trong `src/apps/native/studio/autolang-docs.ts`, rồi chạy `npm run test:autolang`.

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

## Hợp đồng và giới hạn

### Cấu hình cố định

```ts
libraries: { file: { enabled: false }, http: { enabled: false } }
```

- Không gọi `loadBuiltInLibraries()`: `file`/`http` built-in bị tắt, tool chỉ thấy module trong `framework/` và `sdk/`.
- Giới hạn `maxOpcodeCount` và `maxMemoryBytes` lấy từ manifest; exception lấy qua `compiler.hasException()`; `enableGC: true` thu hồi đối tượng tham chiếu vòng.

### ABI của compiler (`0.0.41`)

- Hàm native top-level nhận đúng tham số khai báo, không có `thisArg` (implementation JS dùng rest parameter, `args[0]` là tham số đầu).
- Hàm khai báo `Void` phải `return undefined` (trả `null` sẽ lỗi).
- `String` trả `string`; `Int`/`Double` trả `number`; `String[]` nhận/trả `string[]` thật.
- Khai báo `@native` hỗ trợ default argument; compiler điền default trước khi gọi native.
- Tên hàm native phải khớp chính xác giữa khai báo `@native` và binding; thiếu binding thì app dừng ngay khi nạp.
- Trong chuỗi `"""…"""`, `$var`/`${expr}` không được nội suy khi ký tự ngay trước là `"`. Dùng placeholder + `replace` với `os_json_escape` khi tự ghép JSON.

## Kiểm thử

- `src/runtime/worker/engine/autolang/modules.test.ts`
- `src/runtime/worker/engine/autolang/os_sdk_ui.test.ts`
- `src/runtime/worker/engine/autolang/sdk-behavior.test.ts`
- `src/runtime/worker/engine/autolang/keep-alive.test.ts`
- `src/runtime/worker/engine/autolang/gc.test.ts`
