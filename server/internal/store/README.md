# `server/internal/store/` — Tầng lưu trữ của Scheduler Server

Gói này cung cấp giao diện `Store` với hai bản cài đặt `MemoryStore` (lưu tạm trong RAM) và `PostgresStore` (PostgreSQL qua `pgx`).

## Nội dung

- `interface.go`: Giao diện `Store` dùng chung.
- `store.go`: `MemoryStore` an toàn đa luồng, kiểm tra hạn ngạch, trigger và nhận việc nguyên tử.
- `execute.go`: Xử lý `start`/`last`/`lastOrStart`, cấp tên tự động `none1`/`none2`..., hash đầu vào chuẩn hóa, lưu kết quả hạn `7` ngày và kiểm tra dung lượng `100 MB`.
- `postgres.go`, `postgres_upgrade.go`: `PostgresStore` dùng `database/sql` với `FOR UPDATE SKIP LOCKED`, giao dịch cho bộ đếm tên tự động, lease fencing và `EnqueueDueTasks`.
- `upgrade.go`: Logic phục hồi (`restart`, `resume`, `manual`, `none`), exponential backoff, `RETRY_WAIT`, giới hạn đồng thời, hủy cả cây và tổng hợp chỉ số P50/P95.
- `validate.go`: `ValidateSchemaPayload` và `ApplySchemaDefaults`.
- `save_error.go`: Chuyển lỗi ghi deployment (`SaveDeployment`) thành thông báo dễ hiểu không lộ địa chỉ hay câu lệnh SQL.
- `ai_usage.go`: Đếm hạn mức gọi AI theo ngày trên `scheduler_ai_usage`.
- `notify.go`: Lưu trữ khóa VAPID, thiết bị, hộp thư và hàng đợi gửi thông báo (`EnsureNotifySchema` tự tạo bảng khi khởi động).
- `exports.go`: Link, khóa, trạng thái và số lần gọi của lịch có `export` (`EnsureExportSchema`). Task tạo từ bên ngoài có tên bắt đầu bằng `webosapi-` và không tính vào `maxTasks`. Khóa lưu dạng đọc được để chủ tài khoản sao chép lại; bảng chỉ máy chủ truy cập được.
- `*_test.go`: Bộ kiểm thử bộ nhớ, hồi quy, validation, lưu lỗi, thông báo (`notify_shared_test.go`) và tích hợp PostgreSQL.

## Cách hoạt động

- Payload kết quả nằm ở `scheduler_runs.output`; bảng `scheduler_results` lưu metadata, dung lượng và hạn dùng. Hai bảng được ghi trong cùng một giao dịch.
- Mỗi câu lệnh SQL là một lượt đi về tới cơ sở dữ liệu, nên các đường chạy thường xuyên gộp câu lệnh: `ClaimNextQueuedRunAt` đọc luôn số lượt đang chạy cùng danh sách ứng viên, `ExecuteAt` tạo tác vụ và lượt chạy trong một câu, `completeRunInternal` ghi kết quả, dung lượng, tác vụ và lượt chạy trong một câu. Giữ kết nối rảnh tới 30 phút để không phải đăng nhập lại.
- `CreateTask` và `ExecuteAt` dùng chung kiểm tra giới hạn `maxTasks` và chính sách `onBusy` (PostgreSQL tuần tự hóa bằng khóa giao dịch theo chủ sở hữu và dự án; lượt gọi từ bên ngoài bỏ qua bước này khi `onBusy` khác `reject`).
- `CreateDeployment` thay bản cũ trong một giao dịch: mọi tác vụ chuyển sang bản mới, lượt đang chờ chạy mã mới, lượt đang chạy dở chạy nốt mã cũ; lịch bị bỏ sẽ tắt tác vụ và hủy lượt chưa xong; bản cũ bị xóa trừ phần lịch sử còn tham chiếu (sẽ dọn ở lần triển khai sau khi lịch sử hết).
- `EnqueueDueTasks` đọc hết tác vụ đến hạn rồi mới ghi (vì giao dịch `pgx` từ chối lệnh mới khi kết quả truy vấn còn mở). Tác vụ còn lượt đang chờ/đang chạy chưa được xếp thêm; một tác vụ lỗi chỉ ghi log và không chặn tác vụ khác.
- `ListTasks` và `GetTask` dùng chung một truy vấn, đọc tác vụ kèm lượt chạy mới nhất trong một lượt gọi cơ sở dữ liệu.

## Hợp đồng và giới hạn

- `ValidateSchemaPayload` xác thực đệ quy JSON Schema (`required`, `properties`, `additionalProperties: false`, `array`/`items`/`minItems`/`maxItems`, `minLength`/`maxLength`, `minimum`/`maximum`, `enum`, kiểu `nullable` và `boolean`/`integer`/`number`/`string`), chấp nhận `null` cho trường bắt buộc nếu kiểu cho phép `null`, và trả lỗi `ErrInvalidInput` kèm đường dẫn đầy đủ.
- `ApplySchemaDefaults` trả bản sao đã điền `default` (kể cả trong object và mảng lồng nhau) và không sửa payload gốc.
- `PostgresStore` yêu cầu chạy migration trong [`server/migrations/`](../../migrations/README.md).

## Kiểm thử

Chạy kiểm thử tích hợp PostgreSQL trên cơ sở dữ liệu riêng (không trỏ vào dữ liệu thật):

```bash
cd server
# Áp dụng migrations/all_scheduler_migrations.sql trước
TEST_DATABASE_URL=<postgres-url> go test ./internal/store -count=1
```
