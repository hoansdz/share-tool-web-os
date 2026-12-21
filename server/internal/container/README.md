# Terminal runtimes

DockerManager quản lý container qua Docker CLI. LocalProcess dùng PTY Linux của chính service dành cho một chủ tài khoản. Shell chạy Bash dưới user thường, chỉ nhận danh sách biến môi trường cho phép và dùng /home/webos. Cwd chỉ là thư mục khởi đầu. Mọi tiến trình trong service này cùng mức tin cậy. Không dùng local-process để phục vụ nhiều tài khoản.

Chạy go test ./internal/container trên Linux để kiểm tra PTY, resize, cwd, danh tính và môi trường.
