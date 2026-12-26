# `scheduler-demo/` — Ứng dụng mẫu Autolang Scheduler

Ứng dụng mẫu minh họa cách sử dụng Autolang Scheduler, Storage và Environment Isolation.

## Nội dung

- `main.atl`: Giao diện client gọi Schedule và truy cập `OsCloud`.
- [`shared/`](shared/README.md): Module dùng chung độc lập với môi trường (`utils.atl`).
- [`schedule/`](schedule/README.md): Các script lịch chạy nền, manifest và thư viện máy chủ `schedule/libs/DataProcessor.atl`.
- `schedule/calculate.atl` và `calculate.manifest.json`: Tính toán nhận typed input/output.
- `schedule/dailyReport.atl` và `dailyReport.manifest.json`: Tác vụ báo cáo định kỳ.
- `schedule/cloudSync.atl` và `cloudSync.manifest.json`: Kết hợp `OsTask`, `OsTemp`, `OsCache`, `OsCloud` và thư viện máy chủ `DataProcessor`.
- `schedule/cacheExample.atl` và `cacheExample.manifest.json`: Minh họa `OsCache` với TTL giữa các lần thực thi.
