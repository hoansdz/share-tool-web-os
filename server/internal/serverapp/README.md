# serverapp

`Run` đọc biến môi trường, khởi tạo MemoryStore, chạy vòng lặp khôi phục lease và mở HTTP API trên `PORT` (mặc định 8787). Hai lệnh build ở [hướng dẫn server](../../README.md) dùng chung phần khởi động này.


## Scheduler

Run đăng ký pgx và khởi động dispatcher, worker, cleanup. Bản netgo cần executor CGO riêng. Bước chạy thử khi triển khai (`trial.Runner`) dùng cùng tệp executor này.
