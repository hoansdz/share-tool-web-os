---
name: webos-public-bundles
description: Đồng bộ và kiểm tra các gói ứng dụng công khai trong public/apps/ cùng lịch sử phiên bản bundle-history.json.
---

# Quản lý gói ứng dụng công khai (`public/apps/`)

## Quy tắc bắt buộc
- Mỗi khi thêm hoặc sửa bất kỳ tệp nào trong `public/apps/<appId>/`, luôn chạy `npm run sync:bundles`.
- Luôn giữ lại và commit `public/apps/bundle-history.json`; không bao giờ xóa hash cũ khỏi tệp này vì nó dùng để phân biệt bản phát hành gốc với bản người dùng đã chỉnh sửa khi tự động cập nhật.

## Lệnh kiểm tra
- Đồng bộ lại gói và ghi nhận lịch sử phiên bản: `npm run sync:bundles`
- Kiểm tra tính toàn vẹn không ghi đè: `npm run check:bundles`
- Biên dịch kiểm tra riêng một gói: `npm run check:apps -- <appId>`
