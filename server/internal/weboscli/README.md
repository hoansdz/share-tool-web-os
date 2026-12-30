# `server/internal/weboscli/` — Bộ lệnh CLI dùng chung cho `webos` và `atl`

Gói này cài đặt cây lệnh dòng lệnh của công cụ `webos` và cầu nối `atl` dùng bên trong môi trường Linux của WebOS Terminal.

## Nội dung

- `cli.go`: Kiểu `Config`, hàm `DefaultConfig`, `Run`, các bộ xử lý lệnh và cờ toàn cục `--json`.
- `cli_test.go`: Bộ kiểm thử phân tích lệnh và đầu ra CLI.

## Cách hoạt động

- Hỗ trợ cờ toàn cục `--json` ở bất kỳ vị trí nào trong đối số để xuất JSON ra `stdout`.
- Các nhóm lệnh chính: `help`, `version`, `whoami`, `system`, `project`, `compile`, `publish`, `app`, `schedule`, `sdk`/`docs`, `agent`, `preview`, `open`, `studio`, `run`, `install`, `notify`, `clipboard`, `window`, `settings`, `cloud`, `logs`, `completion`.
- `webos publish [path] [--dry-run]` và `webos app publish [path] [--dry-run]`: gửi yêu cầu `POST /api/apps/publish` chỉ kèm đường dẫn POSIX và cờ kiểm tra thử (mặc định `.`), không đọc hay tải mã nguồn gốc lên từ máy khách; trả mã thoát khác `0` khi máy chủ phản hồi lỗi từ HTTP `400` trở lên.
- Phiên bản hiện tại (`Version`): `1.0.0`.

## Hợp đồng và giới hạn

- Lệnh không tồn tại trả mã thoát `2` và ghi thông báo ra `stderr`.
- Thời gian chờ HTTP client mặc định: `30` giây.

## Cấu hình

`DefaultConfig()` đọc các biến môi trường:

- `WEBOS_API_URL` (mặc định `http://localhost:3000`).
- `WEBOS_SCHEDULER_URL` (mặc định `http://localhost:8787`).
- `WEBOS_SESSION_TOKEN`: Token phiên gửi kèm yêu cầu API.
- `WEBOS_DISPLAY_USER` (mặc định `webos`).
- `WEBOS_HOME` (mặc định `os.UserHomeDir()`).

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/weboscli
```
