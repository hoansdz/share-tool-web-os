# `src/runtime/worker/engine/quickjs/` — engine QuickJS WASM

`QuickJSEngineAdapter` chạy ứng dụng JavaScript thuần trong cùng Web Worker sandbox với giới hạn bộ nhớ, stack và thời gian thực thi.

## Cách hoạt động

1. Dùng chung module `quickjs-emscripten` (`getQuickJS()`) toàn cục; mỗi app instance tạo một `QuickJSRuntime` riêng với giới hạn bộ nhớ (`manifest.limits.maxMemoryBytes`, sàn `8 MB`) và stack limit `1 MB`.
2. App có lớp kế thừa `Application` giữ một `QuickJSContext` suốt phiên (`onCreate` chạy một lần). Script thường chạy lại trong context mới ở mỗi `run()`/`dispatchEvent()`.
3. Global chỉ gồm native sinh từ `OS_SDK_SPECS` (`src/runtime/api`), object `os`/`ui` (cùng handler TS) và `console` nối vào log của app. Tham số thiếu được điền `default` từ spec.
4. `require` chỉ nạp được tệp `.js` nằm trong gói app. Mọi I/O đi qua `WorkerHostAPI`.
5. `runtime.setInterruptHandler(shouldInterruptAfterDeadline(...))` tôn trọng `timeoutMs`; bộ nhớ cũng được đo lại trong lúc chạy.
6. `Promise` và `async/await` được chạy hết trước khi kết thúc mỗi bước; promise bị từ chối không ai bắt sẽ thành lỗi của app.
7. Lỗi ghi loại, nội dung và vị trí tệp (ví dụ `(main.js:3)`). QuickJS không ghi số dòng khi lỗi ở dòng đầu hàm; khi đó thông báo ghi tên hàm và tên tệp.
8. Lớp `Application` nhận thêm `onTimer`, `onShortcut`, `onThemeChanged`, `onAppResult`, `onDialogResult` như bên Autolang. Sự kiện đến trước khi khởi động xong được xử lý sau `onCreate`.
9. Trả về `RunResult` giống Autolang; lỗi runtime/schema ghi vào nhật ký hệ thống (`src/lib/system-log.ts`).

## Hợp đồng và giới hạn

- Không gắn `fetch`, DOM, `window`, `document`, `localStorage`, `std` hay `process`.
- Lỗi hết thời gian/bộ nhớ trả `RunResult.error.kind = "limit"`, lỗi cú pháp trả `"compile"`.

## Kiểm thử

- `src/runtime/worker/engine/quickjs/QuickJSEngineAdapter.test.ts`
