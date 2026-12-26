# `server/internal/scheduler/` — Vòng lặp lập lịch, dọn dẹp và SSE

Gói này chịu trách nhiệm đưa các lịch đến hạn vào hàng đợi, khôi phục lease hết hạn, dọn dữ liệu tự xóa và phát sự kiện thời gian thực qua SSE.

## Nội dung

- `scheduler.go`: Vòng lặp kiểm tra lịch đến hạn (`EnqueueDueTasks`) và khôi phục lease hết hạn (`RecoverExpiredLeases`).
- `cleanup.go`: Dọn dẹp tác vụ tự xóa và kết quả hết hạn.
- `dispatcher.go`: Fan-out sự kiện realtime SSE theo từng `ownerId` cho `GET /v1/events`.
