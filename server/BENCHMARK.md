# `server/BENCHMARK.md` — Báo cáo Benchmark Worker Pool

Ghi nhận kết quả đo thông lượng của worker pool trên `MemoryStore` với `fakeExecutor` để tách biệt chi phí lập lịch, khóa thuê và bộ nhớ của Go runtime.

## Nội dung

### Môi trường đo

- Hệ điều hành: `windows/amd64`
- CPU: `12th Gen Intel(R) Core(TM) i5-1235U` (12 luồng logic)
- Phiên bản Go: `go1.27.3`
- Phạm vi: chưa đo độ trễ PostgreSQL thực tế (cần môi trường DB cô lập qua `.github/workflows/postgres-integration.yml`).

### Kết quả đo (`BenchmarkWorkerPool`)

| Số worker | Số job | Thời gian/lượt (ns/op) | Thông lượng (jobs/sec) | Cấp phát (B/op) | Số lần cấp phát (allocs/op) | Biến thiên goroutine | Trạng thái |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1 | 100 | 8,579,400 | 15,288 | 776,504 | 9,967 | 0 | Đạt |
| 2 | 100 | 10,398,600 | 11,471 | 711,312 | 9,593 | 0 | Đạt |
| 4 | 100 | 9,962,500 | 12,247 | 719,000 | 9,614 | 0 | Đạt |
| 8 | 100 | 10,468,800 | 11,906 | 685,976 | 9,582 | 0 | Đạt |
| 1 | 1,000 | 308,249,500 | 4,163 | 16,733,160 | 98,099 | 0 | Đạt |
| 2 | 1,000 | 326,041,200 | 3,405 | 16,821,600 | 98,329 | 0 | Đạt |
| 4 | 1,000 | 358,775,900 | 3,360 | 16,772,448 | 98,246 | 0 | Đạt |
| 8 | 1,000 | 355,674,200 | 3,544 | 16,762,664 | 98,328 | 0 | Đạt |
| 4 | 10,000 | > 30,000,000,000 | ~309 (9,257/10,000) | — | — | — | Vượt ngưỡng 30s |
| 8 | 10,000 | > 30,000,000,000 | ~151 (4,527/10,000) | — | — | — | Vượt ngưỡng 30s |

## Cách hoạt động

- Tất cả cấu hình hoàn tất đều có `goroutine_delta = 0` sau khi gọi `cancel()` và `pool.Wait()`.
- Trên `MemoryStore`, `ClaimNextQueuedRunAt` giữ khóa toàn cục `s.mu.Lock()` và quét toàn bộ map `s.runs` mỗi lần nhận việc nên có độ phức tạp O(N²) khi hàng đợi lớn.
- Nếu cần tải lớn trên RAM, cần duy trì hàng đợi `QUEUED` riêng và chỉ mục đếm số run `RUNNING` theo `(ownerID, scriptID, parentRunID)`.
- Trên PostgreSQL, migration `005_scheduler_hardening.sql` bổ sung các chỉ mục từng phần cho `status`, `lease_expires_at`, `retry_at`, `parent_run_id`, `expires_at` và `delete_after_at` để claim bằng `FOR UPDATE SKIP LOCKED` và dọn theo lô.

## Kiểm thử

```bash
cd server
go test -tags netgo -v -run '^$' -bench 'Benchmark' -benchmem -benchtime 1x ./internal/worker
```
