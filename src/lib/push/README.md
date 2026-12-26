# `src/lib/push/` — Web Push client

Quản lý đăng ký thông báo đẩy phía trình duyệt và gọi proxy `/api/scheduler/v1/notify/*`.

## Cách hoạt động

- Kiểm tra hỗ trợ trình duyệt (trên iPhone/iPad cần Thêm vào Màn hình chính trước).
- Tái sử dụng service worker đã đăng ký; nếu chưa có thì đăng ký `/sw.js` ở bản production và `/push-sw.js` ở môi trường phát triển.
- Chuyển đổi khóa công khai VAPID dạng base64url, phát hiện đổi khóa để tự hủy và đăng ký lại.
- Nếu lưu đăng ký lên máy chủ thất bại sau khi đã đăng ký trên trình duyệt, tự hủy đăng ký cục bộ và trả lỗi.
- `unsubscribeThisDeviceBestEffort(2000)` dùng khi đăng xuất để hủy cục bộ và báo máy chủ trong tối đa `2` giây.
