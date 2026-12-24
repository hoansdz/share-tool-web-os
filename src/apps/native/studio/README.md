
### Xác nhận kết quả biên dịch

Studio và Vitest báo lỗi nếu thiếu file khởi động, `compile()` trả về false hoặc `hasCompilerError()` trả về true, kể cả khi compiler không gửi chi tiết lỗi.

### Kiểm tra app đã lưu

Đăng nhập Supabase trong WebOS chạy bằng `npm run dev` trên localhost và giữ tab mở khi chạy `npm test` hoặc `npm run test:autolang`. Mỗi lượt Vitest yêu cầu quét mới tất cả thư mục trong `~/Apps` của phiên hiện tại. Test kiểm tra manifest, entry, module Autolang và cú pháp QuickJS mà không chạy mã cá nhân. Test thất bại nếu sau 90 giây chưa nhận được dữ liệu, danh sách trống hoặc có lỗi. Bản sao nguồn tạm trong `.webos-data` được dọn sau lượt kiểm tra. Chỉ kiểm tra file đã lưu trên thiết bị này. Dự án chỉ có trên đám mây cần đồng bộ về WebOS trước.

WebOS không tự cài template khi khởi động hoặc mở liên kết chia sẻ. Tài khoản thật chỉ được tạo các thư mục cơ bản. Các file đã lưu được giữ nguyên. Template Studio và kiểm thử riêng cho SDK không thay thế dữ liệu cá nhân.

Hộp thoại “Tạo ứng dụng mẫu” (`components/StudioDialogs.tsx`) lấy danh sách từ `PROJECT_TEMPLATES` trong `templates.ts`. Mục đầu tiên là “Ứng dụng trống” (`blank-app`), cũng là mặc định khi mở hộp thoại. Ô tên và mã thư mục nằm trên cùng, chỉ danh sách mẫu cuộn, còn nút “Huỷ / Tạo ứng dụng” nằm ở chân hộp thoại luôn hiển thị. Test `studio-templates.test.ts` kiểm tra mẫu trống đứng đầu và biên dịch được bằng trình biên dịch Autolang thật.

### Thay đổi từ bên ngoài

Studio đọc lại file đang mở khi cửa sổ lấy lại tiêu điểm hoặc khi hệ thống file báo thay đổi. Nếu có bản nháp khác với cả bản đã lưu và bản ngoài, Studio yêu cầu giải quyết xung đột trước khi lưu. Khi đóng Studio với xung đột, bản nháp được lưu riêng thành `~/Documents/*.draft.txt`. Lưu các bản nháp liên quan trước khi kéo Git, nhập lại dự án hoặc chạy lại app.


### Tích hợp Schedule trong Studio

- `autolang-check.ts` tự động nhận diện thư mục `schedule/` và `shared/` trong dự án: xác thực manifest và JSON Schema, kiểm tra ranh giới import trực tiếp và gián tiếp, biên dịch riêng từng file `schedule/*.atl` theo target `schedule` (không có UI SDK) và sinh Client SDK (`Scheduler`, `OsScheduler`, `ScheduleTrigger`) trong bộ nhớ khi kiểm tra ứng dụng UI.
- Dự án không có `schedule/` và `shared/` tiếp tục biên dịch như trước.
- Module `src/apps/native/studio/scheduler/` cung cấp mẫu script/manifest mặc định, gợi ý mã theo target (`Scheduler.*`, `getInput().*`, `OsTask.*`), dịch vụ triển khai (`deploy-service.ts`), hộp thoại chạy Schedule sinh form từ schema (`RunScheduleDialog.tsx`) và bảng quản lý tác vụ realtime SSE (`StudioScheduleDashboard.tsx`).
- Thanh bảng dưới (`StudioBottomPanel.tsx`) bổ sung tab **Schedule** hiển thị danh sách tác vụ, trạng thái, tiến độ, dung lượng lưu trữ, nhật ký, lịch sử, kết quả và các thao tác hủy/chạy lại/xóa.
- Ứng dụng mẫu đầy đủ đặt tại `scheduler-demo/` (gồm `main.atl`, `schedule/calculate.atl`, `schedule/dailyReport.atl`, `shared/utils.atl` và các manifest).
- Explorer tự động nhận diện thư mục đang thao tác chuột phải (`schedule`, `shared`, `components`) chỉ khi thư mục nằm trong dự án (có `manifest.json`) để hiển thị thao tác tạo phù hợp; riêng thư mục `schedule` có thao tác tạo nhanh cả 2 tệp mẫu (`<ten>.atl` và `<ten>.manifest.json`).

### Tìm kiếm và cây thư mục

- `studio-search.ts` tìm và thay trong toàn dự án. Khi bật biểu thức chính quy, `^`/`$` khớp theo từng dòng và ô thay thế hiểu `$1`, `$&`, `$$`, `` $` ``, `$'`, `$<tên>` như `String.replace`; khi tắt, nội dung thay thế được giữ nguyên văn.
- Bộ lọc tệp áp dụng trước giới hạn 500 tệp. `truncated` chỉ bật khi thật sự còn kết quả hoặc tệp chưa xét; `skippedLargeFiles` đếm tệp bị bỏ qua vì quá lớn, và bảng Tìm nêu cả hai.
- "Thay tất cả" tiếp tục khi một tệp không đọc hoặc ghi được, rồi nêu tên tệp lỗi.
- Explorer đọc lại thư mục mỗi khi mở ra. Cây dùng được bằng bàn phím: Lên/Xuống để di chuyển, Phải/Trái để mở/thu gọn, Enter hoặc Space để mở.
- Bảng Tìm chỉ tìm lại khi điều kiện tìm đổi, tệp trên đĩa đổi, hoặc một tệp bắt đầu hay hết có phần chưa lưu (`draftKey`). Các hàm truyền vào bảng phải giữ nguyên tham chiếu giữa các lần render.
- Mở nhanh và bảng lệnh tìm không phân biệt dấu (`foldSearchText`), danh sách cuộn theo mục đang chọn.

### Hộp thoại tạo và sửa tệp

- Lỗi nằm trong `modalError` của `use-studio-modals.ts` và hiện ngay trong hộp thoại, không dùng thanh lỗi chung vì thanh đó bị che.
- Tạo ứng dụng bị từ chối nếu mã đã có trong `~/Apps` hoặc trùng ứng dụng hệ thống. `saveCustomApp` tự nó vẫn ghi đè, nên nơi gọi phải kiểm tra trước.

### Hàng đợi kiểm tra lỗi

- `checkAutolangInWorker` nhận `lane`. Yêu cầu mới chỉ thay yêu cầu đang chờ cùng `lane`: `live` (kiểm tra khi gõ), `preview` (Live Preview).
- Chạy, Build và **Kiểm tra lỗi** không truyền `lane` nên luôn được chạy và nhận đủ kết quả. Khi worker hỏng, mọi yêu cầu đang chờ nhận lỗi thay vì danh sách rỗng.

### Kiểm tra lỗi dự án trong Studio

- Thanh công cụ trên cùng và bảng lệnh (`Ctrl+Shift+P`) có nút/lệnh **Kiểm tra lỗi** để kiểm tra xem thư mục hiện tại có nằm trong dự án (có `manifest.json`) hay không và chạy biên dịch kiểm tra toàn bộ dự án.
- Cây thư mục Explorer hiển thị trạng thái dự án hiện tại (**Dự án: `<id>`** hoặc **Ngoài dự án**), đồng thời đánh dấu đỏ các tệp và thư mục chứa lỗi (màu vàng cho cảnh báo) kèm số lượng lỗi.
- Khi không ở trong dự án nào, mục **Vấn đề** và thông báo kiểm tra sẽ nêu rõ cần mở thư mục có `manifest.json` hoặc tạo ứng dụng mới.


## Scheduler

Tab Schedule lưu lựa chọn giữa các phiên. Khi lưu tệp trong `schedule/` hoặc `shared/`, App Studio tự động kiểm tra và gửi bản mới lên Scheduler Server sau 1,2 giây. Máy chủ chạy thử từng lịch trước, có lịch lỗi thì bản đang chạy được giữ nguyên. Nâng cấp Notepad++ chỉ thay workspace khớp bản mẫu đã biết.

## Tích hợp AI Coding Agent (AGY) trong Terminal

- Thanh bảng dưới (`StudioBottomPanel.tsx`) bổ sung nút **AGY** và trạng thái đồng bộ văn bản (`Đã đồng bộ`, `Đang đồng bộ`, `xung đột`, `Ngoại tuyến`).
- Khi nhấn **AGY** (hoặc **Mở với AGY** trong menu chuột phải của Explorer), App Studio tự động lưu các thay đổi, sinh tài liệu hướng dẫn `.webos/docs/*.md` và tạo `AGENTS.md` mặc định (không ghi đè tệp người dùng tự tạo) qua `agent-docs-generator.ts`, đồng bộ workspace rồi mở hoặc chuyển tiêu điểm tới tab AGY của đúng dự án.
- `use-workspace-sync.ts` đồng bộ hai chiều theo phạm vi thư mục dự án, phát hiện xung đột bằng SHA-256 và tự làm mới nội dung các tệp đang mở khi không có thay đổi chưa lưu.

Đồng bộ workspace của Studio yêu cầu đăng nhập Supabase. API cấp token tự xác định tài khoản từ phiên đăng nhập.

Nút AGY chỉ xuất hiện với chủ hệ thống trong dự án ~/Apps/<appId>. Studio đợi lưu và đồng bộ thành công trước khi chạy AGY. Terminal chỉ mount sau khi mở tab lần đầu.

## Lệnh Build và thanh tiêu đề rút gọn

Thanh tiêu đề (`StudioHeader.tsx`) hiển thị gọn hai nút chính khi mở dự án: **Build** và **Chạy**. Các thao tác kiểm tra lỗi, triển khai Schedule thủ công và chạy tác vụ Schedule được đưa vào menu mở rộng (`...`).

Khi bấm **Build** (`studio-build.ts` và `handleBuildProject` trong `app-studio.tsx`):
1. Bắt buộc kiểm tra biên dịch toàn bộ dự án; dừng lại nếu còn lỗi.
2. Nếu dự án có thư mục `schedule/`, máy chủ chạy thử từng lịch với `test.input` trong manifest. Đạt hết thì bản mới thay bản cũ cho mọi tác vụ đã đặt. Có lịch lỗi hoặc thiếu dữ liệu chạy thử thì Build dừng, không xuất tệp. Dự án không có `schedule/` bỏ qua bước này. Trình kiểm tra chấp nhận `@import("os/notify")` chỉ trong `schedule/`.
3. Làm gọn mã nguồn an toàn (bỏ chú thích dòng/khối ngoài chuỗi ký tự, khoảng trắng và dòng trống thừa, nén tệp JSON) mà không đổi tên biến hay đường dẫn để giữ nguyên an toàn chuyển đổi dữ liệu và liên kết giao diện.
4. Xuất riêng tệp `<appId>.build.webos-project.json` và giữ nguyên mã nguồn gốc trong `~/Apps/<appId>`.

## Xem trước trực tiếp (Live Preview)

- `StudioLivePreview.tsx` dùng chung khung nhúng `EmbeddedAppHost` và `SchemaRenderer` thực tế của WebOS (kèm ErrorBoundary cô lập lỗi khỏi Studio). Khung nhận toàn bộ tệp của dự án (đường dẫn tương đối, gồm cả nội dung chưa lưu) qua `getProjectSnapshot`, không phụ thuộc tab nào đang mở.
- Quản lý phiên chạy qua `src/runtime/preview/preview-manager.ts` và backend `src/runtime/worker/host/runtime-backend.ts` với `RuntimeMode = "preview"`:
  - Dùng chung SDK Autolang với Production, không nhân bản SDK.
  - Cô lập `OsData` trong bộ nhớ, chặn mặc định request mạng ghi (`POST`/`PUT`/`PATCH`/`DELETE`), giả lập/chặn tác vụ `schedule`/`scheduler` và chuyển `notify`/`toast` sang Output của Studio.
- Lưu và khôi phục trạng thái qua `src/runtime/preview/state-persistence.ts`:
  - Khóa tách biệt theo `userId/projectId/sessionId`, có phiên bản (`version: 1`), giới hạn 256 KB / tối đa 20 snapshot, tự lọc khóa nhạy cảm (`token`, `password`, `secret`, `apiKey`).
  - Không lưu trong mã nguồn dự án, Git, gói bundle hoặc đồng bộ đám mây.
  - Tải lại nguyên tử: biên dịch trước; nếu lỗi biên dịch hoặc lỗi khởi tạo runtime mới thì giữ nguyên phiên đang chạy.
- Hỗ trợ `Pop Out` / `Dock` giữa khung nhúng trong Studio và cửa sổ Desktop không cần biên dịch lại.
- Giới hạn hiện tại: chỉ khôi phục trạng thái đi qua native binding (`OsState`, dữ liệu cô lập `OsData` và trạng thái UI phía renderer như input/checkbox/tab/scroll); chưa khôi phục biến thuần Autolang trong RAM, closure, callback, execution stack, timer hay tác vụ bất đồng bộ đang chạy.

## Language Intelligence (`autolang-compiler@0.0.39`)

- `autolang-check.ts` cung cấp `detectLanguageServiceCapabilities()`, phiên phân tích `analyzeProject()` / `disposeAnalysis()` và các hàm ngữ nghĩa: `getAutolangDefinitionAt`, `findAutolangReferences`, `prepareAutolangRename`, `getAutolangRenameEdits`, `getAutolangCompletionsAt`, `getAutolangSignatureHelpAt`.
- Phân tích nhiều tệp: các module phụ được truyền vào `analyzeProject()` theo tên không có đuôi `.atl` (khớp nội dung `@import("...")`), tệp entry giữ nguyên đuôi `.atl`; mọi đường dẫn trong kết quả (diagnostics, ranges, symbols, definitions, references, edits) được ánh xạ ngược về đường dẫn tệp `.atl` thực. Cache biểu tượng phụ thuộc toàn bộ các tệp trong dự án.
- Điều hướng và đổi tên liên tệp:
  - Định nghĩa: khi compiler đánh dấu biểu tượng thuộc module dự án là tích hợp sẵn (`isBuiltin`), hệ thống phân tích tệp module đó và đối chiếu theo `kind + name + signature` để trả về vị trí khai báo thực (trả về `null` nếu thiếu hoặc mơ hồ).
  - Tham chiếu / Đổi tên: quét các lần xuất hiện ngoài chuỗi và chú thích trên toàn bộ tệp dự án và kiểm tra từng vị trí qua phân tích của chính tệp đó. Nếu còn bất kỳ vị trí cùng tên nào chưa xác định được ngữ nghĩa, thao tác đổi tên bị từ chối kèm lý do tiếng Việt và không sửa tệp nào. Biểu tượng tích hợp sẵn của SDK vẫn không được phép đổi tên.
  - Đổi tên cũng bị từ chối khi tên mới đã được dùng trong cùng phạm vi, khi hàm là `@override`, hoặc khi mã `schedule/` dùng tên khai báo trong `shared/`. Biến cục bộ và tham số chỉ được tìm trong khối chứa nó.
  - `autolang-analysis-shadow.ts` tạo bản sao mã để hỏi vị trí: compiler không trả lời vị trí bên trong `constructor`, và gán số dòng của tệp SDK cho các hàm kế thừa. Bản sao lặp lại constructor dưới dạng hàm thường và đẩy mã xuống dưới các dòng đó; kết quả được ánh xạ về mã gốc.
  - Giới hạn của `autolang-compiler@0.0.39`: `getDefinitionAtPosition` hiện trả về `null` cho truy cập thành viên trên đối tượng của lớp nhập từ tệp khác; Studio giữ nguyên `null` để fallback văn bản xử lý. Tên lớp và enum duy nhất trong dự án được Studio tự tìm nơi khai báo.
- Thư viện SDK được nạp với `checkOnly: true`, nên việc kiểm mã không cần hàm native giả.
- `autolang-brackets.ts` báo ngoặc chưa đóng ngay tại dấu mở, mã lỗi `UNCLOSED_BRACKET`. Compiler báo thiếu `}` ở dòng 1 hoặc cuối tệp, và báo thiếu `)` ở các dấu `}` phía sau.
- `autolang-undeclared.ts` cảnh báo `UNDECLARED_ASSIGNMENT` khi mã gán cho một tên chưa khai báo, kèm tên gần giống nếu có. Compiler lặng lẽ tạo biến mới trong trường hợp này, nên `cuont = 2` biên dịch được mà `count` không đổi. Bộ quét bỏ qua lớp có lớp cha không tìm thấy và dự án có tệp chưa đóng ngoặc.
- `autolang-icons.ts` báo lỗi `UNKNOWN_ICON` khi một widget nhận tên icon không tồn tại, kèm tên gần giống nếu có. Danh sách widget có icon được đọc từ chính mã SDK; tên tính lúc chạy không kiểm được.
- `autolang-startup.ts` cảnh báo `NETWORK_IN_CONSTRUCTOR` khi `constructor()` hoặc giá trị khởi tạo của app gọi `OsCloud`, `OsScheduler`, `Scheduler` hoặc `OsAi`, trực tiếp hay qua hàm khác, vì phần đó chạy lại ở mỗi lần bấm.
- Tệp thiếu `}` ở cuối luôn bị báo lỗi (từ compiler 0.0.39 không còn tự đóng khối), nên tệp bị cắt cụt không thể thành app mở lên trống.
- `checkAutolangPartial()` kiểm mã đang viết dở bằng `checkPartialScript`: chỉ báo lỗi chắc chắn sai và trả về các khối còn mở. Không dùng cho tệp trong `schedule/`.
- `autolang-check.worker.ts` và `autolang-check-client.ts` chuyển toàn bộ các truy vấn ngữ nghĩa sang Web Worker.
- `language-request-manager.ts` quản lý vòng đời độc lập cho từng loại yêu cầu (`symbols`, `hover`, `scope`, `completion`, `signature`, `definition`, `references`, `rename`), chuẩn hóa đường dẫn ảo giữ nguyên thư mục con (`resolveVirtualProjectPath`) và kiểm tra chồng lấn edit trước khi áp dụng rename (`applyNonOverlappingTextEdits`).
- Thanh công cụ bên trái bổ sung tab **Cấu trúc** (`components/StudioOutline.tsx`) lọc biểu tượng, thu gọn/mở rộng, đánh dấu theo dòng caret và nhảy tới khai báo khi có source range. Cả Outline và breadcrumb trong `StudioEditorTabs.tsx` so khớp theo đường dẫn tương đối đầy đủ để không lẫn các tệp trùng tên ở thư mục khác nhau.
- Popup gợi ý mã nguồn chỉ mở sau thao tác gõ/xóa văn bản hoặc `Ctrl+Space` (dùng đúng tọa độ pixel của con trỏ), tự đóng khi di chuyển con trỏ hoặc mất tiêu điểm (nhưng vẫn bấm chọn được mục gợi ý).
- Trạng thái **Đã lưu / Chưa lưu** trên thanh trạng thái dưới trình soạn thảo đồng bộ đúng với trạng thái thực tế sau khi tự động lưu hoàn tất.
- Các thông báo kết quả/từ chối của F12 và đổi tên biểu tượng được hiển thị qua thông báo hệ thống thay vì chỉ ghi vào bảng Output đang ẩn.

## Live Preview và phím tắt

- Lỗi khi chạy hiện vị trí tệp, dòng và call stack; bấm vào một khung để mở đúng dòng.
- Bản xem trước tự nạp lại sau mỗi lần lưu. Nếu bản mới lỗi, màn hình cũ được giữ. Nút Dừng xóa màn hình để không còn nút bấm vô tác dụng.
- Lựa chọn nền Tối chỉ đổi giao diện khung xem trước; `OsTheme` trong app vẫn báo nền sáng.
- Khi có hộp thoại đang mở, phím tắt của Studio bị bỏ qua.
- `autolang-source-mask.ts` che chú thích và chữ trong chuỗi (giữ nguyên vị trí và mã trong `${...}`). Gợi ý, gợi ý tham số, F12, tìm tham chiếu và đổi tên theo văn bản đều dùng nó, nên không nhầm chữ trong chuỗi hay chú thích là mã.
- Gợi ý tham số vẫn hiện khi đang gõ dở một chuỗi, chọn đúng tham số khi viết `ten = `, và ẩn trong thân lambda. `this.` gợi ý thành viên của lớp và lớp cha. `@import("` gợi ý cả tệp trong dự án; F12 trên dòng `@import` mở tệp đó.
- Đổi tên từ chối từ khóa, kiểu có sẵn và tên đã dùng trong dự án, kèm lý do. Nội dung trước khi đổi được lưu vào lịch sử tệp.
- Gợi ý mã mở ngay sau dấu chấm, không mở khi chỉ di chuyển con trỏ. Đổi tên cập nhật cả biểu thức bên trong chuỗi `"..."`.
- `starter-apps.test.ts` biên dịch và chạy thử các app mẫu. Nó cũng kiểm tra lịch sử đã lưu trong `OsDb` còn nguyên khi mở lại Máy tính và Đồng hồ tập trung, Lịch & Tự động hóa không làm mất ghi chú dài hay ghi chú có sẵn, và mẫu Notepad++ không mất nội dung khi đóng tab hay ghi đè tệp có sẵn.

## Git từ xa

- Kéo về bỏ qua tệp vượt giới hạn (60 tệp, 128 KB mỗi tệp, 1 MB tổng) và báo tên tệp bị bỏ. Khi so sánh, tệp bị bỏ không bị tính nhầm là tệp mới.
- GitLab được đọc theo trang. Gitea đẩy được cả thao tác xóa tệp và đường dẫn có ký tự đặc biệt.
- GitLab nhận cả dự án trong nhóm con (`nhom/nhom-con/ten-kho`).
- Lần đối chiếu ghi lại commit mới nhất (`headSha`). Khi đẩy, máy chủ so lại và từ chối nếu nhánh đã có commit mới. Không cho đẩy khi danh sách tệp của kho bị cắt bớt.
- Đổi sang dự án dùng máy chủ khác thì mã truy cập bị xóa khỏi ô nhập. Kéo về không ghi lại tệp có nội dung giống hệt.

Đổi tên bằng phím tắt sẽ đóng gợi ý hoàn tất và gợi ý tham số đang mở.

Khi đổi tên bằng F2, Studio ẩn gợi ý và thanh thông tin của tên cũ cho đến khi con trỏ di chuyển.

Mở nhanh (Ctrl+P) và Bảng lệnh (Ctrl+Shift+P) nhận chữ gõ ngay khi mở. Chọn tệp trong Mở nhanh đưa tiêu điểm vào trình soạn thảo và giữ nguyên vị trí con trỏ.
- Mô tả các dịch vụ `Os*` trong gợi ý mã lấy từ `services` của từng module SDK (`AUTOLANG_SERVICE_DOCS`). Studio và runtime nạp cùng danh sách module, nên `OsScheduler` và `@import("os/cloud")` được kiểm tra giống lúc chạy.
- `rememberSaveable` viết sai chỗ, sai dạng hoặc trùng khóa được báo lỗi tại đúng dòng kèm cách viết đúng.
