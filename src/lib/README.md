# `src/lib/` — tiện ích thuần

Thư viện các hàm tiện ích dùng chung, hệ thống tệp `os-fs.ts`, đồng bộ đám mây, xuất dữ liệu, nhật ký hệ thống và quản lý nhắc việc phía client.

## Nội dung

| Tệp / Thư mục | Vai trò |
| --- | --- |
| `decode-text.ts` | Đọc tệp văn bản tải lên: UTF-8 hợp lệ, UTF-16 có BOM; trả `null` nếu là tệp nhị phân |
| `cn.ts` | `clsx` + `tailwind-merge` |
| `use-media-query.ts` | `useSyncExternalStore` cho `matchMedia` |
| `sanitize.ts` | `sanitizeToolMessage`, `sanitizeLogLine`, `normalizeNotifyLevel` (chống giả mạo nhãn nguồn) |
| `zip.ts` | `ZipBuilder`: ghi ZIP không nén, tên UTF-8, đổi tên trùng hoặc tên Windows không nhận |
| `data-export.ts` | `exportAllData()`: gom toàn bộ dữ liệu tài khoản vào ZIP (chỉ đọc); mục không đọc được ghi vào `problems` và `THIEU-DU-LIEU.txt` |
| `system-log.ts` | Nhật ký hệ thống trên thiết bị (IndexedDB `webos-log`, dự phòng RAM); sự kiện `info` lưu tạm trong `localStorage` (`webos-system-log-temp`, tối đa `200` mục / `256 KB`) và chỉ đẩy vào nhật ký khi có `warn`/`error`; gộp trùng trong `10` phút, `redact` thông tin riêng; giữ `7` ngày, tối đa `1000` bản ghi gần nhất và `5 MB` |
| `format.ts` | `formatClock`, `formatBytes`, `formatDuration` |
| `install-repository.ts` | IndexedDB (`idb`) store `installs`, đồng bộ `/home/.webos/installed-apps.json` và giữ dấu `removed` khi gỡ app |
| `app-scheduler.ts` | Quản lý **Reminders (nhắc việc phía client)** trên `app_records`; tối đa `200` mục, bỏ mục đã xong trước |
| `storage-key.ts` | Mã hóa/giải mã tên tệp mà Supabase Storage từ chối (`=u=` + byte UTF-8 `=XX`), đồng bộ với `server/internal/cloud/storage_key.go` |
| `cloud-usage.ts` | Tính dung lượng `OsCloud` và chặn vượt hạn mức; `readAllRows` đọc hết các trang (PostgREST trả tối đa `1000` dòng/lần) |
| `path.ts` | `uniqueCopyPath()` đặt tên bản sao không trùng |
| `task-access.ts` | `resolveTaskAccess()` kiểm tra quyền tác vụ theo phiên Supabase hoặc header `x-dispatcher-secret` (`TASK_DISPATCHER_SECRET`) |
| `scheduled-tasks.ts` | `validateWebhookUrl()` chặn địa chỉ nội bộ, IPv6 bọc IPv4, `100.64.0.0/10` và tên miền có dấu chấm cuối |
| `terminal-owner.ts` | Định danh chủ Cloud Terminal dùng chung cho UI và API Next.js (khớp `OwnerID` trong `server/internal/terminal/service.go`) |
| `mcp/` | Máy chủ MCP cho Autolang — xem [mcp/README.md](mcp/README.md) |
| `push/` | Web Push client — xem [push/README.md](push/README.md) |

## Cách hoạt động

- Phạm vi mặc định của hệ thống tệp là `local`; phiên thật chỉ đồng bộ khi ID trùng phạm vi đang mở.
- Khi sao chép hoặc di chuyển thư mục bị lỗi giữa chừng, `os-fs.ts` xóa phần đích đang dở và giữ nguyên thư mục nguồn; sự kiện `remove` do `move()` phát có thêm `movedTo`.
- `osFs.list()` liệt kê được cả thư mục mới chỉ có trên đám mây (chưa có ở máy này); thư mục không có ở đâu vẫn báo lỗi.
- `osFs.stats()` đếm đúng những gì `list()` hiển thị: tệp trên máy cộng tệp trên đám mây chưa tải về; tệp có ở cả hai nơi chỉ tính một lần theo bản trên máy.
- `stat()` chỉ trả `null` khi tệp thật sự không có; tệp có mà không đọc được báo lỗi và bị bỏ qua khi đồng bộ.
- `hydrateSyncQueue()` dùng chung một lượt đọc cho mỗi tài khoản. Hàng đợi trong IndexedDB được nạp lại sau khi tải trang.
- Khi đăng nhập và bật đồng bộ, `OsFileSystem.syncAndMergeLocalWithSupabase()` kéo tệp từ đám mây về không gian tài khoản rồi gộp tệp cục bộ chưa có (bỏ qua tệp mẫu chưa sửa và phiên bản đã từng gộp).
- Tải từ Supabase Storage luôn dùng `cacheNonce` và `cache: "no-store"`.
- `releaseFalseConflicts()` kiểm tra mỗi xung đột một lần sau khi tải trang. Trước khi tải lên, chỉ lỗi "không tìm thấy tệp" mới coi là đám mây chưa có tệp.
- Danh sách ứng dụng đã cài (`/home/.webos/installed-apps.json`) do WebOS ghi trên mọi thiết bị nên không hỏi người dùng khi xung đột: `mergeInstallListConflict()` gộp hai bản, giữ mục mới nhất của từng app.
- `listWholeFolder` đọc hết thư mục theo trang `200` mục; `listSupabaseUserObjects` gộp lượt gọi trùng, đệm `10` giây và duyệt song song tối đa `8` nhánh; `syncWithSupabaseUsers()` tải về tối đa `8` tệp cùng lúc; `syncAndMergeLocalWithSupabase({ lazy: true })` / `syncIndexWithSupabaseUsers()` chỉ nạp chỉ mục đường dẫn rồi tải nội dung khi gọi `readText()`; `queueUserFileUpload()` gộp thao tác lưu trong `800 ms`; `flushUserSyncQueue()` bỏ qua tải lên trùng nội dung đã có trên đám mây, tải lên tối đa `6` tệp cùng lúc, còn di chuyển và xóa chạy riêng từng cái theo thứ tự; `move()` trên thư mục xếp hàng xóa từng tệp cũ trên đám mây.
- `describeOpfsError()` đổi lỗi OPFS sang câu tiếng Việt kèm đường dẫn; `stats()` phải mở mọi tệp nên các nơi gọi cùng lúc dùng chung một lượt đếm; nơi gọi sau khi cây tệp đổi sẽ chờ lượt đếm mới.
- `appRecordsClient` chỉ gửi yêu cầu đến `app_records` khi phiên Supabase trùng tài khoản hiện tại (lỗi `42501` thì kiểm tra migration `0007` và chính sách `app_records_owner_all`).

## Hợp đồng và giới hạn

- Hàng đợi chỉ gộp các lần lưu khi giữa chúng không có di chuyển, xóa, xung đột hay yêu cầu đang chạy trên cùng đường dẫn. Trước khi đánh dấu xung đột, `flushUserSyncQueue` đọc lại baseline trong IndexedDB để không hiểu nhầm bản tải lên từ tab khác.
- `resolveSyncConflict` có hai lựa chọn: giữ bản trên máy, hoặc dùng bản trên đám mây (sao lưu bản trên máy vào `/home/Documents` trước khi ghi đè).
- ZIP của `data-export.ts` gồm `tep/` (cây `~/`), `du-lieu-app/<appId>/` (`OsState`/`OsData`/`OsTable` trên máy này) và `dam-may/<appId>/` (`OsCloud`); chưa gồm lịch sử chạy Scheduler và cấu hình giao diện.
- `system-log.ts` không ghi nội dung tệp hay bài viết; `redact` che khóa, token, email, tham số URL và tên tệp.
- Lời nhắc hủy lúc mất mạng được giữ ở `webos:schedule-deletes:<user>` tới khi bản trên đám mây đã xóa.
- `resolveTaskAccess()` không tin `userId` do client gửi. Webhook không đi theo chuyển hướng; giữ cùng quy tắc với `supabase/functions/task-dispatcher/index.ts`.
- Quy ước: tệp trong `src/lib/` không import React (trừ hook), không import runtime Worker, không có side effect khi import.
- Kiểm tra app đã lưu qua snapshot người dùng: xem [user-snapshot/README.md](../app/api/autolang/user-snapshot/README.md).

## Kiểm thử

- `src/lib/supabase-storage.test.ts`
- `src/lib/sync-queue.test.ts`
- `src/lib/os-fs-sync.test.ts`
