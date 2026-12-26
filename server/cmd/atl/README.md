# `server/cmd/atl/` — CLI Autolang trong môi trường Terminal

Điểm vào của tệp thực thi `atl` bên trong container/môi trường Linux của WebOS Terminal. Tệp này chuyển tiếp các lệnh Autolang sang `internal/weboscli`.

## Nội dung

- `main.go`: Phân tích lệnh `compile`, `check`, `run`, `version` (`--version`, `-v`) và gọi `weboscli.Run`.

## Hợp đồng và giới hạn

- `compile` và `check` cùng ánh xạ sang lệnh `webos compile`.
- `run` ánh xạ sang lệnh `webos run`.
- Lệnh không hỗ trợ trả mã thoát `2` và ghi thông báo lỗi ra `stderr`.
- `version` in chuỗi `atl (webos bridge) <weboscli.Version>`.

## Kiểm thử

Xây dựng từ thư mục `server/`:

```bash
go build -tags netgo ./cmd/atl
```
