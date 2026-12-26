# `server/internal/container/` — Driver môi trường Terminal

Gói này quản lý phiên shell Linux cho dịch vụ Terminal thông qua container Docker hoặc tiến trình PTY cục bộ.

## Nội dung

- `manager.go`, `config.go`: Giao diện quản lý và cấu hình chung.
- `docker.go`: `DockerManager` quản lý container cô lập qua Docker CLI (non-root `1000:1000`, `--cap-drop ALL`, `no-new-privileges:true`, không mount docker socket, không truyền biến bí mật của host).
- `local.go`: Driver `local-process` dùng PTY Linux trực tiếp cho một chủ tài khoản duy nhất.
- `pty_linux.go`, `pty_other.go`: Hỗ trợ PTY gốc qua `/dev/ptmx` và `TIOCSWINSZ` trên Linux.
- `manager_test.go`, `local_linux_test.go`: Bộ kiểm thử quản lý container và PTY.

## Hợp đồng và giới hạn

- Driver `local-process` chạy Bash dưới user thường, chỉ nhận danh sách biến môi trường cho phép và dùng `/home/webos`. `cwd` chỉ là thư mục khởi đầu.
- Mọi tiến trình trong `local-process` có cùng mức tin cậy; không dùng `local-process` để phục vụ nhiều tài khoản.

## Kiểm thử

Chạy trên Linux để kiểm tra PTY, resize, `cwd`, danh tính và môi trường:

```bash
cd server
go test -tags netgo ./internal/container
```
