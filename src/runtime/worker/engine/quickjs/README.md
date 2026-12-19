# `src/runtime/worker/engine/quickjs/` — engine QuickJS WASM

`QuickJSEngineAdapter` chạy app JavaScript thuần trong **cùng Worker sandbox** của app, không thêm quyền gì mới:

1. Dùng chung module `quickjs-emscripten` (`getQuickJS()`) toàn cục; mỗi app instance tạo một `QuickJSRuntime` riêng với memory limit (`manifest.limits.maxMemoryBytes`, sàn 8 MB cho runtime) và stack limit 1 MB.
2. Mỗi lần `run()`/`dispatchEvent()` tạo `QuickJSContext` mới, cài global rồi đánh giá toàn bộ source. App chạy lại cả script mỗi sự kiện giống Autolang; context mới tránh lỗi khai báo lại `const`.
3. Global chỉ gồm các native sinh từ `OS_SDK_SPECS` trong `src/runtime/api` (`os_*`, `ui_*`, alias Compose), object `os`/`ui` (cùng handler TS), và `console` nối vào log của app. Tham số thiếu được pad `default` từ spec để khớp Autolang.
4. Không gắn host object nào khác: không `fetch`, DOM, `window`, `document`, `localStorage`, `std`, `require`, `process`. Mọi I/O đi qua `WorkerHostAPI` và kiểm tra quyền như mọi engine.
5. `runtime.setInterruptHandler(shouldInterruptAfterDeadline(...))` tôn trọng `timeoutMs`; lỗi hết thời gian/bộ nhớ trả `RunResult.error.kind = "limit"`, syntax error trả `"compile"`. Watchdog main thread vẫn là chốt cuối.
6. Trả về `RunResult` giống Autolang để shell không cần biết engine nào; lỗi runtime/schema được báo về `useErrorStore` như cả app Autolang.

Kiểm thử nằm ở `QuickJSEngineAdapter.test.ts`: chạy app `quickjs-lab` và validate schema, lỗi cú pháp, default argument, cô lập global, và vòng lặp vô hạn bị cắt theo deadline.
