# Terminal Service

Go đọc PORT do Render cấp trước TERMINAL_PORT. Đặt TERMINAL_CONTAINER_DRIVER=local-process trên service Linux riêng chạy bằng user webos. Cần TERMINAL_AUTH_SECRET dài ít nhất 32 ký tự và TERMINAL_ALLOWED_ORIGINS là danh sách origin chính xác, cách nhau bằng dấu phẩy. Không đặt secret của Scheduler ở đây.
