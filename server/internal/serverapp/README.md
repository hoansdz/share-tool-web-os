# `server/internal/serverapp/` — Khởi động Scheduler Server

Gói này đọc biến môi trường, khởi tạo tầng lưu trữ, bộ nhớ đệm, vùng tệp tạm, worker pool, dịch vụ AI, Web Push và mở HTTP API trên `PORT`.

## Nội dung

- `run.go`: Hàm `Run()` dùng chung cho `server/main.go` và `server/cmd/server/main.go`.

## Cách hoạt động

- Tự đăng ký driver PostgreSQL `pgx` (`github.com/jackc/pgx/v5/stdlib`).
- Nếu không đặt `SCHEDULER_STORE`, máy chủ tự chọn `postgres` khi có `DATABASE_URL`, ngược lại dùng `memory`.
- Nếu `os.Args[1]` khớp `executor.SubprocessArg`, tiến trình chạy vai trò executor con thay vì khởi động HTTP API.
- Khi thiếu tệp tại `SCHEDULER_EXECUTOR_PATH`, `executor.ResolveCommand` tự dùng lại chính tệp thực thi máy chủ (nếu build có CGO). Bản build không có CGO bắt buộc cần binary `autolang-executor` riêng.
- Bước chạy thử triển khai (`trial.Runner`) dùng chung executor với worker pool.
- Khởi tạo `cache.MemoryCache`, cấu hình `tempfs` và dọn các thư mục tạm tồn đọng quá `10` phút ngay khi khởi động.

## Cấu hình

Xem bảng biến môi trường đầy đủ tại [server/README.md](../../README.md).
