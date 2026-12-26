# `server/internal/httpguard/` — HTTP client chống SSRF cho `OsHttp`

Gói này thực thi các yêu cầu HTTP/HTTPS từ máy chủ cho `OsHttp` với kiểm tra chống SSRF, giới hạn thời gian, dung lượng phản hồi và phân loại lỗi.

## Nội dung

- `client.go`: `Client`, `Options`, `Response`, `NewClient`, `Do` và `MarshalResponse`.
- `client_test.go`: Bộ kiểm thử kiểm tra URL, chặn địa chỉ nội bộ, redirect, giới hạn byte và đọc nội dung văn bản.

## Cách hoạt động

- Kiểm tra URL và phân giải DNS ngay trong `DialContext` trước khi mở kết nối mạng; tắt proxy hệ thống (`Proxy: nil`) và tắt keep-alive (`DisableKeepAlives: true`).
- Yêu cầu TLS tối thiểu phiên bản `TLS 1.2`.
- Khi `IncludeBody` bật, chỉ đọc phản hồi có `Content-Type` là `text/*`, `*json` hoặc `*xml`, đọc tối đa `maxBytes + 1` byte để phát hiện `Truncated`.
- Chỉ trả về các header: `content-type`, `server`, `cache-control`, `location`.
- Mã lỗi mạng trả cho app: `TIMEOUT`, `DNS_ERROR`, `TLS_ERROR`, `CONNECTION_ERROR`, `RESTRICTED_DESTINATION`.

## Hợp đồng và giới hạn

- Chỉ hỗ trợ phương thức `GET` và `HEAD`.
- Chỉ cho phép giao thức `http` và `https`; URL tối đa `2048` ký tự và không chứa thông tin đăng nhập.
- Thời gian chờ mặc định: `DefaultTimeoutSeconds` (`15` giây), tối đa `MaxTimeoutSeconds` (`30` giây).
- Dung lượng phản hồi mặc định: `DefaultMaxBytes` (`64 KiB`), tối đa `MaxAllowedBytes` (`256 KiB`).
- Tắt theo dõi redirect mặc định; khi bật, tối đa `MaxRedirects` (`5` lần) và mỗi đích redirect đều được kiểm tra URL.
- `AllowPrivateHosts` chỉ phục vụ unit test với `httptest.Server`, không bao giờ được mở ra qua RPC hoặc script Autolang.

## Kiểm thử

```bash
cd server
go test -tags netgo ./internal/httpguard
```
