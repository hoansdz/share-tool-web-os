# `src/app/api/apps/public-bundles/` — danh sách gói cập nhật công khai

`GET /api/apps/public-bundles` trả về id các app trong `public/apps/` có gói `<id>.webos-project.json`. Kho ứng dụng dùng danh sách này để kiểm tra bản cập nhật và cài đặt mà không gửi yêu cầu 404 cho app không có gói; phản hồi đặt `Cache-Control: no-store`.
