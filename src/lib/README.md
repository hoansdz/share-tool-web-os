# `src/lib/` — tiện ích thuần

Phạm vi mặc định của hệ thống tệp là `local`. Phiên thật chỉ đồng bộ khi ID trùng phạm vi đang mở. WebOS tạo thư mục cơ bản, không tạo tệp hồ sơ hay ghi chú quyền mẫu. Dữ liệu thử nghiệm cũ được giữ riêng.

Khi sao chép hoặc di chuyển thư mục bị lỗi giữa chừng, `os-fs.ts` xóa phần đích đang dở; thư mục nguồn giữ nguyên. Sự kiện `remove` do `move()` phát ra có thêm `movedTo` (đường dẫn mới).

Hàng đợi đồng bộ chỉ gộp các lần lưu khi chưa có thao tác di chuyển, xóa, xung đột hay yêu cầu đang chạy xen giữa trên cùng đường dẫn. Trước khi gửi, hệ thống đọc phiên bản mới nhất trong hàng đợi. Trước khi đánh dấu xung đột tải lên, `flushUserSyncQueue` đọc lại baseline đã lưu trong IndexedDB để tránh hiểu nhầm bản tải lên từ tab khác cùng trình duyệt khi thao tác hiện tại mới hơn. Khi xảy ra xung đột, `resolveSyncConflict` hỗ trợ hai lựa chọn: giữ bản trên máy (tải bản mới nhất trong hàng đợi và gộp các bản cũ) hoặc dùng bản trên đám mây (sao lưu bản trên máy vào `/home/Documents` trước khi ghi đè cục bộ mà không xếp hàng tải lên lại). Yêu cầu mạng bị từ chối được đưa vào trạng thái thử lại. Kiểm thử mô phỏng lưu ngoại tuyến và kết nối lại nằm trong `supabase-storage.test.ts` và `sync-queue.test.ts`.

`stat()` chỉ trả `null` khi tệp thật sự không có. Tệp có mà không đọc được sẽ báo lỗi, và lượt đồng bộ bỏ qua tệp đó thay vì ghi đè bằng bản trên đám mây.

Khi đăng nhập Supabase và đồng bộ đám mây đang bật, `OsFileSystem.syncAndMergeLocalWithSupabase()` sẽ tự động kéo các tệp cũ từ đám mây về không gian tài khoản hiện tại (kèm lưu hash đối chiếu xung đột), sau đó gộp các tệp ở phạm vi `local` chưa tồn tại trong tài khoản và đưa vào hàng đợi tải lên. Tệp mẫu mặc định chưa chỉnh sửa và các phiên bản tệp cục bộ đã từng được gộp cho tài khoản đó sẽ được bỏ qua để tránh ghi đè hoặc khôi phục lại tệp đã xóa. Kiểm thử nằm trong `os-fs-sync.test.ts`.

| File | Vai trò |
| --- | --- |
| `decode-text.ts` | Đọc tệp văn bản tải lên: UTF-8 hợp lệ, UTF-16 có BOM; trả về null nếu là tệp nhị phân |
| `cn.ts` | `clsx` + `tailwind-merge` |
| `use-media-query.ts` | `useSyncExternalStore` cho `matchMedia` — không nháy layout sai ở lần paint đầu |
| `sanitize.ts` | `sanitizeToolMessage`, `sanitizeLogLine`, `normalizeNotifyLevel` (chống giả mạo nhãn nguồn) |
| `zip.ts` | `ZipBuilder`: ghi ZIP không nén, tên UTF-8, đổi tên trùng hoặc tên Windows không nhận |
| `data-export.ts` | `exportAllData()`: gom toàn bộ dữ liệu của tài khoản vào một ZIP. Chỉ đọc, không ghi. `tep/` là cây `~/` (kèm tệp chỉ có trên đám mây), `du-lieu-app/<appId>/` là `OsState`/`OsData`/`OsTable` trên máy này, `dam-may/<appId>/` là `OsCloud` (`tep/` và `kv.json`). Mục nào không đọc được phải vào `problems` và `THIEU-DU-LIEU.txt`, không được bỏ qua im lặng. Chưa gồm lịch sử chạy của Scheduler và cấu hình giao diện |
| `system-log.ts` | Nhật ký hệ thống trên thiết bị (IndexedDB `webos-log`, không có thì giữ trong bộ nhớ). `logEvent` gộp sự kiện trùng trong 10 phút, `redact` che khóa, token, email, tham số URL và tên tệp. Giữ 7 ngày, tối đa 5 MB. Không ghi nội dung tệp hay bài viết vào đây |
| `format.ts` | `formatClock`, `formatBytes`, `formatDuration` |
| `install-repository.ts` | IndexedDB (`idb`) store `installs` — lưu cục bộ kèm hook `setInstallSyncHandler` và `mergeRemoteInstalls` để đồng bộ danh sách ứng dụng đã cài đặt lên đám mây theo tài khoản (`/home/.webos/installed-apps.json`). Gỡ app ghi một dấu `removed` kèm thời điểm và tài khoản để app không quay lại khi đồng bộ; bản mới hơn thắng, và dấu gỡ từ xa bị bỏ qua nếu tệp của app vẫn còn trên máy. `listInstalls` ẩn các dấu này |
| `app-scheduler.ts` | Quản lý **Reminders (Nhắc việc phía WebOS client)** — thông báo, mở ứng dụng và đồng bộ trên `app_records`. Khác với **Server Tasks** (`src/runtime/autolang/scheduler/`), vốn dùng để chạy chương trình nền Autolang, cron và xử lý dữ liệu phía máy chủ Go. Tiến độ (`fired`, lần nhắc kế tiếp) được đẩy lên đám mây; khi đồng bộ, bản mới hơn thắng. Lời nhắc hủy lúc mất mạng được ghi ở `webos:schedule-deletes:<user>` cho tới khi bản trên đám mây đã xóa. Tối đa 200 mục, bỏ mục đã xong trước |

Quy ước: file ở đây không import React (trừ hook), không import runtime Worker, không có side effect khi import.

### Kiểm tra app đã lưu

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

terminal-owner.ts chứa UUID chủ Cloud Terminal dùng chung cho UI và API Next.js. Giữ đồng nhất với OwnerID trong server/internal/terminal/service.go.

appRecordsClient chỉ gửi yêu cầu đến app_records khi phiên Supabase trùng với tài khoản hiện tại. Lịch nhắc việc vẫn lưu cục bộ khi không có phiên hoặc khi truy vấn cloud thất bại. Nếu lỗi 42501, kiểm tra migration 0007 và chính sách app_records_owner_all.

## Hàng đợi đồng bộ

- Hàng đợi trong IndexedDB được nạp lại sau khi tải trang. Tệp còn thay đổi chưa gửi không bị bản đám mây ghi đè.
- Tải từ Supabase Storage luôn dùng `cacheNonce` và `cache: "no-store"`. Bản cache cũ trông giống chỉnh sửa từ thiết bị khác và gây xung đột giả.
- Lưu trong lúc bản trước đang tải lên được tính là tiếp nối bản đó, không phải xung đột.
- `releaseFalseConflicts()` kiểm tra mỗi xung đột một lần sau khi tải trang: nếu đám mây vẫn giữ đúng bản máy này đồng bộ lần cuối, bản lưu mới nhất được gửi tiếp. Xung đột thật vẫn chờ người dùng chọn.
- Trước khi tải lên, chỉ lỗi "không tìm thấy tệp" mới được coi là đám mây chưa có tệp. Lỗi đọc khác làm thao tác thử lại sau, để không ghi đè bản của thiết bị khác.

- Liệt kê tệp đám mây đọc hết từng thư mục theo trang (`listWholeFolder`, 200 mục mỗi trang). Thư mục lớn không còn bị thiếu tệp.
- `move()` trên thư mục xếp hàng xóa từng tệp cũ trên đám mây, nên thư mục đã đổi tên không quay lại ở lần đồng bộ sau.
- `syncWithSupabaseUsers()` tải tối đa 6 tệp cùng lúc. Nếu người dùng đổi tài khoản giữa chừng, tệp đang tải bị bỏ để không lẫn vào tài khoản mới.
- Tệp được sửa khi đồng bộ đang tắt sẽ được xếp hàng tải lên ở lần đồng bộ sau, dựa vào bản đồng bộ lần cuối. Nếu bản trên đám mây cũng đổi, người dùng được hỏi chọn bản nào.
- `storage-key.ts` đổi tên tệp mà Supabase Storage từ chối (có dấu, emoji, `%`, `#`...) thành dạng `=u=` + byte UTF-8 `=XX`, và đổi ngược khi liệt kê. Tên hợp lệ giữ nguyên khóa cũ. Mọi chỗ tạo hoặc đọc khóa phải dùng module này; bản Go tương ứng là `server/internal/cloud/storage_key.go` và phải cho cùng kết quả.
- `cloud-usage.ts` tính dung lượng `OsCloud` từ kích thước tệp và key thật, và chặn khi vượt hạn mức. `readAllRows` đọc hết các trang của một truy vấn, vì PostgREST chỉ trả tối đa 1000 dòng mỗi lần.
- `describeOpfsError()` đổi lỗi OPFS của trình duyệt thành câu tiếng Việt kèm đường dẫn.
- `stats()` đếm lại (tối đa 3 lần) khi cây tệp thay đổi trong lúc đếm.

## Tác vụ hẹn giờ và webhook

- `task-access.ts`: `resolveTaskAccess()` quyết định yêu cầu được đụng tới tác vụ của ai. Không tin `userId` do client gửi: nó phải khớp phiên Supabase, trừ khi có header `x-dispatcher-secret` đúng với `TASK_DISPATCHER_SECRET`.
- `validateWebhookUrl()` trong `scheduled-tasks.ts` chặn địa chỉ nội bộ, gồm dạng IPv6 bọc IPv4, `100.64.0.0/10` và tên miền có dấu chấm cuối. Webhook không đi theo chuyển hướng. Giữ cùng quy tắc với `supabase/functions/task-dispatcher/index.ts`.

`path.ts` có `uniqueCopyPath()` để đặt tên bản sao không trùng.

`hydrateSyncQueue()` dùng chung một lượt đọc cho mỗi tài khoản: mọi nơi gọi đều chờ hàng đợi đã lưu nạp xong, không nhận danh sách rỗng.

## Kiểm thử app qua MCP

- `mcp/scenario.ts` tìm widget đang hiện và đổi mỗi bước kiểm thử thành sự kiện giống giao diện thật. Khi thêm widget có vùng con hoặc sự kiện mới vào `ui-renderer`, cập nhật các danh sách ở đầu tệp này.
- `mcp/preview.ts` giữ tệp trong RAM, theo cùng quy tắc đường dẫn và thư mục với bộ lưu trữ thật.
