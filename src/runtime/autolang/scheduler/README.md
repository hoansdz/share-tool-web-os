# `src/runtime/autolang/scheduler/` — WebOS Autolang Scheduler

Cung cấp nền tảng biên dịch, sinh mã tự động và thực thi tách biệt cho các chương trình nền (`schedule/*.atl`) của ứng dụng Autolang. Khác với **Reminders** (`src/lib/app-scheduler.ts`) chỉ dành cho nhắc nhở phía client.

## Nội dung

| Thư mục / Tệp | Vai trò |
| --- | --- |
| `contracts/` | Kiểu dữ liệu chung cho manifest, cấu hình thực thi, trạng thái lượt chạy, nhật ký và chẩn đoán (`types.ts`) |
| `schema/` | Phân tích JSON Schema sang mô hình nội bộ (`parser.ts`) và xác thực lúc chạy (`validator.ts`) |
| `manifest/` | Phân tích JSON AST phát hiện khóa trùng (`SCH010`), chuẩn hóa cú pháp rút gọn, xác thực `<name>.manifest.json` (`SCH001`–`SCH012`), khám phá `schedule/` & `shared/` (`SCH011`) và kiểm tra ranh giới import (`boundaries.ts`) |
| `codegen/` | Sinh mã trong bộ nhớ cho Client Builder SDK (`Scheduler.<script>(...).start/last/lastOrStart` và các bản `*Async`, `getInfo()` hỏi lại trạng thái, `Scheduler.get<Script>()`) và Server SDK (`getInput()`, `setOutput()`). Lớp sinh ra đều là `@json`; script không có manifest nhận `getInput(): Json` |
| `sdk/` | Các dịch vụ theo target: `sdk/client/os-scheduler.ts` (`OsScheduler`, `ScheduleTrigger`), `sdk/server/os-task.ts` (`OsTask`), `sdk/server/os-temp.ts` (`OsTemp`), `sdk/server/os-cache.ts` (`OsCache`), `sdk/shared/os-cloud.ts` (`OsCloud`), `sdk/shared/os-ai.ts` (`OsAi`), `sdk/shared/os-notify.ts` (`OsNotify`) |
| `compiler/` | Pipeline biên dịch tách biệt theo target (`target-compiler.ts`: `compileScheduleEntry`, `buildProjectSchedules`), ưu tiên `getStructuredDiagnostics()` / `getDiagnostics()` trước khi fallback regex; tệp thiếu `}` ở cuối bị báo lỗi |
| `transport/` | Thực thi cục bộ (`local-executor.ts`), HTTP client (`http-transport.ts`), 13 native binding `__sched_*` (`native-bindings.ts`) và luồng sự kiện SSE (`sse-client.ts`) — xem [transport/README.md](transport/README.md) |

## Cách hoạt động

- Gateway Next.js `src/app/api/scheduler/[...path]/route.ts` chuyển tiếp an toàn từ trình duyệt tới Scheduler Server (`SCHEDULER_BASE_URL` và `SCHEDULER_API_TOKEN` chỉ ở server).
- `test.input` là dữ liệu đầu vào và `test.ai` là phản hồi giả cho `OsAi.askJson` khi máy chủ chạy thử trước khi nhận bản mới (cần ít nhất một trong hai nếu khai báo `test`).
- `export` (`{ "rateLimitPerMinute": 1–120 }`, mặc định `30`) cho phép chủ tài khoản mở link để chương trình ngoài WebOS gọi lịch. Khai báo không tự mở link; lịch cần `result.enabled` là `true`, sai báo `SCH012`.
- `OsCloud` hỗ trợ chỉ đọc thư mục `shared/` của ứng dụng khác qua `readShared`, `existsShared`, `listShared` với quyền riêng `"cloud.readShared"` (độc lập với `"cloud.read"`).
- `OsAi` cần `@import("os/ai")` và quyền `"ai"` (app hoặc manifest lịch). Mặc định `50` lượt/ngày (tính trước khi gửi, gồm cả retry), tối đa `24000` ký tự `prompt + system`; lịch nên đặt `timeoutSeconds >= 60`. Quyền `"ai.public"` (kèm `"ai"`) báo nội dung không riêng tư; thiếu quyền này chỉ gửi tới nơi tin cậy.
- `OsNotify` (`send(title: String, body: String = "", key: String = ""): Bool`) chỉ đăng ký cho target `schedule`/`server` qua `@import("os/notify")` và quyền `"notify"`; trả `true` khi xếp hàng, `false` khi trùng. Chạy thử chỉ kiểm tra hợp lệ.

## Hợp đồng và giới hạn

### Ranh giới SDK

- Target `client`: có `Scheduler`, `OsScheduler`, `ScheduleTrigger`, `OsCloud` cùng UI SDK; không có `OsTask`, `OsTemp`, `OsCache`, `getInput()`, `setOutput()`.
- Target `schedule`: có `OsTask`, `OsTemp`, `OsCache`, `OsCloud`, `getInput()`, `setOutput()` cùng `shared/` và `schedule/libs/`; không có widget UI, `Modifier`, `Render`, `OsUi`, `OsState`, `OsData`, `OsWindow`, `Scheduler`, `OsScheduler`.
- Target `server` (`schedule/libs/**/*.atl`): có `OsTask`, `OsTemp`, `OsCache`, `OsCloud`, `shared/` và `schedule/libs/`; không có `getInput()`, `setOutput()`.
- Target `shared`: không được phụ thuộc module riêng của client, schedule hoặc server.

### Mã chẩn đoán ranh giới môi trường (`ENV001`–`ENV007`)

- `ENV001`: Import sai môi trường.
- `ENV002`: Import trực tiếp entry point.
- `ENV003`: Sử dụng SDK sai môi trường.
- `ENV004`: Phát hiện circular dependency.
- `ENV005`: Module không tồn tại.
- `ENV006`: Đường dẫn import không hợp lệ.
- `ENV007`: Shared module phụ thuộc môi trường cụ thể.

### Quy tắc kiểu và giá trị mặc định

- Tên trường và tên tệp lịch không được trùng từ khóa hoặc kiểu có sẵn của Autolang (`in`, `import`, `Int`, `String`, ...); vi phạm báo `SCH003`.
- Trường không bắt buộc và không có `default` nhận `null` khi bỏ trống; gửi `null` cũng xem là bỏ trống.
- `default` của object được kiểm tra từng trường, kể cả trường thiếu, trường không khai báo và kiểu lồng nhau.
- `{ "type": "object" }` là JSON Schema không tham số; cú pháp rút gọn hỗ trợ mảng nhiều chiều như `Int[][]`.
- Lượt chạy cục bộ quá thời gian có trạng thái `TIMEOUT`.

## Kiểm thử

- `robustness.test.ts` chạy mã sinh ra trên trình biên dịch thật và so SDK với `server/internal/worker/testdata/typed_job.sdk.atl` (cập nhật tệp đó khi đổi phần sinh mã).
- `npm test -- uptime-monitor.test.ts` kiểm tra hộp thoại Thêm Monitor.
