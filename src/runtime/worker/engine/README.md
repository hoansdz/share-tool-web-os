# `src/runtime/worker/engine/` — adapter engine

Ánh xạ `manifest.engine` sang engine thực thi tương ứng (`autolang`, `quickjs`) và gắn API từ `src/runtime/api/`.

## Nội dung

| Tệp / Thư mục | Vai trò |
| --- | --- |
| `factory.ts` | `createEngine(ctx)` — map `manifest.engine` → adapter; thêm engine là thêm một mục |
| `autolang/AutolangEngineAdapter.ts` | Engine Autolang (WASM, `autolang-compiler` `0.0.39`) — xem [autolang/README.md](autolang/README.md) |
| `quickjs/QuickJSEngineAdapter.ts` | Engine QuickJS (WASM, `quickjs-emscripten`), sandbox kèm giới hạn bộ nhớ/stack/timeout — xem [quickjs/README.md](quickjs/README.md) |

## Cách hoạt động

API ứng dụng nằm ở [src/runtime/api/](../../api/README.md); engine chỉ gắn kết native binding từ lõi TypeScript đó.

## Hợp đồng và giới hạn

```ts
init(): Promise<RunResult>               // chỉ compile
run(): Promise<RunResult>                // chạy script đã compile
dispatchEvent(event): Promise<RunResult> // đặt event trong host rồi run
destroy(): void
```

- `init()` không chạy script để shell bọc lần chạy đầu trong watchdog (`manifest.limits.timeoutMs`).
- `RunResult.error.kind`: `compile` (lỗi cú pháp/compile), `runtime` (exception trong script), `limit` (watchdog), `internal`.
