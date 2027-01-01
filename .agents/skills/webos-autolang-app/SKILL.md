---
name: webos-autolang-app
description: Tạo, chỉnh sửa và kiểm tra ứng dụng Autolang (.atl) trong kho mã WebOS. Sử dụng khi làm việc với public/apps/, mẫu trong App Studio hoặc khi biên dịch ứng dụng Autolang.
---

# Quy trình làm việc với ứng dụng Autolang

## Trước khi viết mã
- Đọc `AUTOLANG_AGENT_GUIDE.md` để dùng đúng API tĩnh `Os*`, enum UI chuẩn và tránh API cũ đã bị loại bỏ.
- Nếu tạo mới ứng dụng non-native (`engine: "autolang"` hoặc `"quickjs"`), đặt `manifest.author.id = "a41439fe-3096-402b-873b-6c577daf454c"`.
- Hướng tới đường dẫn `~/Apps/<appId>` để mở và sửa trực tiếp được trong App Studio.

## Kiểm tra biên dịch từng ứng dụng
- Chạy `npm run check:apps -- <appId>` để biên dịch riêng ứng dụng đang sửa.
- Dùng `npm run check:apps -- <appId> --json` khi cần đọc chi tiết tệp, dòng, cột và mã lỗi theo cấu trúc JSON.
- Nếu ứng dụng có bài kiểm thử riêng (ví dụ `assistant-app.test.ts`, `journal-app.test.ts`, `uptime-monitor.test.ts`), chạy thêm bằng `npx vitest run <đường_dẫn_test>`.

## Đồng bộ gói ứng dụng công khai
- Sau mỗi lần sửa tệp bên trong `public/apps/<appId>/`, chạy `npm run sync:bundles`.
- Xác minh bằng `npm run check:bundles` để đảm bảo gói `<appId>.webos-project.json` và `public/apps/bundle-history.json` khớp nhau.
