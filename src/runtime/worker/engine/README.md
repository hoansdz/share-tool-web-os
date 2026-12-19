# `src/runtime/worker/engine/` — adapter engine

| File | Vai trò |
| --- | --- |
| `factory.ts` | `createEngine(ctx)` — map `manifest.engine` → adapter; thêm engine = thêm một entry |
| `autolang/AutolangEngineAdapter.ts` | Engine Autolang (WASM, `autolang-compiler` 0.0.31) |
| `autolang/os_sdk.auto.ts` | Adapter mỏng: re-export `OS_SDK_SOURCE` + `createOsSdkMethods` từ `src/runtime/api` |
| `quickjs/QuickJSEngineAdapter.ts` | Engine QuickJS (WASM, `quickjs-emscripten`), sandbox + memory/stack/timeout limit |

## API app (`src/runtime/api/`)

API được viết bằng TypeScript; engine chỉ bind nó:

- `os-api.ts` — `createOsApi(host)` (object năng lực) + bind `os_*` cho Autolang.
- `ui-api.ts` — `uiApi` (builder schema thuần TS) + bind `ui_*`.
- `native-spec.ts` — sinh khai báo `@native` từ spec, bind method, kiểm tra tính nhất quán.
- `os-sdk.ts` — `OS_SDK_SOURCE` (khai báo sinh tự động) + `createOsSdkMethods(host)`.

Muốn thêm một hàm cho app: thêm đúng một spec trong `os-api.ts`; với UI, thêm vào `UI_SPECS_BASE` và một alias Compose-style trong `COMPOSE_UI_SPECS`. Không viết Autolang.

## Hợp đồng `RuntimeEngine`

```ts
init(): Promise<RunResult>              // chỉ compile
run(): Promise<RunResult>               // chạy script đã compile
dispatchEvent(event): Promise<RunResult> // set event trong host rồi run
destroy(): void
```

`init()` **không** chạy script: shell cần bọc lần chạy đầu trong watchdog (`manifest.limits.timeoutMs`). Đây là lý do `ShellToWorker` có message `run` riêng.

`RunResult.error.kind`: `compile` (lỗi cú pháp/compile), `runtime` (exception trong script), `limit` (watchdog), `internal`.
