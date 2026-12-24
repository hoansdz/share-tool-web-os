# Nhật ký

Ứng dụng Autolang viết nhật ký hằng ngày theo số từ tối thiểu, lưu trữ chính trên đám mây (`OsCloud`) và nhận xét tham khảo bằng `OsAi`. Toàn bộ thao tác mạng chạy nền bằng `*Async` và xử lý qua `onAsyncResult` để giao diện luôn phản hồi ngay.

## Cấu trúc

- `manifest.json` — quyền `ui`, `notifications`, `cloud` (đọc/ghi), `ai`; không dùng `fs`, không mở `net`.
- `shared/models.atl` — các lớp `@json` cho bài viết, nhận xét, tóm tắt ngày, cài đặt, bản nháp cục bộ, các đối tượng trạng thái tác vụ (`SaveOpState`, `ReviewOpState`, `ClockSyncState`, `RebuildOpState`, `DateNote`) và các hàm tiện ích ngày/từ.
- `lib/clock.atl` — phân tích độ lệch giờ máy chủ từ kết quả `OsCloud.listAsync("")` sau khi ghi `clock.txt`; giữ độ lệch giờ gần nhất nếu mất kết nối.
- `lib/store.atl` — đọc/ghi bản nháp cục bộ `OsData`, phân tích kết quả `readTextAsync` trực tiếp (không gọi `exists` trước), phân biệt tệp chưa có với lỗi đọc, bộ đệm bài viết gần đây và các hàm tính chuỗi ngày/thống kê.
- `lib/review.atl` — tạo lời nhắc AI tách dữ liệu khỏi hướng dẫn, ánh xạ lỗi theo `result.code`, chuẩn hóa trường thiếu và kẹp điểm 0..9 theo bước 0.5.
- `lib/views.atl` — 4 màn hình: **Hôm nay**, **Lịch** (gồm giải quyết xung đột bản nháp ngày cũ), **Tiến bộ**, **Cài đặt**; hiển thị khung chờ (`Skeleton`) khi chưa có dữ liệu và trạng thái đang xử lý trên nút/vùng kết quả.
- `main.atl` — điều phối vòng đời bất đồng bộ:
  - Khi mở ứng dụng: vẽ ngay giao diện từ độ lệch giờ gần nhất và bản nháp cục bộ (nếu có), sau đó tải nền đồng hồ, cài đặt, chỉ mục và bài viết hôm nay.
  - Mọi mã yêu cầu theo ngày đều chứa ngày (`today:<ngày>`, `day:<ngày>`, `save-read:<ngày>`, `save-write:<ngày>`, `review:<ngày>`, `past-upload-read:<ngày>`).
  - Lưu theo hàng đợi từng ngày: ghi bản nháp cục bộ ngay, kiểm tra `revision` trước khi ghi, giữ nguyên nội dung mới gõ trong lúc đang lưu để lưu ở lượt tiếp theo.
  - Nhận xét AI chạy nền qua `OsAi.askJsonAsync`, cập nhật lượt còn lại bằng `OsAi.remainingAsync`, đánh dấu `reviewStale` nếu nội dung thay đổi trong lúc chờ và chỉ ghi vào đúng ngày được yêu cầu.
  - Dựng lại chỉ mục đọc tối đa 8 tệp cùng lúc và không lưu khi còn tệp lỗi.

## Viết trong Editor

Nút **Viết trong Editor** gọi `OsIntent.editText("write:<ngày>", ...)`; ô viết trong Nhật ký chỉ đọc cho tới khi bấm Xong hoặc Huỷ ở Editor. Bài trả về sau khi ngày đó đã khóa không được ghi vào nhật ký mà nằm trong `late.json` (`OsData`) và hiện thành thẻ chỉ đọc để chép lại.

## Lưu trữ

- `entries/<YYYY>/<YYYY-MM-DD>.json` (nguồn sự thật trên `OsCloud`).
- `index.json` (chỉ mục đệm cho lịch và tiến bộ).
- `settings.json` (số từ tối thiểu 20..2000, ngôn ngữ nhận xét `Tiếng Việt` / `English`).
- `draft-<YYYY-MM-DD>.json` (bản nháp cục bộ trong `OsData`, ghi trước khi ghi đám mây và chỉ xóa sau khi đồng bộ khớp nội dung).
