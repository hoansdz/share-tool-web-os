# executor

Trên Windows, ProcessExecutor đặt `TMP` và `TEMP` theo `os.TempDir()` để Autolang Go v0.0.2 giải nén DLL nhúng. Tiến trình con vẫn chỉ nhận các biến môi trường được chỉ định.

ProcessExecutor khởi động tiến trình con với môi trường giới hạn và giao tiếp RPC JSONL hai chiều cho `OsCache`, `OsTemp`, `OsCloud` (kiểm tra quyền tại tiến trình cha, không truyền bí mật xuống tiến trình con). Thư mục tạm `OsTemp` của từng lượt chạy được xóa tự động qua `RunSpace.Destroy()` khi hoàn tất, lỗi, timeout hoặc hủy. `runner.go` đăng ký đầy đủ `OsTask`, `OsCache`, `OsTemp`, `OsCloud`, `sharedModules` và `serverModules` (`schedule/libs/*`). Runner native yêu cầu CGO. `subprocess.go` là phía tiến trình con, dùng chung cho `cmd/executor` và máy chủ; `ResolveCommand` chọn tệp executor riêng hoặc chính máy chủ.

`runner.go` bật bộ dọn rác (`SetEnableGC(true)`). Nó chỉ chạy khi sắp chạm giới hạn bộ nhớ và thu hồi các đối tượng tham chiếu vòng. `gc_test.go` kiểm tra cả khi tắt và khi bật.

`OsAi` (`@import("os/ai")`) runs over the same host RPC channel with permission `ai`. Native functions return Go errors so Autolang scripts receive catchable exceptions formatted as `CODE: message`. `ProcessExecutor` passes a context bounded by `timeoutSeconds` (without the 5 second grace buffer) to `handleRPC` so waiting AI calls stay cancellable.

Every host RPC needs an `OwnerID`. A run without one is refused instead of falling back to a shared default owner.

`OsNotify` (`@import("os/notify")`, explicit import required) runs over the host RPC channel with permission `notify` and always derives owner, project, script, and run identity from `ExecutionRequest`.
