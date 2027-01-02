# Phong cách giao diện WebOS

Quy tắc giao diện chung cho shell, ứng dụng native và ứng dụng sandbox. Đây là đích cần đạt: màn hình nào chưa khớp thì sửa theo tài liệu này khi chỉnh tới nó.

Tinh thần: tối giản như iOS, cửa sổ và thanh tác vụ quen tay như Windows, khoảng thở và độ mềm của macOS.

## Nguyên tắc

- Chỉ có giao diện sáng. Ngoại lệ duy nhất là vùng dòng lệnh của Terminal, giữ nền tối.
- Mỗi màn hình có tối đa một nút chính màu nhấn.
- Nội dung nổi hơn khung: ít viền, ít màu, ít chữ phụ.
- Dùng biến màu và component dùng chung, không viết mã màu hay cỡ chữ riêng trong ứng dụng.

## Màu

| Vai trò | Giá trị |
|---|---|
| Nền trang | `#F5F7FA` |
| Thẻ, cửa sổ, ô nhập | `#FFFFFF` |
| Màu nhấn | `#0B63DC` |
| Chữ phụ | `#55657B` |
| Thành công | `#15803D` |
| Cảnh báo | `#B45309` |
| Lỗi, hành động xóa | `#B91C1C` |

- Xanh lá, cam và đỏ chỉ dùng cho trạng thái, luôn đi kèm chữ hoặc icon.
- Mục đang chọn có nền xanh nhạt và chữ màu nhấn, giống nhau ở mọi ứng dụng.
- Chữ đạt tương phản tối thiểu 4.5:1 với nền; icon và viền cần thiết để nhận ra điều khiển đạt 3:1.

## Chữ

| Cỡ | Dùng cho |
|---|---|
| 12px | Chú thích, nhãn phụ, số đếm |
| 13px | Danh sách, bảng, nút, menu |
| 14px | Đoạn văn |
| 16px | Tiêu đề mục |
| 20px | Tiêu đề trang |

- Không dùng chữ nhỏ hơn 12px.
- Câu chữ là tiếng Việt ngắn. Nút bắt đầu bằng động từ, ví dụ "Lưu", "Xóa tệp".

## Khoảng cách và hình khối

- Khoảng cách: 4, 8, 12, 16, 24px.
- Bo góc: 8px cho nút và ô nhập, 12px cho thẻ và cửa sổ, 16px cho hộp thoại. Cửa sổ phóng to không bo góc.
- Chiều cao nút: 28px gọn, 32px thường, 44px trên điện thoại.
- Vùng bấm nhỏ nhất là 24×24px.
- Bóng đổ chỉ dùng cho cửa sổ, menu và hộp thoại.
- Nền kính mờ chỉ dùng cho thanh tác vụ và menu.

## Chuyển động

- Thời lượng 0.15–0.2 giây, không nảy.
- Tôn trọng `prefers-reduced-motion`.
- Phần chờ tải chỉ hiện khi chờ đủ lâu để người dùng nhận ra, không nháy.

## Cửa sổ

- Nút thu nhỏ, phóng to và đóng nằm bên phải, theo kiểu Windows.
- Thanh tiêu đề gồm icon, tên và các nút cửa sổ.

## Thanh tác vụ

Thanh liền chạy hết chiều ngang và sát mép dưới màn hình.

| Phần | Quy tắc |
|---|---|
| Kích thước | Thanh cao 48px, icon 32px, vùng bấm 40px |
| Nền | Trắng mờ nhẹ, một viền mảnh phía trên |
| Bố cục | Trình khởi chạy và ứng dụng là một nhóm ở giữa; giờ và trạng thái ở bên phải |
| Đang dùng | Nền xanh nhạt và một vạch ngắn màu nhấn dưới icon |
| Đang mở, kể cả thu nhỏ | Một chấm xám dưới icon; icon giữ nguyên màu |
| Nhiều cửa sổ | Hai chấm dưới icon, không dùng số đếm; bấm để chọn cửa sổ |
| Tên ứng dụng | Hiện phía trên icon khi rê chuột hoặc focus bằng bàn phím |
| Đóng | Nằm trong menu chuột phải, không đặt nút đóng trên icon |

- Khi quá nhiều ứng dụng, phần icon cuộn ngang; trình khởi chạy và khu giờ luôn hiện.
- Người dùng có thể bật tự ẩn thanh.

## Kiểm tra trước khi hoàn tất

- Không có chữ dưới 12px, mã màu riêng hay bo góc ngoài danh sách.
- Mọi thao tác dùng được bằng bàn phím và thấy rõ vị trí focus.
- Màn hình được xem thật ở cỡ máy tính và cỡ điện thoại.
