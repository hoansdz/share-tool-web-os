# store

MemoryStore dùng dữ liệu tạm. PostgresStore dùng pgx và yêu cầu migration 001–005. Payload nằm ở `scheduler_runs.output`. Bảng `scheduler_results` lưu metadata, dung lượng và hạn dùng. Hai bảng được ghi trong cùng giao dịch.

`CreateTask` và `ExecuteAt` kiểm tra cùng giới hạn `maxTasks` và chính sách `onBusy` khi tạo tác vụ mới. PostgreSQL tuần tự hóa bước kiểm tra và tạo tác vụ bằng khóa giao dịch theo chủ sở hữu và dự án.

Dùng PostgreSQL riêng cho kiểm thử, chạy `migrations/all_scheduler_migrations.sql` rồi đặt `TEST_DATABASE_URL` và chạy `go test ./internal/store -count=1` từ thư mục server. Bộ kiểm thử tạo tác vụ và dọn dữ liệu hết hạn với đồng hồ giả lập. Không trỏ vào cơ sở dữ liệu thật của người dùng.

`ValidateSchemaPayload` chấp nhận `null` cho trường bắt buộc nếu kiểu cho phép `null`. `ApplySchemaDefaults` trả bản sao đã điền `default`, kể cả trong object và mảng lồng nhau, và không sửa payload gốc.
