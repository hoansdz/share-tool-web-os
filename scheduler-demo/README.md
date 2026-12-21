# scheduler-demo

Ứng dụng mẫu minh họa hệ sinh thái Autolang Scheduler, Storage và Environment Isolation:

- `main.atl`: Giao diện client gọi Schedule và truy cập `OsCloud`.
- `shared/utils.atl`: Module dùng chung độc lập với môi trường.
- `schedule/libs/DataProcessor.atl`: Thư viện chỉ dành cho server (`schedule/libs/`).
- `schedule/calculate.atl` & `calculate.manifest.json`: Tính toán nhận typed input/output.
- `schedule/dailyReport.atl` & `dailyReport.manifest.json`: Tác vụ báo cáo định kỳ.
- `schedule/cloudSync.atl` & `cloudSync.manifest.json`: Minh họa kết hợp `OsTask`, `OsTemp`, `OsCache`, `OsCloud` và server lib `DataProcessor`.
- `schedule/cacheExample.atl` & `cacheExample.manifest.json`: Minh họa `OsCache` với TTL giữa các lần thực thi.
