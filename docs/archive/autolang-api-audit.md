# Rà soát API Autolang trong WebOS

Ngày 19/12/2026. Phạm vi gồm SDK công khai, lớp chuyển tiếp native, WorkerHostAPI, trình dựng giao diện, Application và TerminalApplication. Đây là đánh giá mã nguồn và kiểm thử tự động. Các đề xuất chưa phải API có thể gọi.

## Trình tự đề xuất

P0 ưu tiên tránh mất dữ liệu và làm rõ trạng thái lưu. P1 giải quyết giới hạn thấy được khi phát triển ứng dụng. P2 tùy nhu cầu. Mức ưu tiên trong bảng áp dụng cho vấn đề chính của từng dòng.

| Dịch vụ | Phương thức công khai | Ưu tiên | Nhận xét và đề xuất |
|---|---|---|---|
| OsFs (22) | exists, isFile, isDir, readText, writeText, remove, mkdir, list, treeNodes, listEntries, stat, statEntry, copy, move, walk, find, grep, open, read, write, flush, close | P0|move đọc văn bản, ghi đích rồi xóa nguồn. Chặn đường dẫn trùng sau chuẩn hóa, thêm chính sách ghi đè và xác nhận lưu thành công trước khi xóa. Kiểm thử tệp nhị phân, lỗi ghi và hai đường dẫn cùng trỏ một tệp. |
| OsData (8) | exists, readText, writeText, remove, mkdir, list, listEntries, stat | P0|Thêm kết quả ghi bền vững và ghi có kiểm tra phiên bản để hai cửa sổ cùng sửa không âm thầm ghi đè nhau. Thêm statEntry trả DTO như OsFs. |
| OsState (4) | get, set, remove, clear | P0|Đã tái hiện set chuỗi rỗng rồi get với fallback trả fallback. Thêm has hoặc getOrNull. Giữ hành vi get cũ cho app đang phụ thuộc vào nó. |
| OsFormat (4) | code, json, minifyJson, detect | P2|Dùng chung bộ định dạng với OsEditor. Thêm kết quả có lỗi và vị trí khi định dạng JSON sai cú pháp. |
| OsPath (5) | join, dirname, basename, ext, normalize | P1|Thêm relative và kiểm tra hai đường dẫn có cùng đích theo quy tắc VFS. Việc chặn move trùng đích phải nằm trong host. |
| OsText (4) | stats, findCount, replaceAll, lines | P2|stats dùng độ dài UTF-16. Ghi rõ đơn vị và cân nhắc đếm cụm ký tự hiển thị cho tiếng Việt tổ hợp và emoji. |
| OsTime (6) | now, iso, local, addMinutes, diffMinutes, isValid | P1|addMinutes dùng giờ hiện tại khi đầu vào sai, diffMinutes trả 0 khi ngày sai. Thêm phiên bản trả giá trị nullable. Kiểm thử ngày nhuận, đổi ngày và múi giờ. |
| OsSchedule (5) | set, enqueue, cancel, runNow, listJson | P1|set và enqueue trả true sau khi gọi host tùy chọn. runNow kiểm tra khả năng gửi yêu cầu. Cần phân biệt đã gửi, đã lưu và đã thực thi bằng sự kiện có requestId. |
| OsDb (6) | put, get, remove, list, count, clear | P1|Đưa dbQuery lên SDK. Hỗ trợ filter, sortBy, sortDir, offset, limit và trả items, total cùng thông tin trang. Hiện chỉ sắp theo id, createdAt hoặc updatedAt. Kiểm tra trang cuối và dữ liệu thay đổi giữa hai lần đọc. |
| OsNet (6) | fetch, get, post, put, patch, del | P2|Provider mặc định dùng fixture. Thêm cách nhận biết chế độ mạng, kiểu phản hồi gồm status, headers, body và lỗi. Giữ giới hạn origin khi thêm provider khác. |
| OsEnv (1) | profile | P1|Thêm tra cứu phiên bản SDK và năng lực host để app biết có thể dùng hộp thoại, lịch hay clipboard nào. |
| OsApp (3) | launchFile, open, openWith | P1|Thêm mở ứng dụng nhận kết quả qua requestId. Xử lý bên nhận đóng sớm, từ chối và hết thời gian chờ. |
| OsWindow (2) | setTitle, setDirty | P1|Kiểm thử đóng cửa sổ khi đang lưu. Chỉ xóa cờ dirty sau khi ghi thành công và bản nháp chưa thay đổi. |
| OsDialog (7) | openFile, saveFile, selectFolder, confirm, responded, result, confirmed | P1|Kết quả dùng change và nodeId. Tách sự kiện hộp thoại khỏi input, phân biệt hủy với giá trị rỗng. Sau đó thêm prompt và chọn nhiều tệp. |
| OsSearch (2) | findInFiles, findFiles | P1|findFiles và grep duyệt với maxDepth 4 và ngưỡng khoảng 400 mục. grep dừng ở 100 kết quả, rút gọn mỗi dòng còn 160 đơn vị UTF-16 và bỏ qua tệp không đọc được. Trả truncated, skipped và con trỏ trang kế tiếp. |
| OsEditor (3) | format, highlight, detect | P1|highlight chỉ lấy 100 × 1024 đơn vị UTF-16 đầu và tối đa 500 dòng. Thêm highlightRange và trả thông tin phần bị cắt cho editor. |
| OsAuth (2) | userId, can | P2|Ghi rõ can kiểm tra quyền nào. Bổ sung ví dụ phân biệt quyền đọc chung với quyền trên đường dẫn cụ thể. |
| OsClipboard (2) | get, set | P1|WorkerHostAPI lưu chuỗi trong từng instance. Nếu cần sao chép giữa ứng dụng, bổ sung clipboard dùng chung qua shell có quyền rõ ràng và thao tác chủ động của người dùng. |
| OsUi (9) | render, toast, event, clicked, changed, rightClicked, resized, viewport, value | P1|Thêm sự kiện phím tắt theo cửa sổ, focus và hẹn giờ có thể hủy. Kiểm thử không phát sự kiện sau onClose và không gây callback trùng qua hai lượt dựng UI. |
| Os (2) | notify, log | P2|Thêm log có mức độ và nguồn phát để Output lọc theo ứng dụng hoặc phiên chạy. |

## Những trường hợp cần kiểm thử trước khi mở rộng

1. Trong VFS thử chuyển tệp vào chính nó, kể cả hai đường dẫn tương đương. Xác nhận dữ liệu gốc vẫn còn. Khi lưu đích thất bại, phải có lỗi trả về và giữ nguồn. Kiểm tra cả lúc đóng Worker trong khi hàng đợi ghi chưa hoàn tất.
2. Ghi chuỗi rỗng, xóa khóa và đọc khóa chưa tồn tại. API mới phải phân biệt được ba thao tác và trả đúng chuỗi rỗng sau lần ghi.
3. Đọc thư mục có hơn 400 mục và tìm chuỗi xuất hiện trên 100 dòng. Giao diện cần biết khi nào danh sách chưa đầy đủ. treeNodes có giới hạn riêng gồm 800 nút, 200 mục mỗi thư mục và độ sâu từ 0 đến 3.
4. Thử truy vấn trên nhiều trang. dbQuery hiện lọc danh sách, sắp xếp rồi cắt trang trong bộ nhớ. Phân trang giúp giảm dữ liệu trả về, chi phí duyệt và sắp xếp vẫn còn.
5. So sánh kết quả giữa mở app thực tế, chạy từ Studio và MCP preview. Kiểm tra riêng host thiếu lịch, mạng giả lập, sự kiện hủy hộp thoại và clipboard của hai Worker.

## Giao diện và framework

- 55 tên hàm công khai viết hoa gồm widget, Render, Modifier và các hàm phụ trợ. Ưu tiên tải thêm dòng theo nhu cầu cho LazyList, LazyTable và Tree, giữ vị trí cuộn và focus khi cập nhật. Sau đó cân nhắc DatePicker, TimePicker, DataGrid chỉnh sửa và Canvas theo nhu cầu ứng dụng.
- 6 DTO gồm FsEntry, GrepHit, TextStats, ReplaceResult, EventInfo và Viewport. 7 enum gồm Tone, ButtonTone, SplitDirection, TreeNodeKind, ImageFit, FilePickerMode và TaskAction. Ưu tiên bổ sung kiểu kết quả ghi và tìm kiếm. Nên dùng enum cho chế độ mở tệp và hướng sắp xếp mới.
- Application có onCreate, onOpenFile, onFocus, onBlur, onFileChanged, onClose, onEvent, onResize và onBuild. Tránh ghi tệp hay tạo lịch ngay trong onBuild vì callback có thể khiến cây dựng hai lượt. Thêm kiểm thử cho cập nhật từng phần và khôi phục rememberSaveable.
- TerminalApplication có onStart, onInput, onInterrupt cùng args, command, print, println, prompt, readPassword, progress, clear, color và exit. Ưu tiên luồng báo lỗi riêng, mã thoát và kiểm thử hủy trong lúc chờ nhập. exit đã nhận mã thoát.
- Đã biên dịch và chạy một chương trình nhập đồng thời std/json, std/date, std/math, std/regex và std/bytes. Chưa kiểm tra từng hàm nội bộ của các thư viện chuẩn. std/file và std/http được tắt trong sandbox.

## Bằng chứng và phạm vi xác minh

- 20 lớp, 103 phương thức công khai. Đã đối chiếu 184 khai báo @native của SDK với bảng hàm tạo bởi createOsSdkMethods trong bộ thử. Không thiếu tên. Kiểm tra này chưa chứng minh mọi chữ ký hoặc hành vi đều đúng.
- 140/141 kiểm thử đạt trong 18 tệp thuộc runtime, app Autolang, tài liệu Studio, MCP và compile-all. lifecycle.test.ts dòng 189 nhận schema rỗng. Bài thử chỉ chặn render trong khi SDK có thể gọi renderSchema. Lần thử riêng trước đó theo dõi cả hai đường đã đạt. Cần sửa bài thử gốc và giữ kiểm tra khôi phục sau khi khởi tạo lại.
- Thử nghiệm trong bộ giả lập host với compiler thật xác nhận OsState.get trả fallback sau khi lưu chuỗi rỗng. Nguy cơ mất dữ liệu ở move là kết luận từ luồng mã, chưa tái hiện bằng thao tác trên ổ đĩa. Chưa thử trình duyệt hoặc đo hiệu năng.

## Vị trí đối chiếu

- [Khai báo và binding](../../src/runtime/worker/engine/autolang/sdk/), [lọc API công khai](../../src/runtime/api/os-sdk.ts), [widget](../../src/runtime/api/ui-api.ts), [Terminal](../../src/runtime/api/terminal-api.ts).
- [Xử lý API và giới hạn](../../src/runtime/api/os-api.ts), [Worker host](../../src/runtime/worker/host/WorkerHostAPI.ts), [VFS](../../src/runtime/worker/host/VirtualFileSystem.ts), [provider mạng](../../src/runtime/worker/host/providers/mock/net.ts).
- [Vòng đời](../../src/runtime/worker/engine/autolang/AutolangEngineAdapter.ts), [kiểm thử vòng đời](../../src/runtime/worker/lifecycle.test.ts), [hướng dẫn](../../AUTOLANG_AGENT_GUIDE.md).
