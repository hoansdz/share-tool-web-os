# `src/runtime/autolang/scheduler/` — WebOS Autolang Scheduler

Module cung cấp nền tảng biên dịch, sinh mã tự động và thực thi tách biệt cho các chương trình nền (`schedule/*.atl`) của ứng dụng Autolang.

## Thành phần

| Thư mục / Tệp | Vai trò |
| --- | --- |
| `contracts/types.ts` | Kiểu dữ liệu chung cho manifest, cấu hình thực thi, trạng thái lượt chạy, nhật ký và chẩn đoán |
| `schema/parser.ts` | Bộ phân tích JSON Schema sang mô hình kiểu nội bộ, kiểm tra từ khóa chưa hỗ trợ và giá trị mặc định |
| `schema/validator.ts` | Xác thực JSON lúc chạy, phân biệt trường bị thiếu và giá trị `null`, tự áp dụng `default` |
| `manifest/json-ast.ts` | Bộ phân tích JSON AST đệ quy giữ vị trí offset/line/column và phát hiện thuộc tính trùng (`SCH010`) |
| `manifest/shorthand.ts` | Chuẩn hóa cú pháp manifest rút gọn Autolang về cùng mô hình nội bộ với JSON Schema tiêu chuẩn |
| `manifest/parser.ts` | Phân tích và xác thực `<name>.manifest.json` kèm mã chẩn đoán `SCH001`–`SCH012`. `test.input` là dữ liệu đầu vào và `test.ai` là phản hồi giả cho `OsAi.askJson` khi máy chủ chạy thử trước khi nhận bản mới (cần ít nhất một trong hai nếu khai báo `test`) |
| `manifest/discovery.ts` | Phát hiện `schedule/*.atl`, `schedule/*.manifest.json`, `shared/*.atl`; kiểm tra tên hợp lệ, trùng tên và manifest mồ côi (`SCH011`) |
| `manifest/boundaries.ts` | Kiểm tra ranh giới import trực tiếp và gián tiếp giữa `client`, `schedule` và `shared` |
| `codegen/` | Sinh mã trong bộ nhớ cho Client Builder SDK (`Scheduler.<script>(...).start/startAsync/last/lastOrStart`, `Scheduler.get<Script>()`) và Server SDK (`getInput()`, `setOutput()`). Lớp sinh ra đều là `@json`; script không có manifest nhận `getInput(): Json` |
| `sdk/client/os-scheduler.ts` | Dịch vụ tĩnh `OsScheduler` (`list`, `get`, `cancel`, `restart`, `delete`, `enable`, `disable`, `getLogs`, `getHistory`, `getOutput`) và `ScheduleTrigger` (chỉ có trên target `client`) |
| `sdk/server/os-task.ts` | Dịch vụ tĩnh `OsTask` (chỉ có trên target `schedule`) |
| `compiler/target-compiler.ts` | Pipeline biên dịch tách biệt theo target (`compileScheduleEntry`, `buildProjectSchedules`); tệp thiếu `}` ở cuối bị báo lỗi |
| `transport/local-executor.ts` | Thực thi Schedule cục bộ kèm tiến độ, nhật ký, checkpoint, timeout, hủy và xác thực output |
| `transport/http-transport.ts` | Lớp giao tiếp HTTP với backend Go (`/v1/execute`, `/v1/call`, `/v1/metrics`, `/v1/cache`, `/v1/storage/usage`, `/v1/deployments`, `/v1/tasks`, `/v1/runs`) |
| `transport/native-bindings.ts` | Đăng ký 13 native binding `__sched_*` kết nối `HostAPI.scheduler` vào `AutolangEngineAdapter` |
| `transport/sse-client.ts` | Kết nối luồng sự kiện realtime SSE (`/api/scheduler/v1/events`) kèm fallback polling tự động |

## Gateway Next.js

- `src/app/api/scheduler/[...path]/route.ts`: Proxy bảo mật từ trình duyệt tới Go Scheduler Server (`SCHEDULER_BASE_URL` + `SCHEDULER_API_TOKEN` chỉ ở server), kiểm tra allowlist đường dẫn và hỗ trợ streaming SSE cho `/v1/events`.

## Ranh giới SDK

- Target `client`: có `Scheduler`, `OsScheduler`, `ScheduleTrigger`, `OsCloud` cùng bộ UI SDK hiện có; không có `OsTask`, `OsTemp`, `OsCache`, `getInput()`, `setOutput()`.
- Target `schedule`: có `OsTask`, `OsTemp`, `OsCache`, `OsCloud`, `getInput()`, `setOutput()` cùng module trong `shared/` và `schedule/libs/`; không có widget UI, `Modifier`, `Render`, `OsUi`, `OsState`, `OsData`, `OsWindow`, `Scheduler`, `OsScheduler`.
- Target `server` (`schedule/libs/**/*.atl`): có `OsTask`, `OsTemp`, `OsCache`, `OsCloud`, module trong `shared/` và `schedule/libs/`; không có `getInput()`, `setOutput()`.
- Target `shared`: không được phụ thuộc module riêng của client, schedule hoặc server.

## Mã chẩn đoán ranh giới môi trường (`ENV001`–`ENV007`)

- `ENV001`: Import sai môi trường.
- `ENV002`: Import trực tiếp entry point.
- `ENV003`: Sử dụng SDK sai môi trường.
- `ENV004`: Phát hiện circular dependency.
- `ENV005`: Module không tồn tại.
- `ENV006`: Đường dẫn import không hợp lệ.
- `ENV007`: Shared module phụ thuộc môi trường cụ thể.

## Phân biệt Reminders và Server Scheduler

- **Reminders (`src/lib/app-scheduler.ts`)**: Dành cho nhắc nhở, thông báo và mở ứng dụng phía người dùng trên WebOS.
- **Server Tasks (`src/runtime/autolang/scheduler/`)**: Dành cho chạy nền Autolang, cron, xử lý dữ liệu, đồng bộ đám mây và gọi hàm máy chủ qua `/v1/call`. Hai hệ thống giữ nguyên tên và API công khai, không làm mất tương thích.

## SDK bổ sung

- `sdk/server/os-temp.ts`: Dịch vụ tĩnh `OsTemp` (hỗ trợ text, Base64, quota, transfer với Cloud).
- `sdk/server/os-cache.ts`: Dịch vụ tĩnh `OsCache` (TTL cache dùng chung giữa các lần chạy).
- `sdk/shared/os-cloud.ts`: `createCloudNativeBindings(bridge)` và dịch vụ tĩnh `OsCloud` (Supabase Storage và PostgreSQL KV). Hỗ trợ chỉ đọc thư mục `shared/` của ứng dụng khác qua `readShared`, `existsShared`, `listShared` với quyền riêng `"cloud.readShared"` (độc lập với `"cloud.read"`).
- `sdk/shared/os-ai.ts`: `createAiNativeBindings(bridge)` và dịch vụ tĩnh `OsAi` (import tường minh `@import("os/ai")`, quyền `"ai"` trong manifest lịch hoặc `permissions.ai: true` trong app). Mặc định 50 lượt/ngày (tính trước khi gửi, gồm cả retry), tối đa 24000 ký tự `prompt + system`; lịch nên đặt `timeoutSeconds >= 60`; chạy thử dùng phản hồi giả và `test.ai`; quyền `"ai.public"` (kèm `"ai"`) báo nội dung không riêng tư, được phép gửi tới mọi nhà cung cấp; thiếu quyền này thì chỉ gửi tới nơi tin cậy.
- `sdk/shared/os-notify.ts`: dịch vụ tĩnh `OsNotify` (`send(title: String, body: String = "", key: String = ""): Bool`), chỉ đăng ký cho target `schedule`/`server` qua `@import("os/notify")` và quyền `"notify"` trong manifest lịch. Trả `true` khi đã xếp hàng, `false` khi trùng. Chạy thử chỉ kiểm tra hợp lệ.

Chạy `npm test -- uptime-monitor.test.ts` để kiểm tra hộp thoại Thêm Monitor vẫn mở và giữ tên sau ký tự đầu tiên, khi nhập tiếp và khi bật hoặc tắt giám sát.

## Quy tắc kiểu và giá trị mặc định

- Tên trường và tên tệp lịch không được trùng từ khóa hoặc kiểu có sẵn của Autolang (`in`, `import`, `Int`, `String`, ...). Vi phạm báo `SCH003`.
- Trường không bắt buộc và không có `default` nhận `null` khi bị bỏ trống. Gửi `null` cho trường này cũng được xem là bỏ trống.
- `default` của object được kiểm tra từng trường, kể cả trường thiếu, trường không khai báo và kiểu lồng nhau.
- `{ "type": "object" }` là JSON Schema không có tham số. Cú pháp rút gọn hỗ trợ mảng nhiều chiều như `Int[][]`.
- Lượt chạy cục bộ quá thời gian có trạng thái `TIMEOUT`.

`robustness.test.ts` chạy mã sinh ra trên trình biên dịch thật. Test này cũng so SDK với `server/internal/worker/testdata/typed_job.sdk.atl` mà test Go sử dụng. Khi đổi phần sinh mã, cập nhật tệp đó.
