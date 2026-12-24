# trial

Chạy thử mọi lịch của một bản triển khai, mỗi lịch một lần, trước khi bản đó được nhận.

- Dùng worker và executor thật. Tác vụ, `OsCache` và `OsCloud` nằm trong bộ nhớ tạm, bắt đầu rỗng và bị bỏ sau khi chạy. Dữ liệu thật không bị đụng tới.
- `OsHttp` vẫn gửi yêu cầu `GET`/`HEAD` thật.
- Input lấy từ `manifest.test.input`. Không có thì dùng `{}` cộng giá trị `default`.
- Mỗi lịch tối đa 30 giây, cả bản tối đa 100 giây, không thử lại. Quá hạn được tính là lỗi.
- Mỗi lúc chỉ có một lượt chạy thử.

`trial_script_test.go` chạy script Autolang thật và cần CGO.

When `Runner.HasAI` is true, trials use `ai.Fake` with each schedule's `manifest.test.ai` JSON fixture for `OsAi.askJson` and make no network or quota calls. When `HasAI` is false, `OsAi` fails with `AI_NOT_CONFIGURED`.

Trials wire `notify.Fake` for `OsNotify`: it validates message rules, sends and stores nothing, and returns `true`.
