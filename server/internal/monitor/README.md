# server/internal/monitor

Bộ theo dõi tài nguyên container cho Scheduler Go Server trên Render Free 512 MB.

- Đọc RAM thực tế từ cgroup v2 (`/sys/fs/cgroup/memory.current`), fallback sang cgroup v1 và `runtime.MemStats`.
- Điều chỉnh động số worker theo ngưỡng bộ nhớ (`200 / 300 / 380 / 450 MiB`) kèm hysteresis khi tăng lại để tránh dao động.
- Cung cấp dữ liệu cho `GET /v1/system/resources` và `GET /v1/metrics`.
