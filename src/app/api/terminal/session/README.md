# `src/app/api/terminal/session/` — cấp phiên Cloud Terminal

`POST /api/terminal/session` xác minh cookie Supabase bằng `getUser()`, bỏ qua thông tin định danh trong body và cấp token người dùng có hạn `5` phút cho đúng chủ hệ thống.

## Hợp đồng và giới hạn

- Thiếu phiên đăng nhập trả `401`; tài khoản khác chủ hệ thống trả `403`; thiếu cấu hình trả `503`.
- `TERMINAL_SERVICE_URL` bắt buộc dùng HTTPS, ngoại trừ `localhost` hoặc `127.0.0.1` có port rõ ràng trong môi trường development.

## Cấu hình

- `TERMINAL_AUTH_SECRET`: khóa ký token phía server.
- `TERMINAL_SERVICE_URL`: URL dịch vụ Cloud Terminal.
