# `server/internal/trial/` — Chạy thử lịch trình trước khi triển khai

Gói này chạy thử mọi lịch của một bản triển khai, mỗi lịch một lần, trước khi bản mới được chấp nhận.

## Nội dung

- `trial.go`: `Runner` điều phối các lượt chạy thử cô lập.
- `trial_test.go`, `trial_ai_test.go`, `trial_notify_test.go`, `trial_script_test.go`: Bộ kiểm thử chạy thử (riêng `trial_script_test.go` chạy script Autolang thật và cần CGO).

## Cách hoạt động

- Dùng worker và executor thật. Tác vụ, `OsCache` và `OsCloud` nằm trong bộ nhớ tạm, bắt đầu rỗng và bị hủy sau khi chạy xong nên không chạm vào dữ liệu thật.
- `OsHttp` vẫn gửi yêu cầu `GET`/`HEAD` thật.
- Dữ liệu đầu vào lấy từ `manifest.test.input`; nếu không có thì dùng `{}` cộng với các giá trị `default` trong schema.
- Khi `Runner.HasAI` bật, bước chạy thử dùng `ai.Fake` cùng dữ liệu mẫu `manifest.test.ai` cho `OsAi.askJson` (không gọi mạng hoặc trừ hạn mức). Khi `Runner.HasAI` tắt, `OsAi` trả lỗi `AI_NOT_CONFIGURED`.
- Bước chạy thử gắn `notify.Fake` cho `OsNotify`: chỉ kiểm tra quy tắc thông điệp, không gửi hay lưu và trả về `true`.

## Hợp đồng và giới hạn

- Mỗi lịch tối đa `30` giây; toàn bộ bản triển khai tối đa `100` giây; không thử lại. Quá hạn được tính là lỗi.
- Tại một thời điểm chỉ chạy một lượt chạy thử.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/trial
```
