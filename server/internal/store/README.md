# store

MemoryStore dùng dữ liệu tạm. PostgresStore dùng pgx và yêu cầu migration 001–005. Payload nằm ở `scheduler_runs.output`. Bảng `scheduler_results` lưu metadata, dung lượng và hạn dùng. Hai bảng được ghi trong cùng giao dịch.

`CreateTask` và `ExecuteAt` kiểm tra cùng giới hạn `maxTasks` và chính sách `onBusy` khi tạo tác vụ mới. PostgreSQL tuần tự hóa bước kiểm tra và tạo tác vụ bằng khóa giao dịch theo chủ sở hữu và dự án.

Dùng PostgreSQL riêng cho kiểm thử, chạy `migrations/all_scheduler_migrations.sql` rồi đặt `TEST_DATABASE_URL` và chạy `go test ./internal/store -count=1` từ thư mục server. Bộ kiểm thử tạo tác vụ và dọn dữ liệu hết hạn với đồng hồ giả lập. Không trỏ vào cơ sở dữ liệu thật của người dùng.

`CreateDeployment` thay bản cũ trong một giao dịch. Mọi tác vụ chuyển sang bản mới, lượt đang chờ chạy bằng mã mới, lượt đang chạy dở chạy nốt bằng mã cũ. Lịch không còn trong bản mới thì tác vụ bị tắt và lượt chưa xong bị hủy. Bản cũ bị xóa, trừ phần mà lịch sử chạy còn tham chiếu; phần đó được xóa ở lần triển khai sau, khi lịch sử đã hết.

`ValidateSchemaPayload` chấp nhận `null` cho trường bắt buộc nếu kiểu cho phép `null`. `ApplySchemaDefaults` trả bản sao đã điền `default`, kể cả trong object và mảng lồng nhau, và không sửa payload gốc.

`save_error.go`: đổi lỗi ghi bản triển khai (`SaveDeployment`) thành lời hướng dẫn cho chủ tài khoản.

`EnqueueDueTasks` đọc hết các tác vụ đến hạn rồi mới ghi, vì một giao dịch pgx từ chối lệnh mới khi kết quả truy vấn còn mở. Tác vụ còn lượt đang chờ hoặc đang chạy thì chưa được xếp thêm lượt. Một tác vụ lỗi được ghi log và không làm hỏng các tác vụ khác.

`notify.go`: khóa VAPID, thiết bị, hộp thư và hàng đợi gửi thông báo. `EnsureNotifySchema` tạo bảng khi máy chủ khởi động. `notify_shared_test.go` chạy cùng một bộ kiểm thử trên bộ nhớ và Postgres.

`ListTasks` và `GetTask` dùng chung một truy vấn, đọc tác vụ kèm lượt chạy mới nhất trong một lượt gọi cơ sở dữ liệu, dù có bao nhiêu tác vụ.
