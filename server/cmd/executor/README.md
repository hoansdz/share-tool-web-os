# `server/cmd/executor/` — Tiến trình thực thi Autolang độc lập

Điểm vào của tệp thực thi `autolang-executor`, nhận `ExecutionRequest` dạng JSON qua `stdin` và phát sự kiện JSONL (`log`, `progress`, `checkpoint`, `result`) qua `stdout`.

## Nội dung

- `main.go`: Gọi `executor.RunSubprocess()` để xử lý một lượt thực thi cô lập.

## Kiểm thử

Xây dựng từ thư mục `server/` trên Linux AMD64:

```bash
CGO_ENABLED=1 go build -o bin/autolang-executor ./cmd/executor
```
