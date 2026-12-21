# Terminal API

Ngoài health check và CORS preflight, các API REST và WebSocket yêu cầu token hợp lệ mang đúng OwnerID. Mỗi phiên giữ một goroutine đọc PTY và một trình xem WebSocket hiện tại. Khi đổi tab, dữ liệu được giữ trong bộ đệm vòng. REST scan trả ephemeral=true cho local-process để Studio khôi phục file sau khi Render mất dữ liệu tạm.
