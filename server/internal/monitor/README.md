# `server/internal/monitor/` — Theo dõi tài nguyên bộ nhớ

Gói này theo dõi mức tiêu thụ RAM thực tế của tiến trình/container và điều chỉnh động số lượng worker phù hợp cho ngân sách bộ nhớ 512 MB.

## Nội dung

- `monitor.go`: Bộ theo dõi đọc RAM từ cgroup và điều chỉnh số worker kèm hysteresis.
- `monitor_test.go`: Bộ kiểm thử ngưỡng điều chỉnh worker.

## Cách hoạt động

- Đọc RAM thực tế từ cgroup v2 (`/sys/fs/cgroup/memory.current`), tự fallback sang cgroup v1 và `runtime.MemStats`.
- Điều chỉnh động số worker theo ngưỡng bộ nhớ (`200 / 300 / 380 / 450 MiB`) kèm hysteresis khi tăng lại để tránh dao động.
- Cung cấp dữ liệu cho `GET /v1/system/resources` và `GET /v1/metrics`.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/monitor
```
