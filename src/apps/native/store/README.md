# `src/apps/native/store/` — Kho ứng dụng

Ứng dụng hệ thống hiển thị danh mục ứng dụng WebOS, kiểm tra bản cập nhật và quản lý lịch sử phiên bản ứng dụng cục bộ.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `catalog.ts` | Danh mục ứng dụng mặc định (`STORE_APPS`), nhóm phân loại (`CATEGORIES`) và kiểu dữ liệu `StoreApp` |
| `store.tsx` | Giao diện `StoreAppView`: tìm kiếm, lọc danh mục, cài đặt, cập nhật gói công khai/template, chia sẻ liên kết và khôi phục bản chụp cũ |
| `catalog.test.ts` | Kiểm thử danh mục ứng dụng |

## Cách hoạt động

- Gộp danh sách từ `STORE_APPS`, các bản phát hành từ `/api/apps/store-releases` (kể cả ứng dụng không nằm trong danh mục mặc định) và các ứng dụng cá nhân đã đăng ký trong `shellApps`.
- Khi mở hoặc khi danh sách cài đặt thay đổi, tải song song `listInstalls()`, `listAppRegistryEntries()`, `detectPublicBundleUpdates()` và `listStoreReleases()`.
- Cài đặt và cập nhật ưu tiên bản phát hành từ `fetchStoreReleaseBundle()` / `updateAppFromStoreRelease()` khi có, kèm nhãn phiên bản phát hành mới nhất trên thẻ ứng dụng.
- Cập nhật gói từ mẫu, gói công khai hoặc bản phát hành gọi `closeAllAppWindows` trước khi ghi đè; gỡ ứng dụng luôn đi qua `requestUninstallApp()`.
- Hỗ trợ xem và khôi phục các bản sao lưu phiên bản trong máy qua `listLocalAppSnapshots()` và `rollbackLocalApp()`.

## Kiểm thử

- `src/apps/native/store/catalog.test.ts`
