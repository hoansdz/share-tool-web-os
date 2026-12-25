# Ứng dụng native

Cài đặt hiển thị hồ sơ hiện tại hoặc trạng thái chưa đăng nhập. Các nút đồng bộ trong Cài đặt và Tệp chỉ hoạt động khi có phiên Supabase.

Mục Cài đặt đọc phiên bản WebOS từ trường `version` trong `package.json` ở thư mục gốc. Phiên bản từng ứng dụng đã cài được lấy từ manifest của ứng dụng đó.

## Editor

- Đóng cửa sổ còn thay đổi chưa lưu sẽ hỏi lại.
- Kiểu xuống dòng của tệp (CRLF hoặc LF) được giữ khi sửa. Đổi tab và Thay tất cả vẫn hoàn tác được. Đổi tên hoặc di chuyển tệp, thư mục trong Tệp tin thì tab đang mở đi theo đường dẫn mới và giữ phần chưa lưu. Sau khi Thay, con trỏ đứng ngay sau chữ vừa thay. Thông báo "Đã lưu", "Đã thay" hiện ở thanh trạng thái dưới cùng.
- Khi tệp đang sửa bị thay đổi từ nơi khác, Editor hiện thanh cảnh báo với hai lựa chọn Tải lại và Ghi đè. Lưu bị chặn cho tới khi chọn. Quy tắc nằm trong `reconcileTab()` của `editor-model.ts`.
- Đóng tab còn thay đổi thì Editor tự lưu rồi đóng. Khi không lưu được (tệp đã bị sửa hoặc xoá ở nơi khác, không có quyền ghi, lỗi khi lưu), Editor hỏi: Ghi đè hoặc Tạo lại và đóng, Lưu thành, Đóng và bỏ thay đổi, hoặc Huỷ. Quy tắc nằm trong `closeAction()`.
- Khi được ứng dụng khác mở để soạn thảo (`IntentEditor`), Editor chuyển sang một khung nhập văn bản duy nhất kèm bộ đếm từ, nút Huỷ và Xong (phím tắt `Ctrl+Enter`). Bản nháp được lưu cục bộ sau 400 ms ngừng gõ, khi rời trang hoặc đóng cửa sổ, và tự xoá khi quá 30 ngày hoặc khi hoàn tất/bỏ bản viết. Nếu đã có bản viết dở khác với văn bản mở vào, Editor hỏi Dùng bản này hoặc Bỏ trước khi cho gõ tiếp. Số từ tối thiểu chỉ để theo dõi, nút Xong luôn bấm được; ứng dụng gọi tự kiểm tra.

## Tệp tin

- Tệp và thư mục có tên bắt đầu bằng dấu chấm được ẩn. Nút hình con mắt hoặc `Ctrl+H` hiện lại.
- Tải lên nhận văn bản UTF-8 và UTF-16 (`src/lib/decode-text.ts`); bảng mã khác bị từ chối vì lưu lại sẽ hỏng chữ.
- Chép hoặc chuyển thư mục bị lỗi giữa chừng thì phần đã chép được dọn đi, thư mục gốc giữ nguyên.
- Dán nhiều lần tạo tên bản sao mới, không ghi đè. Lỗi tải lên được báo theo tệp. Phím `Delete` và `F2` tuân theo quyền giống các nút.

## Kho ứng dụng

- Kho chỉ hiện dữ liệu có thật: dung lượng đo từ `~/Apps/<id>`, hoặc "Tích hợp" với app hệ thống. Không hiện điểm đánh giá hay lượt tải vì WebOS không thu thập chúng.

## Gỡ ứng dụng

- Nút gỡ ở Cài đặt, Kho, trình khởi chạy, desktop và thanh tác vụ đều gọi `requestUninstallApp()`. Hàm này hỏi lại trước vì gỡ sẽ xóa cả mã nguồn và dữ liệu. App Studio dùng hộp xác nhận riêng.
- "Xuất dữ liệu" trong Cài đặt → Bộ nhớ gọi `exportAllData()` và tải về một ZIP không mã hóa. Mục bị thiếu được liệt kê ngay dưới nút. Dữ liệu app chỉ gồm phần nằm trên thiết bị đang dùng và phần trên OsCloud.
- "Xoá toàn bộ tệp" trong Cài đặt chỉ xóa trên thiết bị; hộp thoại nói rõ bản trên đám mây sẽ được tải về lại.

`ToolButton` có màu di chuột riêng cho nút chính và nút đang bật để chữ luôn đọc được (`ui.test.ts`).

Tệp tin: thanh đường dẫn gộp chung với breadcrumb (tên thân thiện cho các thư mục mặc định, giữ đường dẫn thật ở `title`); bấm vùng trống, nút "Nhập đường dẫn" hoặc `Ctrl+L` để nhập đường dẫn (`~`, tuyệt đối và tương đối). Bộ lọc không phân biệt dấu tiếng Việt. Kết quả đọc chậm của thư mục cũ không thay danh sách của thư mục đang mở.

Kho ứng dụng: ứng dụng đã có trong `shellApps` được tính là đã cài ngay cả khi thiếu bản ghi cài đặt; trước khi lượt kiểm tra đầu tiên hoàn tất, ứng dụng chưa xác định hiển thị nút bị vô hiệu "Đang kiểm tra…".

Cài đặt → Thông báo: bật hoặc tắt thông báo cho thiết bị đang dùng, gửi thử, xem và gỡ các thiết bị đã bật. Trên iPhone và iPad phải thêm WebOS vào Màn hình chính trước. Lần bật đầu tiên phải tải khoảng 13 MB nên màn hình báo “Đang bật…” và chờ tối đa 3 phút.

## Nhật ký hệ thống

`system-log.tsx` hiển thị nhật ký do `src/lib/system-log.ts` ghi: lọc theo mức, app, thời gian, chữ; sự kiện trùng được gộp thành "lặp N lần"; bảng chi tiết kèm các sự kiện trong 5 phút trước đó. **Sao chép báo cáo** chép văn bản đã che dữ liệu riêng vào bộ nhớ tạm. Phần lọc nằm ở `system-log-model.ts` (thuần, có test). Không ghi nội dung người dùng viết vào nhật ký.

## Lịch chạy

`schedules.tsx` hiển thị và điều khiển mọi lịch tự động qua `/api/scheduler`: lọc theo ứng dụng, xem số lượt AI hôm nay, gom thành bốn mục Cần chú ý, Sắp tới, Đang tắt và Đã xong; bật, tắt, chạy ngay, hủy, xóa và mở lịch sử từng lần chạy kèm ghi chép. Hàm định dạng thời gian, nhóm lịch và cảnh báo quyền nằm ở `schedules-model.ts` (thuần, có test theo múi giờ `Asia/Ho_Chi_Minh`).
