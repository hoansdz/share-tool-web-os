# worker

Worker nhận lượt chạy theo lease và cập nhật tiến độ. Chạy `go test -tags netgo ./internal/worker` từ server.

Trước khi chạy, worker điền giá trị `default` trong schema vào input và nối `manifest.serverSdk` (mã `getInput()`/`setOutput()` do App Studio sinh) vào script. Bản triển khai cũ không có `serverSdk`. Script dùng `getInput()` hoặc `setOutput()` cần triển khai lại từ App Studio.

`NewTaskBridge` nối `OsTask` (tạo, chờ, hủy tác vụ con) với store. Máy chủ và bước chạy thử dùng chung.

`typed_sdk_test.go` chạy script có kiểu trong `testdata` bằng Autolang thật. Test này cần CGO, không dùng tag `netgo`.
