# `server/internal/worker/` — Worker pool thực thi tác vụ

Gói này điều phối các worker nhận lượt chạy từ store theo cơ chế lease, thực thi bằng `ProcessExecutor`, gia hạn heartbeat và hỗ trợ hủy/lease fencing.

## Nội dung

- `worker.go`, `pool.go`: Worker đơn lẻ và worker pool có graceful shutdown.
- `task_bridge.go`: `NewTaskBridge` nối `OsTask` (tạo, chờ, hủy tác vụ con) với store (dùng chung cho máy chủ và bước chạy thử).
- `pool_test.go`, `fencing_test.go`, `benchmark_test.go`: Bộ kiểm thử pool, lease fencing và benchmark.
- `typed_sdk_test.go`, `testdata/`: Kiểm thử script có kiểu bằng Autolang thật (cần CGO).

## Cách hoạt động

- Trước khi chạy, worker điền giá trị `default` từ schema vào `input` và nối `manifest.serverSdk` (mã `getInput()`/`setOutput()` do App Studio sinh) vào script.
- Script có dùng `getInput()` hoặc `setOutput()` từ bản triển khai không có `serverSdk` cần được triển khai lại từ App Studio.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/worker
```
