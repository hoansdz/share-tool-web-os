---
name: webos-verify
description: Danh sách kiểm tra chuẩn trước khi bàn giao thay đổi mã nguồn trong kho mã WebOS.
---

# Quy trình xác minh trước khi hoàn tất

Chạy đúng các lệnh phù hợp với phạm vi thay đổi:

1. **Kiểm tra kiểu dữ liệu (luôn chạy):**
   `npm run typecheck`
2. **Nếu có sửa ứng dụng Autolang:**
   `npm run check:apps -- <appId>` (hoặc `npm run check:apps` cho toàn bộ ứng dụng)
3. **Nếu có sửa tệp trong `public/apps/`:**
   `npm run sync:bundles` rồi `npm run check:bundles`
4. **Chạy kiểm thử mục tiêu:**
   `npx vitest run <tệp_kiểm_thử_liên_quan>`
5. **Nếu có thay đổi SDK, compiler, widget hoặc tài liệu Autolang:**
   `npm run test:autolang`
