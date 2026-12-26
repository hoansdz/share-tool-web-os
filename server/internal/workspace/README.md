# `server/internal/workspace/` — Cầu nối đồng bộ workspace Linux

Gói này cung cấp thao tác quét, băm và truy cập tệp an toàn để đồng bộ giữa thư mục Linux của WebOS Terminal và hệ thống tệp ảo (VFS) trên trình duyệt.

## Nội dung

- `bridge.go`: `DefaultRoots`, `ExcludedDirs`, `ExcludedFileNames`, `SyncEntry`, `IsExcluded`, `ResolveSafe`, `HashFile`, `Scan`, `ScanScoped`.
- `bridge_test.go`: Bộ kiểm thử loại trừ tệp nhạy cảm, path traversal, symlink và quét theo phạm vi.

## Cách hoạt động

- `ResolveSafe` nối đường dẫn tương đối vào `workspaceRoot`, chặn thoát khỏi thư mục gốc và phân giải symlink trên cả gốc lẫn thư mục tổ tiên gần nhất tồn tại.
- `Scan` và `ScanScoped` bỏ qua thư mục bị loại trừ và symlink, trả về danh sách `SyncEntry` kèm mã băm SHA-256 (`hex`), kích thước và `modTime` (Unix ms).

## Hợp đồng và giới hạn

- Các thư mục gốc mặc định (`DefaultRoots`): `Apps`, `Desktop`, `Documents`, `Downloads`, `Pictures`, `Music`, `Videos`.
- Thư mục bị loại trừ khỏi đồng bộ (`ExcludedDirs`): `.cache`, `.config`, `.local`, `node_modules`, `.venv`, `.git`, `.next`, `__pycache__`, `.ssh`, `.agy`.
- Tệp bị loại trừ mặc định: `.env`, `.env.local`, `.env.*` (trừ `.env.example`), `id_rsa`, `id_ed25519`, `*.pem`, `*.key`.
- Các lỗi chuẩn: `ErrPathEscape`, `ErrIgnored`.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/workspace
```
