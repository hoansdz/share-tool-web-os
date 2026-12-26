# `server/internal/boundaries/` — Kiểm tra ranh giới môi trường Autolang

Gói này kiểm tra độc lập các ranh giới import và cô lập SDK giữa mã client, module dùng chung (`shared/`), thư viện máy chủ (`schedule/libs/`) và entry của lịch trình (`schedule/*.atl`) trước khi triển khai hoặc thực thi.

## Nội dung

- `boundaries.go`: Hàm `ValidateServerDeployment(schedules, sharedModules, serverModules)` và kiểu `Diagnostic`.
- `boundaries_test.go`: Bộ kiểm thử các mã chẩn đoán ranh giới.

## Cách hoạt động

- Bỏ qua chú thích (`//`, `/* */`) và chuỗi ký tự trước khi quét `@import(...)` và lời gọi API.
- Chuẩn hóa đường dẫn import (bỏ hậu tố `.atl`, chặn đường dẫn tuyệt đối, null byte và `..`).
- Kiểm tra phụ thuộc vòng bằng DFS.

## Hợp đồng và giới hạn

- Các tiền tố import có sẵn được chấp nhận: `std/`, `os/`, `ui/`, `app/`.
- Module chỉ dành cho client bị chặn trên máy chủ: `ui/*`, `app/core`, `app/terminal`, `os/dialog`, `os/clipboard`, `os/keyboard`, `os/theme`, `os/schedule`, `os/db`.
- Các mã chẩn đoán trả về:
  - `ENV001`: Import module giao diện/client trong `schedule_entry` hoặc `server_module`.
  - `ENV002`: Import trực tiếp một Schedule entry (`schedule/*` ngoài `schedule/libs/`).
  - `ENV003`: Gọi API sai môi trường (`Scheduler`, `OsScheduler`, `OsUi`, `OsState`, `OsData`, `OsWindow`, `OsDialog`, `Render()`, `Modifier()` trên máy chủ; `OsTask`, `OsTemp`, `OsCache`, `OsHttp`, `OsCloud` trong `shared`; `getInput()`, `setOutput()` ngoài Schedule entry).
  - `ENV004`: Phát hiện phụ thuộc vòng.
  - `ENV005`: Không tìm thấy module được import.
  - `ENV006`: Đường dẫn import không hợp lệ.
  - `ENV007`: Module `shared` import module giao diện/client, Schedule entry hoặc module không phải `shared`.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/boundaries
```
