# `src/apps/native/studio/` — App Studio

Môi trường phát triển tích hợp trong WebOS để tạo, chỉnh sửa, kiểm tra lỗi Autolang, xem trước trực tiếp, đồng bộ Git/AGY và triển khai Schedule.

## Nội dung

- `components/`: các thành phần giao diện (thanh tiêu đề, bảng lệnh, outline, diff, Git, Live Preview, hộp thoại) — xem [components/README.md](components/README.md).
- `hooks/`: quản lý bộ đệm, thay đổi từ bên ngoài và tự lưu — xem [hooks/README.md](hooks/README.md).
- `scheduler/`: triển khai Schedule, dashboard tác vụ và bảng tài nguyên — xem [scheduler/README.md](scheduler/README.md).
- `templates.ts`: `PROJECT_TEMPLATES` (mục đầu tiên và mặc định là `blank-app` — "Ứng dụng trống").
- `studio-build.ts`, `studio-search.ts`, `studio-state.ts`, `agent-docs-generator.ts`.
- `autolang-check.ts`, `autolang-check.worker.ts`, `autolang-check-client.ts`, `autolang-analysis-shadow.ts`, `autolang-source-mask.ts`, `autolang-brackets.ts`, `autolang-undeclared.ts`, `autolang-icons.ts`, `autolang-startup.ts`, `language-request-manager.ts`, `manifest-intelligence.ts`.

## Cách hoạt động

### Biên dịch và kiểm tra lỗi dự án

- Studio và Vitest báo lỗi nếu thiếu tệp khởi động, `compile()` trả về `false` hoặc `hasCompilerError()` trả về `true`, kể cả khi compiler không gửi chi tiết lỗi.
- `checkAutolangInWorker` nhận `lane`: yêu cầu mới chỉ thay yêu cầu đang chờ cùng `lane` (`live` khi gõ, `preview` cho Live Preview). **Chạy**, **Build** và **Kiểm tra lỗi** không truyền `lane` nên luôn nhận đủ kết quả. Khi worker hỏng, mọi yêu cầu đang chờ nhận lỗi thay vì danh sách rỗng.
- Thanh công cụ và bảng lệnh (`Ctrl+Shift+P`) có mục **Kiểm tra lỗi** để kiểm tra thư mục hiện tại có `manifest.json` và biên dịch toàn bộ dự án.
- Explorer hiển thị trạng thái **Dự án: `<id>`** hoặc **Ngoài dự án**, đánh dấu đỏ tệp/thư mục có lỗi (vàng cho cảnh báo) kèm số lượng.
- Hộp thoại **Tạo ứng dụng mẫu** (`components/StudioDialogs.tsx`) giữ ô tên/mã trên cùng, chỉ cuộn danh sách mẫu, nút **Huỷ / Tạo ứng dụng** cố định ở chân. Lỗi nằm trong `modalError` của `use-studio-modals.ts` và hiện ngay trong hộp thoại. Tạo ứng dụng bị từ chối nếu mã đã có trong `~/Apps` hoặc trùng ứng dụng hệ thống (`saveCustomApp` tự ghi đè nên nơi gọi kiểm tra trước).

### Lệnh Build

Thanh tiêu đề (`StudioHeader.tsx`) hiển thị hai nút chính khi mở dự án (**Build** và **Chạy**); các thao tác khác nằm trong menu mở rộng (`...`).

1. Bắt buộc kiểm tra biên dịch toàn bộ dự án; dừng nếu còn lỗi.
2. Nếu có `schedule/`, máy chủ chạy thử từng lịch với `test.input` trong manifest. Đạt hết thì bản mới thay bản cũ cho mọi tác vụ đã đặt; có lịch lỗi hoặc thiếu dữ liệu chạy thử thì dừng, không xuất tệp. Trình kiểm tra chấp nhận `@import("os/notify")` chỉ trong `schedule/`.
3. Làm gọn mã nguồn an toàn (bỏ chú thích ngoài chuỗi, khoảng trắng và dòng trống thừa, nén JSON) mà không đổi tên biến hay đường dẫn.
4. Xuất riêng tệp `<appId>.build.webos-project.json` và giữ nguyên mã nguồn gốc trong `~/Apps/<appId>`.

### Tích hợp Schedule

- `autolang-check.ts` tự nhận diện `schedule/` và `shared/`: xác thực manifest/JSON Schema, kiểm tra ranh giới import, biên dịch riêng `schedule/*.atl` theo target `schedule` và sinh Client SDK (`Scheduler`, `OsScheduler`, `ScheduleTrigger`) trong bộ nhớ khi kiểm tra app UI.
- Tab **Schedule** ở thanh bảng dưới (`StudioBottomPanel.tsx`) lưu lựa chọn giữa các phiên. Khi lưu tệp trong `schedule/` hoặc `shared/`, App Studio tự kiểm tra và gửi bản mới lên Scheduler Server sau `1,2` giây. Máy chủ chạy thử từng lịch trước; có lịch lỗi thì giữ nguyên bản đang chạy.
- Explorer chỉ hiện thao tác tạo cho `schedule`, `shared`, `components` khi nằm trong dự án (có `manifest.json`); riêng `schedule` có thao tác tạo nhanh cả `<ten>.atl` và `<ten>.manifest.json`.
- Ứng dụng mẫu đầy đủ đặt tại `scheduler-demo/`.

### Tìm kiếm, cây thư mục và phím tắt

- `studio-search.ts` tìm và thay trong toàn dự án. Khi bật regex, `^`/`$` khớp theo dòng và ô thay thế hiểu `$1`, `$&`, `$$`, `` $` ``, `$'`, `$<tên>` như `String.replace`; khi tắt, thay thế nguyên văn.
- Bộ lọc tệp áp dụng trước giới hạn `500` tệp. `truncated` chỉ bật khi còn kết quả hoặc tệp chưa xét; `skippedLargeFiles` đếm tệp quá lớn.
- **Thay tất cả** tiếp tục khi một tệp không đọc/ghi được và nêu tên tệp lỗi.
- Explorer đọc lại thư mục mỗi khi mở; điều hướng bàn phím bằng Lên/Xuống/Phải/Trái/Enter/Space.
- Bảng Tìm chỉ tìm lại khi điều kiện tìm đổi, tệp trên đĩa đổi, hoặc trạng thái bản nháp thay đổi (`draftKey`).
- Mở nhanh (`Ctrl+P`) và Bảng lệnh (`Ctrl+Shift+P`) tìm không phân biệt dấu (`foldSearchText`), nhận chữ gõ ngay khi mở; chọn tệp đưa tiêu điểm vào trình soạn thảo và giữ nguyên vị trí con trỏ.
- Khi có hộp thoại đang mở, phím tắt của Studio bị bỏ qua.

### Xem trước trực tiếp (Live Preview)

- `StudioLivePreview.tsx` dùng chung `EmbeddedAppHost` và `SchemaRenderer` (kèm ErrorBoundary cô lập lỗi), nhận toàn bộ tệp dự án (kể cả nội dung chưa lưu) qua `getProjectSnapshot`.
- Quản lý phiên qua [src/runtime/preview/](../../../runtime/preview/README.md) và backend `RuntimeMode = "preview"`: dùng chung SDK Autolang với Production, cô lập `OsData` trong bộ nhớ, chặn mặc định request mạng ghi (`POST`/`PUT`/`PATCH`/`DELETE`), giả lập/chặn tác vụ `schedule`/`scheduler` và chuyển `notify`/`toast` sang Output của Studio.
- Tải lại nguyên tử sau mỗi lần lưu: nếu bản mới lỗi biên dịch hoặc khởi tạo thì giữ nguyên phiên đang chạy; nút **Dừng** xóa màn hình.
- Hỗ trợ `Pop Out` / `Dock` giữa khung nhúng và cửa sổ Desktop không cần biên dịch lại.
- Lỗi khi chạy hiện vị trí tệp, dòng và call stack; bấm vào một khung để mở đúng dòng.
- Lựa chọn nền Tối chỉ đổi giao diện khung xem trước; `OsTheme` trong app vẫn báo nền sáng.

### Tích hợp AI Coding Agent (AGY)

- Thanh bảng dưới (`StudioBottomPanel.tsx`) có nút **AGY** và trạng thái đồng bộ (`Đã đồng bộ`, `Đang đồng bộ`, `xung đột`, `Ngoại tuyến`).
- Nút AGY chỉ xuất hiện với chủ hệ thống trong dự án `~/Apps/<appId>`. Studio đợi lưu và đồng bộ thành công trước khi chạy AGY. Terminal chỉ mount sau khi mở tab lần đầu.
- Khi nhấn **AGY** (hoặc **Mở với AGY** trong Explorer), Studio tự lưu, sinh `.webos/docs/*.md` và tạo `AGENTS.md` mặc định (không ghi đè tệp người dùng) qua `agent-docs-generator.ts`, đồng bộ workspace rồi mở tab AGY của đúng dự án.
- `use-workspace-sync.ts` đồng bộ hai chiều theo dự án, phát hiện xung đột bằng SHA-256 và tự làm mới tệp đang mở khi không có bản nháp chưa lưu. Yêu cầu đăng nhập Supabase.

### Git từ xa

- Kéo về bỏ qua tệp vượt giới hạn (`60` tệp, `128 KB` mỗi tệp, `1 MB` tổng) và báo tên tệp bị bỏ; khi so sánh, tệp bị bỏ không bị tính nhầm là tệp mới. Kéo về không ghi lại tệp có nội dung giống hệt.
- GitLab được đọc theo trang và nhận cả dự án trong nhóm con (`nhom/nhom-con/ten-kho`). Gitea đẩy được cả thao tác xóa tệp và đường dẫn có ký tự đặc biệt.
- Lần đối chiếu ghi lại commit mới nhất (`headSha`). Khi đẩy, máy chủ so lại và từ chối nếu nhánh đã có commit mới; không cho đẩy khi danh sách tệp bị cắt bớt.
- Đổi sang dự án dùng máy chủ khác thì mã truy cập bị xóa khỏi ô nhập.

### Language Intelligence (`autolang-compiler@0.0.41`)

- `autolang-check.ts` cung cấp `detectLanguageServiceCapabilities()` (gồm cả cờ khả năng `0.0.40+`: `structuredDiagnostics`, `formatter`, `linter`, `codeActions`, `dryRun`, `dependencyAnalysis`, `capabilityAnalysis`, `sideEffectAnalysis`, `apiSchemaExport`, `executionReport`, `executionTrace`, `nativeCallLimits`, `compiledProgram`), phiên phân tích `analyzeProject()` / `disposeAnalysis(analysisId?)` và các hàm `getAutolangDefinitionAt`, `findAutolangReferences`, `prepareAutolangRename`, `getAutolangRenameEdits`, `getAutolangCompletionsAt`, `getAutolangSignatureHelpAt`, `formatAutolangSource`, `formatAutolangRange`, `lintAutolangSource`, `getAutolangCodeActions`, `analyzeAutolangDependencies`, `getAutolangCapabilitiesManifest`, `getAutolangSideEffects`, `exportAutolangApiSchema`.
- `StudioEditorTabs.tsx` dùng `formatAutolangInWorker` cho tệp `.atl` khi bấm **Định dạng** (`Shift+Alt+F`), fallback sang `@/lib/code-formatter` nếu không gọi được trình định dạng chính thức và bỏ qua kết quả cũ nếu nội dung tệp đã thay đổi trong lúc chờ.
- `autolang-check.ts` ưu tiên `getStructuredDiagnostics()` (kèm gợi ý đầu tiên và quy đổi vùng Unicode -> UTF-16) khi chạy trên `0.0.40+`, lưu `cachedAnalysisId` từ `AAnalysisResult.id` để tái sử dụng cho `lintAnalysis` / `getCodeActionsAnalysis` / `getDependencies` và giải phóng đúng snapshot; `normalizeLintDiagnostics` loại trùng (và cho phép tùy chọn tắt `AL_LINT_VARIABLE_SHADOWING`). `use-studio-compiler.ts` tự chạy `lintAutolangInWorker` sau khi biên dịch không còn lỗi cú pháp và hiển thị cảnh báo/gợi ý `AL_LINT_*` trực tiếp trong tab **Vấn đề** và trình soạn thảo.
- Module phụ truyền vào `analyzeProject()` theo tên không đuôi `.atl`; entry giữ đuôi `.atl`; mọi đường dẫn kết quả được ánh xạ ngược về `.atl` thực.
- Thư viện SDK nạp với `checkOnly: true`, không cần hàm native giả.
- Định nghĩa liên tệp: khi compiler đánh dấu biểu tượng thuộc module dự án là `isBuiltin`, hệ thống phân tích module đó và đối chiếu theo `kind + name + signature` (trả `null` nếu thiếu hoặc mơ hồ).
- Tham chiếu / Đổi tên liên tệp: quét ngoài chuỗi và chú thích qua `autolang-source-mask.ts` (giữ nguyên vị trí và mã trong `${...}`). Nếu còn vị trí cùng tên chưa xác định được ngữ nghĩa, đổi tên bị từ chối kèm lý do tiếng Việt. Không đổi tên biểu tượng SDK, từ khóa, kiểu có sẵn, tên trùng phạm vi, hàm `@override`, hoặc tên `shared/` dùng trong `schedule/`. Biến cục bộ và tham số chỉ tìm trong khối chứa nó. Nội dung trước khi đổi tên được lưu vào lịch sử tệp.
- `autolang-analysis-shadow.ts` tạo bản sao mã để hỏi vị trí bên trong `constructor` và hàm kế thừa, sau đó ánh xạ ngược về mã gốc.
- Các bộ kiểm tra bổ sung:
  - `autolang-brackets.ts`: báo ngoặc chưa đóng tại dấu mở (`UNCLOSED_BRACKET`).
  - `autolang-undeclared.ts`: cảnh báo `UNDECLARED_ASSIGNMENT` khi gán cho tên chưa khai báo (bỏ qua lớp có lớp cha thiếu hoặc dự án chưa đóng ngoặc).
  - `autolang-icons.ts`: báo lỗi `UNKNOWN_ICON` cho tên icon không tồn tại.
  - `autolang-startup.ts`: cảnh báo `NETWORK_IN_CONSTRUCTOR` khi `constructor()` hoặc khởi tạo app gọi `OsCloud`, `OsScheduler`, `Scheduler`, `OsAi`.
  - `checkAutolangPartial()`: kiểm mã đang viết dở bằng `checkPartialScript` (không dùng cho `schedule/`).
  - `rememberSaveable` viết sai chỗ, sai dạng hoặc trùng khóa được báo lỗi tại đúng dòng.
- `autolang-check.worker.ts` và `autolang-check-client.ts` chạy truy vấn ngữ nghĩa trong Web Worker; `language-request-manager.ts` quản lý vòng đời từng loại yêu cầu, giữ đường dẫn con (`resolveVirtualProjectPath`) và kiểm tra chồng lấn edit (`applyNonOverlappingTextEdits`).
- Tab **Cấu trúc** (`components/StudioOutline.tsx`) và breadcrumb (`StudioEditorTabs.tsx`) so khớp theo đường dẫn tương đối đầy đủ.
- Popup gợi ý mở sau thao tác gõ/xóa, dấu chấm hoặc `Ctrl+Space`; tự đóng khi di chuyển con trỏ, mất tiêu điểm hoặc bắt đầu đổi tên (`F2`). Gợi ý tham số hỗ trợ đối số có tên (`ten = `) và ẩn trong thân lambda; `this.` gợi ý thành viên lớp và lớp cha; `@import("` gợi ý tệp dự án và F12 mở tệp đó.
- Mô tả dịch vụ `Os*` lấy từ `AUTOLANG_SERVICE_DOCS`. Kết quả/từ chối F12 và đổi tên hiện qua thông báo hệ thống. Trạng thái **Đã lưu / Chưa lưu** đồng bộ đúng sau khi tự động lưu.

### IntelliSense cho `manifest.json`

- `manifest-intelligence.ts` cung cấp `getManifestCompletions(text, cursorOffset, context?)` và `validateManifestText(text, projectFiles?)` dựa trên `toolManifestSchema` và `APP_ICONS`.
- Gợi ý theo ngữ cảnh JSON (khóa cấp cao, `author`, `permissions`, `permissions.fs`, `permissions.net`, `permissions.cloud`, `limits`, `ui`, `terminal`, `integrity`, `fileAssociations[]`, `intents[]`), giá trị liệt kê (`engine`, `mode`, `icon`, `fileAssociations[].role`), boolean và tệp dự án cho `entry`, `modules[]`, `tests[]` (loại trừ `manifest.json`, ưu tiên `tests/`).
- `validateManifestText` được gắn vào `app-studio.tsx` khi tab đang mở có tên `manifest.json`, trả chẩn đoán tiếng Việt kèm dòng/cột cho lỗi cú pháp JSON, lỗi cấu trúc/khóa lạ, biểu tượng không hợp lệ và tệp `entry`/`modules[]`/`tests[]` bị thiếu (thay cho chẩn đoán `manifest-invalid`/`entry-missing` chung khi trùng tệp). Popup gợi ý mã hiện nằm ở `StudioEditorTabs.tsx`.

## Hợp đồng và giới hạn

- Live Preview chỉ khôi phục trạng thái qua native binding (`OsState`, `OsData` cô lập, trạng thái UI phía renderer); chưa khôi phục biến thuần Autolang trong RAM, closure, callback, execution stack, timer hay tác vụ bất đồng bộ đang chạy.
- Giới hạn `autolang-compiler@0.0.41`: `getDefinitionAtPosition` trả `null` cho truy cập thành viên trên đối tượng của lớp nhập từ tệp khác (Studio giữ `null` để fallback văn bản xử lý). Tệp thiếu `}` ở cuối luôn bị báo lỗi.
- Thay đổi từ bên ngoài và cơ chế lưu tệp: xem [hooks/README.md](hooks/README.md).
- Kiểm tra app đã lưu qua snapshot người dùng: xem [user-snapshot/README.md](../../../app/api/autolang/user-snapshot/README.md).

## Kiểm thử

- `src/apps/native/studio/studio-templates.test.ts` (kiểm tra mẫu trống đứng đầu và biên dịch bằng compiler thật)
- `src/apps/native/studio/starter-apps.test.ts` (biên dịch và chạy thử các app mẫu)
- `src/apps/native/studio/autolang-check.test.ts`
- `src/apps/native/studio/autolang-docs.test.ts`
- `src/apps/native/studio/manifest-intelligence.test.ts`
