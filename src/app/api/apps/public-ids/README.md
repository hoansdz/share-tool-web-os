# `src/app/api/apps/public-ids/` — danh sách app công khai

`GET /api/apps/public-ids` trả về danh sách thư mục công khai có `manifest.json` trong `public/apps/`. Phản hồi đặt `Cache-Control: no-store` để phản ánh app mới được tạo qua MCP.
