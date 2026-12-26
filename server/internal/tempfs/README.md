# `server/internal/tempfs/` — Vùng lưu trữ tệp tạm cô lập cho `OsTemp`

Gói này cung cấp thư mục tạm tách biệt cho từng lượt thực thi tác vụ trên máy chủ, có kiểm tra an toàn đường dẫn và hạn mức dung lượng.

## Nội dung

- `tempfs.go`: `Config`, `Entry`, `RunSpace`, `DefaultRoot`, `NewRunSpace`, các thao tác đọc/ghi tệp và dọn thư mục cũ.
- `tempfs_test.go`: Bộ kiểm thử path traversal, symlink, hạn mức và dọn dẹp.

## Cách hoạt động

- Mỗi lượt chạy dùng một thư mục riêng theo mẫu `{TEMP_ROOT}/{ownerId}/{appId}/{taskId}/{runId}/` (mỗi thành phần được lọc ký tự an toàn).
- Chặn null byte, đường dẫn tuyệt đối, `..` và symlink trỏ ra ngoài thư mục cô lập.
- Ghi tệp nguyên tử thông qua tệp tạm `.tmp` rồi đổi tên (`os.Rename`).

## Hợp đồng và giới hạn

- Hạn mức dung lượng mặc định: `DefaultQuotaMB` (`50` MiB).
- Số tệp tối đa mặc định: `DefaultMaxFiles` (`500`).
- Giới hạn đọc mỗi tệp mặc định: `DefaultMaxRead` (`10` MiB).
- Các lỗi chuẩn: `ErrInvalidPath`, `ErrFileNotFound`, `ErrQuotaExceeded`.

## Cấu hình

- `SCHEDULER_TEMP_ROOT`: Đường dẫn gốc tùy chọn; mặc định là `<os.TempDir()>/webos-scheduler-temp`.
- `SCHEDULER_TEMP_QUOTA_BYTES`: Hạn mức dung lượng theo byte (được đọc tại `internal/serverapp/run.go`).
- `SCHEDULER_TEMP_MAX_FILES`: Số tệp tối đa cho mỗi lượt chạy (mặc định `500`).

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/tempfs
```
