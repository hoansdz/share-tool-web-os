# `src/apps/native/` — ứng dụng hệ thống native

Chứa các ứng dụng tin cậy chạy trực tiếp trong shell WebOS (không qua Worker sandbox), dùng chung window chrome, cài đặt, thông báo và hệ thống tệp `src/lib/os-fs.ts`.

## Nội dung

| Ứng dụng / Tệp | Vai trò |
| --- | --- |
| `editor.tsx`, `editor-model.ts`, `intent-editor.tsx` | Trình soạn thảo nhiều tab, Markdown và chế độ `IntentEditor` |
| `files.tsx`, `SystemFilePicker.tsx` | Ứng dụng Tệp tin và hộp thoại chọn tệp hệ thống |
| `settings.tsx` | Cài đặt giao diện, tài khoản, thông báo, bộ nhớ và đồng bộ |
| `store/` | Kho ứng dụng — xem [store/README.md](store/README.md) |
| `studio/` | App Studio — xem [studio/README.md](studio/README.md) |
| `terminal/` | Terminal cục bộ và Cloud — xem [terminal/README.md](terminal/README.md) |
| `system-log.tsx`, `system-log-model.ts` | Nhật ký hệ thống và bộ lọc/chẩn đoán |
| `schedules.tsx`, `schedules-model.ts` | Quản lý lịch chạy tự động qua `/api/scheduler` |
| `ui.tsx` | Các nút/hộp thoại dùng chung (`ToolButton` có màu di chuột riêng cho nút chính và nút đang bật) |

## Cách hoạt động

### Editor

- Đóng cửa sổ còn thay đổi chưa lưu sẽ hỏi lại.
- Kiểu xuống dòng của tệp (CRLF hoặc LF) được giữ khi sửa. Đổi tab và Thay tất cả vẫn hoàn tác được. Đổi tên hoặc di chuyển tệp, thư mục trong Tệp tin thì tab đang mở đi theo đường dẫn mới và giữ phần chưa lưu. Sau khi Thay, con trỏ đứng ngay sau chữ vừa thay. Thông báo "Đã lưu", "Đã thay" hiện ở thanh trạng thái dưới cùng.
- Khi tệp đang sửa bị thay đổi từ nơi khác, Editor hiện thanh cảnh báo với hai lựa chọn **Tải lại** và **Ghi đè**. Lưu bị chặn cho tới khi chọn. Quy tắc nằm trong `reconcileTab()` của `editor-model.ts`.
- Đóng tab còn thay đổi thì Editor tự lưu rồi đóng. Khi không lưu được (tệp đã bị sửa hoặc xóa ở nơi khác, không có quyền ghi, lỗi khi lưu), Editor hỏi: **Ghi đè / Tạo lại và đóng**, **Lưu thành**, **Đóng và bỏ thay đổi**, hoặc **Huỷ**. Quy tắc nằm trong `closeAction()`.
- Khi được ứng dụng khác mở để soạn thảo (`IntentEditor`), Editor chuyển sang một khung nhập văn bản duy nhất kèm bộ đếm từ, nút **Huỷ** và **Xong** (`Ctrl+Enter`). Bản nháp lưu cục bộ sau `400 ms` ngừng gõ, khi rời trang hoặc đóng cửa sổ, và tự xóa khi quá `30` ngày hoặc khi hoàn tất/bỏ bản viết. Nếu đã có bản viết dở khác với văn bản mở vào, Editor hỏi **Dùng bản này** hoặc **Bỏ**. Số từ tối thiểu chỉ để theo dõi; nút **Xong** luôn bấm được.

### Tệp tin

- Tệp và thư mục có tên bắt đầu bằng dấu chấm được ẩn. Nút hình con mắt hoặc `Ctrl+H` hiện lại.
- Tải lên nhận văn bản UTF-8 và UTF-16 (`src/lib/decode-text.ts`); bảng mã khác bị từ chối. Hỗ trợ kéo-thả tệp trực tiếp từ máy tính vào vùng danh sách tệp để tải lên thư mục hiện tại (dùng chung quy trình kiểm tra quyền ghi và giải mã với nút tải lên).
- Chép hoặc chuyển thư mục bị lỗi giữa chừng thì phần đã chép được dọn đi, thư mục gốc giữ nguyên.
- Dán nhiều lần tạo tên bản sao mới, không ghi đè. Lỗi tải lên được báo theo tệp. Phím `Delete` và `F2` tuân theo quyền giống các nút.
- Thanh đường dẫn gộp chung với breadcrumb (tên thân thiện cho thư mục mặc định, giữ đường dẫn thật ở `title`); bấm vùng trống, nút **Nhập đường dẫn** hoặc `Ctrl+L` để nhập đường dẫn (`~`, tuyệt đối, tương đối). Bộ lọc không phân biệt dấu tiếng Việt. Kết quả đọc chậm của thư mục cũ không thay danh sách của thư mục đang mở.

### Kho ứng dụng và Cài đặt

- Kho chỉ hiện dữ liệu có thật: dung lượng đo từ `~/Apps/<id>`, hoặc "Tích hợp" với app hệ thống. Ứng dụng có trong `shellApps` được tính là đã cài kể cả khi thiếu bản ghi cài đặt; trước khi lượt kiểm tra đầu tiên hoàn tất, ứng dụng chưa xác định hiển thị nút bị vô hiệu "Đang kiểm tra…".
- Cài đặt → **Ứng dụng** có mục **Dịch vụ nền & khởi động cùng** để xem trạng thái bộ điều phối, bật/tắt khởi động cùng, chạy ngay hoặc dừng từng dịch vụ hệ thống và dịch vụ do ứng dụng khai báo.
- Cài đặt → **Ứng dụng** → **Mở cùng WebOS** chọn app tự mở khi WebOS khởi động; lựa chọn này được ưu tiên hơn `autoStart` trong manifest.
- Cài đặt hiển thị hồ sơ hiện tại hoặc trạng thái chưa đăng nhập; các nút đồng bộ chỉ hoạt động khi có phiên Supabase. Phiên bản WebOS đọc từ trường `version` trong `package.json`; phiên bản app lấy từ manifest.
- Cài đặt → **Thông báo**: bật/tắt thông báo cho thiết bị đang dùng, gửi thử, xem và gỡ thiết bị đã bật. Trên iPhone và iPad phải thêm WebOS vào Màn hình chính trước. Lần bật đầu tiên tải khoảng `13 MB` nên màn hình báo "Đang bật…" và chờ tối đa `3` phút.
- Nút gỡ ở Cài đặt, Kho, trình khởi chạy, desktop và thanh tác vụ đều gọi `requestUninstallApp()` để hỏi xác nhận trước khi xóa mã nguồn và dữ liệu. App Studio dùng hộp xác nhận riêng.
- **Xuất dữ liệu** trong Cài đặt → Bộ nhớ gọi `exportAllData()` và tải về một ZIP không mã hóa; mục bị thiếu được liệt kê ngay dưới nút.
- **Xoá toàn bộ tệp** trong Cài đặt chỉ xóa trên thiết bị; hộp thoại nêu rõ bản trên đám mây sẽ được tải về lại.

### Nhật ký hệ thống

`system-log.tsx` hiển thị nhật ký do `src/lib/system-log.ts` ghi (tối đa `1000` bản ghi gần nhất; sự kiện thông tin thường được giữ tạm và chỉ ghi vào nhật ký khi phát sinh cảnh báo hoặc lỗi): lọc theo mức, app, thời gian, chữ; sự kiện trùng gộp thành "lặp N lần"; bảng chi tiết kèm các sự kiện trong `5` phút trước đó. **Sao chép báo cáo** chép văn bản đã che dữ liệu riêng vào bộ nhớ tạm. Phần lọc nằm ở `system-log-model.ts`. Không ghi nội dung người dùng viết vào nhật ký.

### Lịch chạy

`schedules.tsx` hiển thị và điều khiển mọi lịch tự động qua `/api/scheduler`: lọc theo ứng dụng, xem số lượt AI hôm nay, gom thành bốn mục **Cần chú ý**, **Sắp tới**, **Đang tắt** và **Đã xong**; bật, tắt, chạy ngay, hủy, xóa và mở lịch sử từng lần chạy kèm ghi chép. Hàm định dạng thời gian, nhóm lịch và cảnh báo quyền nằm ở `schedules-model.ts` (múi giờ `Asia/Ho_Chi_Minh`).

**Link API** (`schedules-api-links.tsx`) liệt kê mọi lịch có khai báo `export`: trạng thái, link, khóa, số lượt gọi và lỗi gần nhất; mở, tắt, đổi khóa. Không sửa lịch ở đây; lịch chỉ đổi khi triển khai lại từ App Studio.

## Kiểm thử

- `src/apps/native/editor.test.ts`
- `src/apps/native/intent-draft.test.ts`
- `src/apps/native/schedules-model.test.ts`
- `src/apps/native/system-log-model.test.ts`
- `src/apps/native/ui.test.ts`
