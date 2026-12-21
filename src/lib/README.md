# `src/lib/` — tiện ích thuần

Phạm vi mặc định của hệ thống tệp là `local`. Phiên thật chỉ đồng bộ khi ID trùng phạm vi đang mở. WebOS tạo thư mục cơ bản, không tạo tệp hồ sơ hay ghi chú quyền mẫu. Dữ liệu thử nghiệm cũ được giữ riêng.

Hàng đợi đồng bộ chỉ gộp các lần lưu khi chưa có thao tác di chuyển, xóa, xung đột hay yêu cầu đang chạy xen giữa trên cùng đường dẫn. Trước khi gửi, hệ thống đọc phiên bản mới nhất trong hàng đợi. Yêu cầu mạng bị từ chối được đưa vào trạng thái thử lại. Kiểm thử mô phỏng lưu ngoại tuyến và kết nối lại nằm trong `supabase-storage.test.ts` và `sync-queue.test.ts`.

Khi đăng nhập Supabase và đồng bộ đám mây đang bật, `OsFileSystem.syncAndMergeLocalWithSupabase()` sẽ tự động kéo các tệp cũ từ đám mây về không gian tài khoản hiện tại (kèm lưu hash đối chiếu xung đột), sau đó gộp các tệp ở phạm vi `local` chưa tồn tại trong tài khoản và đưa vào hàng đợi tải lên. Tệp mẫu mặc định chưa chỉnh sửa và các phiên bản tệp cục bộ đã từng được gộp cho tài khoản đó sẽ được bỏ qua để tránh ghi đè hoặc khôi phục lại tệp đã xóa. Kiểm thử nằm trong `os-fs-sync.test.ts`.

| File | Vai trò |
| --- | --- |
| `cn.ts` | `clsx` + `tailwind-merge` |
| `use-media-query.ts` | `useSyncExternalStore` cho `matchMedia` — không nháy layout sai ở lần paint đầu |
| `sanitize.ts` | `sanitizeToolMessage`, `sanitizeLogLine`, `normalizeNotifyLevel` (chống giả mạo nhãn nguồn) |
| `format.ts` | `formatClock`, `formatBytes`, `formatDuration` |
| `install-repository.ts` | IndexedDB (`idb`) store `installs` — lưu cục bộ kèm hook `setInstallSyncHandler` và `mergeRemoteInstalls` để đồng bộ danh sách ứng dụng đã cài đặt lên đám mây theo tài khoản (`/home/.webos/installed-apps.json`) |
| `app-scheduler.ts` | Quản lý **Reminders (Nhắc việc phía WebOS client)** — thông báo, mở ứng dụng và đồng bộ trên `app_records`. Khác với **Server Tasks** (`src/runtime/autolang/scheduler/`), vốn dùng để chạy chương trình nền Autolang, cron và xử lý dữ liệu phía máy chủ Go |

Quy ước: file ở đây không import React (trừ hook), không import runtime Worker, không có side effect khi import.

### Kiểm tra app đã lưu

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

terminal-owner.ts chứa UUID chủ Cloud Terminal dùng chung cho UI và API Next.js. Giữ đồng nhất với OwnerID trong server/internal/terminal/service.go.

appRecordsClient chỉ gửi yêu cầu đến app_records khi phiên Supabase trùng với tài khoản hiện tại. Lịch nhắc việc vẫn lưu cục bộ khi không có phiên hoặc khi truy vấn cloud thất bại. Nếu lỗi 42501, kiểm tra migration 0007 và chính sách app_records_owner_all.
