# `src/apps/` — registry gói công cụ

`registry.ts` là điểm duy nhất shell dùng để tìm và tải ứng dụng native (`src/apps/native/`) lẫn ứng dụng sandbox (`~/Apps/<id>` và `/apps/<id>/`).

## Nội dung

- `registry.ts`: danh sách `DESCRIPTORS` gồm 8 ứng dụng native tin cậy (`files`, `editor`, `terminal`, `app-studio`, `store`, `settings`, `system-log`, `schedules`) cùng các hàm `listBuiltInApps()`, `getDescriptor()`, `isBuiltInDefaultApp()`, `nativeManifest()`, `loadManifest()`, `installedPublicIds()`, `loadApp()`.
- `app-visual.ts`: `resolveAppVisual(appId, manifest?)` chọn biểu tượng và màu dùng chung cho desktop, thanh tác vụ, launcher, thanh tiêu đề, điện thoại và Kho ứng dụng. Thứ tự ưu tiên: descriptor → danh mục Kho → `icon` trong manifest → mặc định. Giá trị `icon` hợp lệ trong `APP_ICONS`: `notebook`, `plug`, `folder`, `editor`, `terminal`, `store`, `settings`, `monitor`, `calculator`, `timer`, `code`, `calendar`, `activity`.
- `custom-apps.ts`: `loadCustomApp`, `saveCustomApp`, `removeCustomApp`, `readProjectFiles(appId)`, `readProjectFilesWithDrafts(appId, drafts)`.
- `app-registry.ts`: `listPublicBundleIds()` (đọc `/api/apps/public-bundles`), `detectTemplateStatus()`, `updateAppFromTemplate()`, `autoUpdateApps()`, `AppRegistryEntry.sizeBytes` (dung lượng thật trong `~/Apps`, `null` khi không có thư mục).
- `native/`: các ứng dụng hệ thống tin cậy — xem [native/README.md](native/README.md).

## Cách hoạt động

### Phân loại và nạp ứng dụng

- **Native** (`kind: "native"`): mã tin cậy nằm trong `src/apps/native/`, bỏ qua Worker/sandbox, manifest sinh từ descriptor (`supportsMobile: true`, riêng `app-studio` là `false` để ẩn trên điện thoại), dùng chung window chrome, settings, thông báo và `src/lib/os-fs.ts`. Lỗi runtime của native app vẫn được ghi vào `useErrorStore`.
- **Sandbox** (`kind: "sandbox"`, `engine`: `"autolang"` | `"quickjs"`): gói chạy trong Worker. `~/Apps/<id>` luôn ưu tiên trước `public/apps/<id>/`. Các gói mẫu công khai nằm ở `public/apps/` (`assistant`, `data-explorer`, `journal`, `mock-api-tester`, `note`, `quickjs-lab`, `save-game`, `uptime-monitor`).
- `loadCustomApp`, `saveCustomApp`, `removeCustomApp` dùng chung khóa Web Locks theo người dùng và app: mở app giữa lúc cập nhật sẽ chờ ghi xong kể cả khi tab khác đang ghi. Không gọi lồng các hàm này cho cùng một app.
- `fetch` dùng `cache: "no-store"`; PWA dùng NetworkFirst cho `/apps/` và dùng bản lưu khi mất mạng. Không giữ cache mã nguồn theo phiên.
- `installedPublicIds` đối chiếu lịch sử cài đặt với danh sách động từ `/api/apps/public-ids`; ID trong lịch sử không tự tạo đường dẫn tải manifest tĩnh.
- Editor tích hợp trình đọc Markdown và soạn thảo mã. Các ID `notepad-pro` và `markdown-preview` chuyển sang `editor` khi mở.

### Chế độ chia sẻ

`src/runtime/shell/shared-app.ts` sinh `/share/<appId>` (và `/?shared=<appId>`). Component `SharedAppShell` chạy ứng dụng toàn màn hình, không chrome OS, dùng dữ liệu app theo người dùng. Liên kết sai slug hoặc app không hỗ trợ điện thoại bị chặn với thông báo tiếng Việt.

### Tự tải lại ứng dụng

Shell kiểm tra lại app GUI sandbox sau khi ghi tệp (gom thay đổi trong `500 ms`), khi mở lại hoặc quay về tab, và mỗi `10` giây khi tab hiển thị. Khi manifest, mã chính hoặc module thay đổi, shell chờ Worker rảnh, cửa sổ đã lưu và hộp thoại đã đóng rồi thay Worker, giữ cửa sổ và tệp đang mở. App có bản nháp cần báo `OsWindow.setDirty(true)` và đặt lại `false` khi đã lưu. Dữ liệu đã lưu vẫn còn; trạng thái chỉ giữ trong RAM sẽ khởi tạo lại.

### Cập nhật app đã cài

Bản cài từ mẫu lưu `templateHash`. `detectTemplateStatus()` so tệp trên máy với mẫu hiện tại và `updateAppFromTemplate()` thay bằng mẫu mới. Khi sửa một app mẫu đã phát hành, thêm hash cũ vào `RELEASED_STARTER_HASHES` (`src/apps/native/studio/templates.ts`) để bản cài cũ được nhận là chưa chỉnh sửa.

Khi mở WebOS, sau bước đồng bộ đám mây, `autoUpdateApps()` cập nhật mọi app mẫu và app có gói public lên bản mới nhất mà không hỏi người dùng:

- App đã sửa trong App Studio hoặc đã khôi phục bản cũ cũng bị thay; shell thông báo tên các app này (`overwritten`). Muốn giữ bản riêng thì dùng mã app khác.
- Bản phát hành chỉ đổi `manifest.json` được cập nhật khi số phiên bản tăng, hoặc khi quyền (`permissions`) khác với bản đang cài ở cùng phiên bản (kể cả khi trước đó cài từ `store-release`).
- `templateHash`, `RELEASED_STARTER_HASHES` và `public/apps/bundle-history.json` (do `npm run sync:bundles` ghi) cho biết bản trên máy là bản phát hành hay bản đã sửa.
- Trang hoặc máy chủ cũ hơn không hạ cấp bản phát hành mới hơn: bỏ qua khi số phiên bản trên máy cao hơn hoặc khi bản chưa sửa không có trong danh sách đã phát hành. Bản trước khi cập nhật vẫn nằm trong lịch sử phiên bản.
- `saveCustomApp()` ghi các module, rồi tệp chính, rồi `manifest.json`, sau cùng mới xóa tệp thừa; tệp không đổi thì không ghi lại. Đóng tab giữa chừng không làm app mất tệp chính, lần mở WebOS sau sẽ cập nhật tiếp.
- App có mã trong `RETIRED_APP_IDS` (`note`, `qa-studio-lab`) bị gỡ khi mở WebOS: xóa cả thư mục `~/Apps/<mã>` mà không hỏi, kể cả bản đã sửa, rồi báo cho người dùng. Muốn giữ bản riêng thì dùng mã app khác.
- `repairIncompleteApp()` tải lại app mẫu hoặc app có gói public khi thư mục thiếu `manifest.json` hoặc tệp chính. Hàm chạy đầu `autoUpdateApps()` và khi mở app; không thay bản trên máy có số phiên bản cao hơn.

## Hợp đồng và giới hạn

- `readProjectFiles(appId)` và `readProjectFilesWithDrafts(appId, drafts)` nhận mã app, không nhận đường dẫn; truyền đường dẫn sẽ báo lỗi. Hàm thứ hai chồng bản nháp chưa lưu lên tệp trên đĩa, dùng cho Build và Schedule.
- `loadManifest(appId)` kiểm tra `manifest.id === appId`. Contract manifest nằm ở `src/runtime/contracts/manifest.ts`.
- Thư mục `~/Apps/.history` chứa bản sao lưu nên bị loại khỏi danh sách dự án cần biên dịch.
- Bộ kiểm thử chỉ lấy snapshot của dự án khi phiên Supabase hiện tại khớp phạm vi hệ thống tệp; chi tiết xem [user-snapshot/README.md](../app/api/autolang/user-snapshot/README.md).
- Để đổi nguồn tải app sang Store/CDN, chỉ thay hàm `fetchText()` trong `registry.ts` và giữ nguyên chữ ký `loadApp()`.

## Kiểm thử

- `src/apps/auto-update.test.ts`
- `src/apps/registry-public.test.ts`
- `src/apps/autolang-apps.test.ts` (đọc cả `schedule/*.manifest.json` khi biên dịch Autolang)
