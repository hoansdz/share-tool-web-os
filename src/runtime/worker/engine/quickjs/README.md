# `src/runtime/worker/engine/quickjs/` — engine QuickJS WASM

`QuickJSEngineAdapter` chạy app JavaScript thuần trong **cùng Worker sandbox** của app, không thêm quyền gì mới:

1. Dùng chung module `quickjs-emscripten` (`getQuickJS()`) toàn cục; mỗi app instance tạo một `QuickJSRuntime` riêng với memory limit (`manifest.limits.maxMemoryBytes`, sàn 8 MB cho runtime) và stack limit 1 MB.
2. App có lớp kế thừa `Application` giữ một `QuickJSContext` suốt phiên: biến trong lớp còn nguyên giữa các sự kiện, `onCreate` chạy một lần. Script thường (không có lớp) chạy lại toàn bộ source trong context mới ở mỗi `run()`/`dispatchEvent()`.
3. Global chỉ gồm các native sinh từ `OS_SDK_SPECS` trong `src/runtime/api` (`os_*`, `ui_*`, alias Compose), object `os`/`ui` (cùng handler TS), và `console` nối vào log của app. Tham số thiếu được pad `default` từ spec để khớp Autolang.
4. Không gắn host object nào khác: không `fetch`, DOM, `window`, `document`, `localStorage`, `std`, `process`. `require` chỉ nạp được các tệp `.js` nằm trong gói app. Mọi I/O đi qua `WorkerHostAPI` và kiểm tra quyền như mọi engine.
5. `runtime.setInterruptHandler(shouldInterruptAfterDeadline(...))` tôn trọng `timeoutMs`; lỗi hết thời gian/bộ nhớ trả `RunResult.error.kind = "limit"`, syntax error trả `"compile"`. Watchdog main thread vẫn là chốt cuối.
   Bộ nhớ cũng được đo lại trong lúc chạy, nên app cấp phát liên tục bị dừng trước khi hết giờ.
6. `Promise` và `async/await` được chạy hết trước khi kết thúc mỗi bước (khởi động, sự kiện, dựng màn hình, lưu). Promise bị từ chối mà không ai bắt sẽ thành lỗi của app.
7. Lỗi ghi loại lỗi, nội dung và vị trí trong tệp của app, ví dụ `(main.js:3)`. QuickJS không ghi số dòng khi lỗi ở dòng đầu của một hàm; khi đó thông báo ghi tên hàm và tên tệp.
8. Lớp `Application` nhận thêm `onTimer`, `onShortcut`, `onThemeChanged`, `onAppResult`, `onDialogResult` như bên Autolang. Sự kiện đến trước khi app khởi động xong được xử lý sau `onCreate`.
9. Trả về `RunResult` giống Autolang để shell không cần biết engine nào; lỗi runtime/schema được ghi vào nhật ký hệ thống (`src/lib/system-log.ts`) như cả app Autolang.

Kiểm thử nằm ở `QuickJSEngineAdapter.test.ts`: chạy app `quickjs-lab` và validate schema, lỗi cú pháp, default argument, cô lập global, vòng lặp vô hạn bị cắt theo deadline, promise, giới hạn bộ nhớ và vị trí lỗi.
