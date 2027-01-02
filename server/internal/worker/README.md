# `server/internal/worker/` — Worker pool thực thi tác vụ

Gói này điều phối các worker nhận lượt chạy từ store theo cơ chế lease, thực thi bằng `ProcessExecutor`, gia hạn heartbeat và hỗ trợ hủy/lease fencing.

## Nội dung

- `worker.go`, `pool.go`: Worker đơn lẻ và worker pool có graceful shutdown.
- `task_bridge.go`: `NewTaskBridge` nối `OsTask` (tạo, chờ, hủy tác vụ con) với store (dùng chung cho máy chủ và bước chạy thử).
- `pool_test.go`, `fencing_test.go`, `benchmark_test.go`: Bộ kiểm thử pool, lease fencing và benchmark.
- `typed_sdk_test.go`, `testdata/`: Kiểm thử script có kiểu bằng Autolang thật (cần CGO).

## Cách hoạt động

- Worker rảnh hỏi hàng đợi theo `PollInterval`. `Pool.Wake()` đánh thức một worker ngay khi có lượt chạy vừa xếp hàng trong cùng máy chủ.
- Sự kiện kết thúc (`output`, `error`) được phát ngay sau khi lưu kết quả, trước khi đánh thức tác vụ cha và ghi chỉ số, vì lệnh gọi đồng bộ đang chờ sự kiện này.
- Trước khi chạy, worker điền giá trị `default` từ schema vào `input` và nối `manifest.serverSdk` (mã `getInput()`/`setOutput()` do App Studio sinh) vào script.
- Script có dùng `getInput()` hoặc `setOutput()` từ bản triển khai không có `serverSdk` cần được triển khai lại từ App Studio.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/worker
```
