# `src/runtime/worker/engine/` — adapter engine

| File | Vai trò |
| --- | --- |
| `factory.ts` | `createEngine(ctx)` — map `manifest.engine` → adapter; thêm engine = thêm một entry |
| `autolang/AutolangEngineAdapter.ts` | Engine Autolang (WASM, `autolang-compiler` 0.0.31) |
| `autolang/framework/`, `autolang/sdk/` | Module Autolang, mỗi module một tệp; xem [README](autolang/README.md) |
| `quickjs/QuickJSEngineAdapter.ts` | Engine QuickJS (WASM, `quickjs-emscripten`), sandbox + memory/stack/timeout limit |

## API app (`src/runtime/api/`)

API được viết bằng TypeScript; engine chỉ bind nó:

- `os-api.ts` — `createOsApi(host)` (object năng lực) + bind `os_*` cho Autolang.
- `ui-api.ts` — `uiApi` (builder schema thuần TS) + bind `ui_*`.
- `native-spec.ts` — sinh khai báo `@native` từ spec, bind method, kiểm tra tính nhất quán.
- `os-sdk.ts` — `createOsSdkMethods(host)`: gộp binding của spec và của mọi module trong `autolang/sdk/`.

Muốn thêm một dịch vụ hoặc widget Autolang: tạo một tệp module và thêm một dòng vào registry, theo mục "Mở rộng SDK" trong [README](autolang/README.md).

## Hợp đồng `RuntimeEngine`

```ts
init(): Promise<RunResult>              // chỉ compile
run(): Promise<RunResult>               // chạy script đã compile
dispatchEvent(event): Promise<RunResult> // set event trong host rồi run
destroy(): void
```

`init()` **không** chạy script: shell cần bọc lần chạy đầu trong watchdog (`manifest.limits.timeoutMs`). Đây là lý do `ShellToWorker` có message `run` riêng.

`RunResult.error.kind`: `compile` (lỗi cú pháp/compile), `runtime` (exception trong script), `limit` (watchdog), `internal`.
