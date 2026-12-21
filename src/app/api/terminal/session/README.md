
POST /api/terminal/session xác minh cookie Supabase bằng getUser(), bỏ qua thông tin định danh trong body và cấp token user có hạn 5 phút. Thiếu phiên trả 401. Thiếu cấu hình trả 503. Đặt TERMINAL_AUTH_SECRET phía server và TERMINAL_SERVICE_URL cho cloud.

Chỉ cấp token cho UUID chủ hệ thống đã xác minh, trả 403 cho mọi tài khoản khác. TERMINAL_SERVICE_URL bắt buộc dùng HTTPS, ngoại trừ localhost hoặc 127.0.0.1 có port rõ ràng trong development.
