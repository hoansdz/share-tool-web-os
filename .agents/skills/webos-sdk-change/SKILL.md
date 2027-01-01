---
name: webos-sdk-change
description: Quy trình cập nhật và xác minh khi thay đổi SDK Autolang, widget UI, compiler hoặc hợp đồng runtime trong WebOS.
---

# Quy trình khi thay đổi SDK / Compiler

## Cập nhật tài liệu đồng bộ
Trước khi hoàn tất, cập nhật đầy đủ các tài liệu bị ảnh hưởng:
1. `README.md` ở gốc dự án (khi tính năng, kiến trúc hoặc luồng làm việc đổi).
2. `README.md` của từng thư mục đã sửa (ví dụ `src/components/ui-renderer/README.md`, `src/runtime/worker/engine/autolang/README.md`).
3. `AUTOLANG_AGENT_GUIDE.md` (khi đổi API SDK, widget, enum, modifier hoặc quy tắc compiler).
4. `src/apps/native/studio/autolang-docs.ts` (tài liệu hiển thị trong App Studio).

## Thứ tự kiểm tra bắt buộc
1. `npm run check:apps` — biên dịch lại toàn bộ ứng dụng Studio, Public, Sample và Docs (dùng `--json` để gom lỗi tự động theo tệp và dòng).
2. `npm run typecheck` — kiểm tra kiểu TypeScript trên toàn bộ kho mã.
3. `npm run test:autolang` — chạy toàn bộ kiểm thử Autolang, đồng bộ tài liệu (`autolang-docs.test.ts`) và kiểm tra bundle (`public-bundles.test.ts`).
4. Nếu có sửa tệp trong `public/apps/`, chạy `npm run sync:bundles` rồi `npm run check:bundles`.
