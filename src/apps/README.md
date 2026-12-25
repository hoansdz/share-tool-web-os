# `src/apps/` — registry gói công cụ

Bộ kiểm thử lấy snapshot của dự án chỉ khi phiên Supabase hiện tại khớp với phạm vi của hệ thống tệp.

`registry.ts` là **điểm duy nhất** shell dùng để tìm và tải app. Có hai loại app:

- **Native** (`kind: "native"`): app hệ thống tin cậy nằm trong `src/apps/native/` (Files, Editor, Terminal, Store, Settings, Nhật ký hệ thống), manifest sinh từ descriptor, `supportsMobile: true`, không cần tải file.
- **Sandbox** (`kind: "sandbox"`, có `engine`: `"autolang"` | `"quickjs"`): gói app chạy trong Worker. App do App Studio tạo nằm ở `~/Apps/<id>`; chỉ `public/apps/note|data-explorer|mock-api-tester|quickjs-lab|journal|assistant` còn là gói mẫu public (note là fallback). `calculator`, `focus-clock` đã chuyển thành project template trong `src/apps/native/studio/templates.ts`.

```
/apps/<id>/manifest.json   → parseManifest() (zod), supportsMobile là tuỳ chọn nhưng bắt buộc phải true để mở trên điện thoại
/apps/<id>/<manifest.entry> → entry và các module đã khai báo
~/Apps/<id>/manifest.json  → app App Studio (có thể có thêm lib/*.atl, main.js modules)
```

API:

- `listBuiltInApps()` — danh sách descriptor (id, icon, accent, label, kind, engine) cho icon desktop, Spotlight launcher, dock và Settings.
- `getDescriptor(appId)` — metadata trình bày, không tin cậy cho bảo mật.
- `resolveAppVisual(appId, manifest?)` (`app-visual.ts`) — biểu tượng và màu của app, dùng chung cho desktop, thanh tác vụ, launcher, thanh tiêu đề, điện thoại và Kho. Thứ tự: descriptor → danh mục Kho → `icon` trong manifest → mặc định. Không tự chọn icon ở từng nơi. Giá trị `icon` hợp lệ: `notebook`, `plug`, `folder`, `editor`, `terminal`, `store`, `settings`, `monitor`, `calculator`, `timer`.
- `nativeManifest(descriptor)` — manifest tin cậy cho app native.
- `loadManifest(appId)` — validate + kiểm tra `manifest.id === appId`.
- `loadApp(appId)` — trả `{ manifest, source }`.
- `loadCustomApp` / `saveCustomApp` / `removeCustomApp` (`custom-apps.ts`) — dùng chung một khóa Web Locks theo người dùng và app: mở app giữa lúc cập nhật sẽ chờ ghi xong, kể cả khi tab khác đang ghi. Không gọi lồng các hàm này cho cùng một app.

`fetch` dùng `cache: "no-store"`; PWA dùng NetworkFirst cho /apps/ và dùng bản lưu khi mất mạng. Không giữ cache mã nguồn theo phiên.

## Thêm app mẫu

1. Ưu tiên tạo dự án trong App Studio: chọn template, khai báo `supportsMobile` (mặc định `true`), dùng **Tài liệu Autolang** trong app để xem hướng dẫn.
2. Nếu cần gói public: tạo `public/apps/<id>/manifest.json` + `main.atl` (Autolang) hoặc `main.js` (QuickJS) với `supportsMobile: true`.
3. Thêm descriptor vào `DESCRIPTORS` trong `registry.ts` (kèm `kind: "sandbox"` và `engine`).
4. app-host-manager tự đăng ký manifest, record install và mở Worker; Launcher/App Store lọc app không hỗ trợ trên điện thoại, `openApp` báo lỗi tiếng Việt nếu cố mở.

Contract manifest nằm ở `src/runtime/contracts/manifest.ts`. Ví dụ thực tế nằm ở `public/apps/README.md`.

## Chế độ chia sẻ

`src/runtime/shell/shared-app.ts` sinh `/share/<appId>` (và `/?shared=<appId>`); component `SharedAppShell` chạy app toàn màn hình, không chrome OS, vẫn dùng dữ liệu app theo user. Liên kết sai slug hoặc app không hỗ trợ điện thoại bị chặn với thông báo tiếng Việt.

## Native app

Thêm app native = thêm descriptor `kind: "native"` + component trong `src/apps/native/` và map trong `src/apps/native/index.ts`. Native app là mã tin cậy của shell nên bỏ qua Worker/sandbox, nhưng dùng chung window chrome, settings, thông báo và cây FS `src/lib/os-fs.ts`. Shell vẫn bắt lỗi runtime của native app vào `useErrorStore` để hiện trong Chẩn đoán.

## Đổi sang Store/CDN

Chỉ thay phần `fetchText()` trong file này (URL, auth, signature). Giữ nguyên `loadApp()` trả `{ manifest, source }` nên shell và Worker không đổi.

> Phase 2: verify `integrity.sha256` của source trước khi trả về.

Editor tích hợp trình đọc Markdown và soạn thảo mã. Các ID `notepad-pro` và `markdown-preview` chuyển sang `editor` khi mở. Hai dự án mẫu Autolang vẫn có trong Studio.

### Kiểm tra app đã lưu

Thư mục `~/Apps/.history` chứa bản sao lưu của registry nên được loại khỏi danh sách dự án cần biên dịch.

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

### Tự tải lại ứng dụng

Khi cập nhật bằng AI, sửa đúng dự án đang chạy. `~/Apps/<id>` được ưu tiên trước `public/apps/<id>`. Bản public cùng tên không ghi đè bản cá nhân. Nếu dự án cá nhân hỏng, kiểm tra manifest và entry trong App Studio.

Shell kiểm tra lại app GUI sandbox sau khi ghi file (gom thay đổi trong 500 ms), khi mở lại hoặc quay về tab, và mỗi 10 giây khi tab hiển thị. Khi manifest, mã chính hoặc module thay đổi, shell chờ Worker rảnh, cửa sổ đã lưu và hộp thoại đã đóng rồi thay Worker, giữ cửa sổ và file đang mở. App có bản nháp cần báo `OsWindow.setDirty(true)` và đặt lại `false` khi đã lưu. Dữ liệu đã lưu vẫn còn. Trạng thái chỉ giữ trong RAM sẽ khởi tạo lại. Lệnh CLI đọc bản mới ở lần chạy tiếp theo.


## Scheduler

Test Notepad++ duyệt cả footer của modal và kiểm tra nâng cấp giữ nguyên sửa đổi cục bộ.

Registry ưu tiên app native và ~/Apps. Khi khởi động, installedPublicIds đối chiếu lịch sử với danh sách động từ /api/apps/public-ids. Chạy registry-public.test.ts để kiểm tra. ID trong lịch sử cài đặt không tự tạo đường dẫn tải manifest tĩnh.

Kiểm thử ứng dụng đã lưu đọc cả `schedule/*.manifest.json` để sinh đúng tham số của Scheduler khi biên dịch Autolang.

## Cập nhật app đã cài

Bản cài từ mẫu lưu `templateHash`. `detectTemplateStatus()` so tệp trên máy với mẫu hiện tại, và `updateAppFromTemplate()` thay bằng mẫu mới. Mỗi khi sửa một app mẫu đã phát hành, thêm hash cũ vào `RELEASED_STARTER_HASHES` (`src/apps/native/studio/templates.ts`) để bản cài cũ được nhận là chưa chỉnh sửa.

Khi mở WebOS, sau bước đồng bộ đám mây, `autoUpdateApps()` ép mọi app mẫu và app có gói public lên bản mới nhất, không hỏi người dùng:

- App đã sửa trong App Studio hoặc đã khôi phục bản cũ cũng bị thay. Shell thông báo tên các app này (`overwritten`). Muốn giữ bản riêng thì dùng mã app khác.
- Bản phát hành chỉ đổi `manifest.json` cũng được cập nhật, miễn là số phiên bản tăng: mã băm và so sánh tệp không tính manifest.
- `templateHash`, `RELEASED_STARTER_HASHES` và `public/apps/bundle-history.json` (do `npm run sync:bundles` ghi) cho biết bản trên máy là bản phát hành hay bản đã sửa.
- Trang hoặc máy chủ cũ hơn không hạ cấp bản phát hành mới hơn: bỏ qua khi số phiên bản trên máy cao hơn, hoặc khi bản chưa sửa không có trong danh sách đã phát hành. Bản trước khi cập nhật vẫn nằm trong lịch sử phiên bản.

Test: `auto-update.test.ts`.

`readProjectFiles(appId)` và `readProjectFilesWithDrafts(appId, drafts)` nhận mã app, không nhận đường dẫn; truyền đường dẫn sẽ báo lỗi rõ ràng. Hàm thứ hai chồng bản nháp chưa lưu lên tệp trên đĩa, dùng cho Build và Schedule.

`listPublicBundleIds()` đọc `/api/apps/public-bundles` để chỉ kiểm tra bản cập nhật của app có gói. `AppRegistryEntry.sizeBytes` là dung lượng thật của app đã cài, `null` khi không có thư mục.
