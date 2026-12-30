# `src/app/api/apps/publish/` — cổng phát hành ứng dụng lên App Store

Cung cấp API kiểm duyệt, kiểm thử tự động, đóng gói một tệp duy nhất và lưu trữ phiên bản bất biến cho ứng dụng WebOS (Autolang/QuickJS).

## Endpoint

- `GET /api/apps/publish`: trả danh sách các bản phát hành từ `index.json` (chỉ đọc, yêu cầu xác thực).
- `POST /api/apps/publish`: thực thi toàn bộ quy trình kiểm duyệt trước khi phát hành (hoặc kiểm thử trước khi đặt `dryRun: true`).

## Xác thực

- Bearer token khớp `WEBOS_PUBLISH_TOKEN` (so sánh hằng thời gian bằng `crypto.timingSafeEqual`).
- Hoặc phiên đăng nhập Supabase hợp lệ. Nếu `SCHEDULER_OWNER_ID` hoặc `TERMINAL_OWNER_ID` được cấu hình, `user.id` phải khớp.
- Mọi yêu cầu thiếu hoặc sai quyền trả HTTP `401`.

## Đầu vào `POST`

Giới hạn kích thước body: `2 MB` (vượt giới hạn trả HTTP `413`). Truyền đúng một trong hai chế độ:

- `{ path: string, dryRun?: boolean }`: đọc trực tiếp thư mục dự án con dưới `WEBOS_PUBLISH_ROOT` (mặc định `public/apps`). Từ chối đường dẫn tuyệt đối, `..`, liên kết mềm vượt gốc, thiếu `manifest.json`; bỏ qua `node_modules`, `.git`, `*.webos-project.json`; giới hạn tối đa `64` tệp và `2 MB`.
- `{ files: Record<string, string>, dryRun?: boolean }`: nhận toàn bộ nội dung tệp từ Local Terminal (`atl publish`), kiểm tra đường dẫn tương đối an toàn.

## Quy trình kiểm duyệt (Pipeline)

Mọi bước đều phải đạt trước khi ghi bất kỳ tệp nào ra đĩa:

1. **Manifest (`stage: "manifest"`)**: kiểm tra nghiêm ngặt bằng `parseManifest`, từ chối `engine: "native"`, kiểm tra `version` an toàn và tệp `entry` tồn tại.
2. **Kiểm tra tĩnh (`stage: "manifest"`)**: chạy `validateProjectFiles`, từ chối khi có lỗi `severity === "error"`.
3. **Biên dịch (`stage: "compile"`)**: với `engine: "autolang"`, chạy `compileInWorker` và yêu cầu `0` lỗi và `0` cảnh báo.
4. **Chạy thử giao diện (`stage: "preview"`)**: với ứng dụng GUI Autolang, chạy `previewInWorker` và yêu cầu `ok: true`.
5. **Kiểm thử tự động (`stage: "test"`)**: thực thi mọi tệp được khai báo trong `manifest.tests` (mỗi tệp khớp `{ name?, launchPath?, seedFiles?, steps }` và có ít nhất một `assert_ui` hoặc `assert_file`) thông qua `inspect("run_app_tests", ...)`. Chỉ cần một tệp thiếu, sai cấu trúc hoặc thất bại, trả HTTP `422` và không ghi gì.
6. **Đóng gói (`stage: "build"`)**: gọi `buildStoreArtifact` loại bỏ `schedule/**`, `tests/**`, `*.webos-project.json` và các tệp trong `manifest.tests`, nén gọn mã nguồn, băm `integrity.sha256` và bỏ trường `tests` khỏi manifest phát hành.
7. **Lưu trữ bất biến (`stage: "publish"`)**: sử dụng `src/lib/store-release-storage.ts` để lưu tại `releases/<appId>/<version>/<appId>.webos-project.json` và cập nhật `index.json`. Khi backend là `supabase`, gói phát hành được tải lên bucket với `upsert: false` và `index.json` với `upsert: true`; khi backend là `local`, tệp được ghi nguyên tử vào `WEBOS_STORE_DIR`. Nếu phiên bản đã tồn tại, trả HTTP `409`. Phản hồi HTTP `201` trả kèm trường `backend` (`"supabase"` hoặc `"local"`).

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `WEBOS_PUBLISH_TOKEN` | (trống) | Bearer token dành cho CLI / tự động hóa |
| `WEBOS_PUBLISH_ROOT` | `public/apps` | Thư mục gốc cho chế độ `{ path }` |
| `WEBOS_STORE_BACKEND` | tự động | Đặt `"local"` để ép lưu trên ổ đĩa; mặc định chọn `"supabase"` khi đủ biến môi trường Supabase, ngược lại dùng `"local"` |
| `WEBOS_STORE_BUCKET` | `webos-store-releases` | Tên bucket lưu trữ phiên bản bất biến và `index.json` khi dùng backend `supabase` |
| `SUPABASE_URL` (hoặc `NEXT_PUBLIC_SUPABASE_URL`) | (trống) | Địa chỉ dự án Supabase dùng cho backend `supabase` |
| `SUPABASE_SERVICE_ROLE_KEY` | (trống) | Khóa quyền quản trị phía máy chủ để ghi/đọc bucket phát hành |
| `WEBOS_STORE_DIR` | `.webos-data/store-releases` | Thư mục lưu trữ dự phòng cục bộ và `index.json` khi dùng backend `local` |
| `SCHEDULER_OWNER_ID` / `TERMINAL_OWNER_ID` | (trống) | Ràng buộc chủ sở hữu khi xác thực qua Supabase |
