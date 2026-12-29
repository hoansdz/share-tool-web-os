# `server/internal/ai/` — Bộ định tuyến AI cho `OsAi` và `/v1/ai/*`

Gói này cung cấp client phía máy chủ cho các cổng chat completion tương thích OpenAI, phục vụ `OsAi` và các endpoint `/v1/ai/*`.

## Nội dung

- `ai.go`: Client gọi cổng AI, kiểm tra đầu vào, quản lý hạn mức theo ngày, kiểu lỗi `*ai.Error` và `Fake` phục vụ chạy thử.
- `route.go`: Bộ định tuyến nhiều cổng theo thứ tự ưu tiên, kiểm tra quyền riêng tư và hạ bậc tạm thời khi cổng lỗi.
- `ai_test.go`, `route_test.go`: Bộ kiểm thử client và bộ định tuyến.

## Cách hoạt động

- Yêu cầu mặc định là riêng tư trừ khi `Request.Public` được bật (các lịch có quyền `ai.public`). Yêu cầu riêng tư chỉ đi tới cổng `main` và các cổng có `_PRIVATE=true`.
- Khi một cổng trả lỗi, phản hồi chậm, bị cắt hoặc không hợp lệ, bộ định tuyến tự chuyển sang cổng hợp lệ tiếp theo; mỗi cổng nhận phần thời gian còn lại bằng nhau.
- Sau lỗi HTTP `429`, cổng bị đẩy xuống cuối trong `2` phút; sau HTTP `401`/`403`, cổng bị đẩy xuống cuối trong `10` phút. Nên dùng khóa riêng cho từng cổng vì hạn mức nhà cung cấp thường tính theo dự án.
- `Ask` kiểm tra đầu vào, trừ trước một lượt từ `Counter` trước khi gọi cổng (không hoàn lại; chuyển cổng dự phòng không trừ thêm lượt), từ chối redirect, giới hạn đọc phản hồi `1 MB` và áp dụng thời gian chờ `90` giây. Các lịch truyền `Request.Timeout = ScheduleTimeout` (`120` giây).
- Ghi một dòng log không chứa thông tin chủ sở hữu cho mỗi lần thử cổng, chỉ gồm nhà cung cấp, mã trạng thái, thời lượng và số token.
- `Fake` trả kết quả tất định cho bước chạy thử khi triển khai mà không gọi mạng hoặc trừ hạn mức.

## Hợp đồng và giới hạn

- Yêu cầu JSON nhận một đối tượng JSON kể cả khi mô hình thêm câu dẫn, khối mã hoặc để xuống dòng thô trong chuỗi; từ chối mảng, JSON bị cắt giữa chừng và câu trả lời có hai đối tượng.
- Lỗi có kiểu `*ai.Error` định dạng `CODE: message`, không bao giờ chứa prompt, nội dung trả lời, mảnh JSON bị từ chối hay thân phản hồi lỗi của cổng.

## Cấu hình

`FromEnv(counter)` đọc các biến môi trường:

- `AI_BASE_URL` (mặc định `https://api.vilao.ai/v1`)
- `AI_API_KEY`
- `AI_MODEL`
- `AI_DAILY_LIMIT` (mặc định `50`; `0` để tắt AI)
- `AI_MAX_PROMPT_CHARS` (mặc định `24000`)
- `AI_MAX_TOKENS` (mặc định `4000`)
- `AI_DAY_TIMEZONE` (mặc định `Asia/Ho_Chi_Minh`)
- `AI_PROVIDERS` (mặc định `gemini,main`): Danh sách cổng theo thứ tự định tuyến. `main` dùng ba biến đầu tiên; tên khác đọc `AI_<NAME>_BASE_URL`, `_API_KEY`, `_MODEL`, `_REASONING_EFFORT`, `_PRIVATE` (dấu gạch ngang đổi thành gạch dưới). `gemini` có cấu hình sẵn nên chỉ cần `AI_GEMINI_API_KEY`. Cổng thiếu khóa, URL hoặc model bị bỏ qua; `main` được tự động thêm cuối danh sách nếu chưa có.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/ai
```
