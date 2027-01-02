# `src/runtime/autolang/scheduler/transport/` — lớp vận chuyển Scheduler

Chứa native binding, HTTP client, SSE client và bộ thực thi cục bộ cho Autolang Scheduler.

## Nội dung

- `native-bindings.ts`: dùng `host.scheduler` nếu có; thiếu bridge thì trả giá trị rỗng.
- `http-transport.ts`: báo mã HTTP khi máy chủ trả trang lỗi HTML và báo lỗi khi phản hồi thành công không phải JSON hợp lệ.
- `http-transport.ts` có `listExports()` và `changeExport("enable" | "disable" | "rotate", projectId, schedule)` cho link API của lịch; chỉ `rotate` đổi khóa.
- `sse-client.ts`: chỉ polling khi mất kết nối; sự kiện `error` từ máy chủ vẫn chuyển tới `onEvent` và không bật polling; khi nối lại sẽ gọi `onPollFallback` một lần để lấy phần đã lỡ.
- `local-executor.ts`: bật bộ dọn rác Autolang (`enableGC`), giống app và máy chủ Go, để đối tượng tham chiếu vòng không làm lịch hết bộ nhớ; tự gọi `requestCancel()` khi quá hạn hoặc nhận tín hiệu hủy, ưu tiên `takeOutput()` và phân loại `CANCELLED`/`TIMEOUT` qua `getExecutionReport()` khi chạy trên `0.0.40+`.
