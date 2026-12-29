# `public/apps/journal/` — ứng dụng Nhật ký

Ứng dụng Autolang viết nhật ký hằng ngày theo số từ tối thiểu, lưu trữ chính trên đám mây (`OsCloud`) và nhận xét tham khảo bằng `OsAi`. Toàn bộ thao tác mạng chạy nền bằng `*Async` và xử lý qua `onAsyncResult` để giao diện luôn phản hồi ngay.

## Nội dung

- `manifest.json` — quyền `ui`, `notifications`, `cloud` (đọc/ghi/đọc chia sẻ `readShared`), `ai`; không dùng `fs`, không mở `net`.
- `schedule/remindJournal.atl` và `schedule/remindJournal.manifest.json` — tác vụ lịch nhắc viết mỗi ngày (quyền `cloud.read`, `notify`, không bao giờ ghi vào `OsCloud`).
- `shared/models.atl` — các lớp `@json` cho bài viết, nhận xét, tóm tắt ngày, cài đặt, bản nháp cục bộ, các đối tượng trạng thái tác vụ (`SaveOpState`, `ReviewOpState`, `ClockSyncState`, `RebuildOpState`, `DateNote`, `SchedulerTaskItem`) và các hàm tiện ích ngày/giờ/từ.
- `schedule/weeklyLesson.atl` — soạn bài học tuần: đọc nguồn trên mạng bằng `OsHttp.getText`, gọi AI một lần để chọn và soạn (thử lại đúng một lần nếu AI trả lời hỏng hoặc quá thời gian), ghi `lessons/<thứ Hai>.json`, gửi thông báo. Link nguồn luôn lấy từ kết quả tải được, không lấy từ AI.
- `schedule/weeklyRemind.atl` — nhắc nếu bài viết tuần chưa nộp (chỉ đọc `OsCloud`).
- `shared/weekly.atl` — kiểu dữ liệu và hàm ngày dùng chung cho app và hai lịch trên.
- `lib/weekly.atl` (`WeeklyDesk`) — tải bài học, lưu/nộp bài viết tuần, xử lý hai bản khác nhau, chấm bài, bật/tắt lịch, lịch sử.
- `lib/weekly-views.atl` — màn hình **Bài học**.
- `lib/done-marker.atl` (`DoneMarkerTracker`) — ghi/xóa dấu đã hoàn thành (`shared/done/YYYY-MM/DD.txt` cho nhật ký hoặc `shared/practice-done/YYYY-MM/DD.txt` cho luyện tập) tuần tự theo ngày, không gửi lặp khi tự lưu nháp, thử lại tối đa 5 lần ở nhịp tự lưu và đặt lại khi quay lại app.
- `shared/practice.atl` — kiểu dữ liệu, đường dẫn và hàm ngày/kế hoạch dùng chung cho màn hình **Luyện tập** và lịch `practiceDaily`. Lịch này thử lại mỗi lượt AI đúng một lần khi AI chậm hoặc lỗi tạm thời.
- `lib/practice-starter.atl` — bộ đề có sẵn (Part 5/6/7) chỉ dựng khi cần.
- `lib/practice-core.atl` — hàm thuần cho áp dụng sự kiện tiến độ, lịch ôn câu sai (+1/+3/+7/loại), chọn câu theo dạng, tốc độ đọc lướt và thống kê 20 câu gần nhất theo dạng.
- `lib/practice.atl` (`PracticeDesk`) — quản lý lượt luyện tập, lưu phiên trong `OsData` (`practice-session.json`), hàng đợi đồng bộ (`practice-pending.json`), ghi `practice/state.json` an toàn (không ghi đè khi tệp lỗi), hẹn giờ lướt Part 7, nhờ AI soạn thêm và bật/tắt lịch tự động.
- `lib/learning-seed.atl` — 18 mã kỹ năng viết câu, nhãn, mẹo và câu mẫu soạn sẵn. Thêm kỹ năng mới thì sửa đủ các hàm trong tệp này.
- `lib/learning-core.atl` — hàm thuần: lấy lỗi từ nhận xét, áp dụng sự kiện, lịch ôn, chọn 3 câu, lời nhắc chấm và đọc kết quả chấm.
- `lib/learning.atl` (`LearningDesk`) — lượt đặt câu đang làm, hàng đợi sự kiện và ghi `learning/state.json`.
- `lib/learning-views.atl` — màn hình **Đặt câu**, thẻ nhắc ở **Hôm nay** và nhãn kỹ năng dưới mỗi lỗi.
- `shared/ideas.atl`, `lib/ideas.atl` (`IdeaDesk`), `lib/ideas-views.atl` — thẻ **Cách viết mới**: 12 mảng gợi ý, lời nhắc AI, lọc kết quả, lưu tệp và màn hình.
- `lib/practice-views.atl` — màn hình **Luyện tập** và lời nhắc trên màn hình **Hôm nay**.
- `lib/topic-inbox.atl` (`TopicInbox`) — đọc chủ đề chia sẻ từ Trợ lý qua `OsCloud.readSharedAsync("topic-read", "assistant", "shared/journal-topic.json")`, kiểm tra ngày/ID đã xử lý trong `OsData` (`topic-inbox.json`), điền vào ô chủ đề trống hoặc hỏi xác nhận khi đã có chủ đề khác.
- `lib/week-stats.atl` (`WeekStatsPublisher`) — tổng hợp số liệu 14 ngày (chỉ gồm số liệu, không chứa câu chữ của người viết) và công bố lên `shared/week-stats.json` sau khi mọi nguồn đã nạp xong; gộp theo ngày với bản trên đám mây, bỏ qua nếu bản trên mây mới hơn hoặc giống hệt, thử lại tối đa 5 lần khi lỗi và đặt lại khi quay lại ứng dụng.
- `lib/clock.atl` — phân tích độ lệch giờ máy chủ từ kết quả `OsCloud.listAsync("")` sau khi ghi `clock.txt`; giữ độ lệch giờ gần nhất nếu mất kết nối; hàm `prevDateStr`.
- `lib/store.atl` — đọc/ghi bản nháp cục bộ `OsData`, phân tích kết quả `readTextAsync` trực tiếp (không gọi `exists` trước), phân biệt tệp chưa có với lỗi đọc, bộ đệm bài viết gần đây và các hàm tính chuỗi ngày/thống kê.
- `lib/review.atl` — tạo lời nhắc AI tách dữ liệu khỏi hướng dẫn, ánh xạ lỗi theo `result.code`, chuẩn hóa trường thiếu và kẹp điểm 0..9 theo bước 0.5.
- `lib/views.atl` — 4 màn hình: **Hôm nay**, **Lịch** (gồm giải quyết xung đột bản nháp ngày cũ), **Tiến bộ**, **Cài đặt**; hiển thị khung chờ (`Skeleton`) khi chưa có dữ liệu và trạng thái đang xử lý trên nút/vùng kết quả.
- `main.atl` — điều phối vòng đời bất đồng bộ của ứng dụng.

## Cách hoạt động

### Điều phối bất đồng bộ (`main.atl`)

- Khi mở ứng dụng: vẽ ngay giao diện từ độ lệch giờ gần nhất và bản nháp cục bộ (nếu có), sau đó tải nền đồng hồ, cài đặt, chỉ mục và bài viết hôm nay.
- Mọi mã yêu cầu theo ngày đều chứa ngày (`today:<ngày>`, `day:<ngày>`, `save-read:<ngày>`, `save-write:<ngày>`, `review:<ngày>`, `past-upload-read:<ngày>`).
- Lưu theo hàng đợi từng ngày: ghi bản nháp cục bộ ngay, kiểm tra `revision` trước khi ghi, giữ nguyên nội dung mới gõ trong lúc đang lưu để lưu ở lượt tiếp theo.
- Nhận xét AI chạy nền qua `OsAi.askJsonAsync`, cập nhật lượt còn lại bằng `OsAi.remainingAsync`, đánh dấu `reviewStale` nếu nội dung thay đổi trong lúc chờ và chỉ ghi vào đúng ngày được yêu cầu.
- Hẹn giờ tự lưu và đồng bộ giờ gọi `OsUi.skipRender()` khi không có gì cần hiển thị lại.
- Dựng lại chỉ mục đọc tối đa 8 tệp cùng lúc và không lưu khi còn tệp lỗi.

### Viết trong Editor

Nút **Viết trong Editor** gọi `OsIntent.editText("write:<ngày>", ...)`; ô viết trong Nhật ký chỉ đọc cho tới khi bấm **Xong** hoặc **Huỷ** ở Editor. Bài trả về sau khi ngày đó đã khóa không được ghi vào nhật ký mà nằm trong `late.json` (`OsData`) và hiện thành thẻ chỉ đọc để chép lại.

### Bài học tuần

- Tuần tính từ thứ Hai, theo giờ máy chủ. Bài viết tuần tách riêng với nhật ký hằng ngày, viết lúc nào trong tuần cũng được và khóa hết Chủ nhật; tuần chưa nộp là **Bỏ lỡ**, không viết bù.
- Một công tắc bật cả hai lịch tên `weekly`: soạn bài 7:00 thứ Hai, nhắc 9:00 thứ Bảy. Cần triển khai Schedule của Nhật ký từ App Studio một lần trước.
- **Soạn bài tuần này** chạy `weeklyLesson` ngay (tác vụ tên `now`) khi tuần chưa có bài.
- Không tìm được bài trên mạng thì AI tự chọn chủ đề; `sourceUrl` để trống và màn hình ghi rõ **Không lấy từ mạng**.
- Nộp bài lưu `done` trước rồi mới gọi AI chấm. AI báo đã dùng từ/cấu trúc nào thì app chỉ tin khi câu trích có thật trong bài.
- Số từ tối thiểu và chủ đề yêu thích lưu ở `lesson-settings.json`, áp dụng từ bài kế tiếp.
- Khoảng hai lượt AI mỗi tuần (soạn và chấm).

### Cách viết mới

Nằm dưới phần nhận xét của nhật ký và bài viết tuần. Nhận xét chỉ ra chỗ sai; thẻ này viết lại chính câu của người dùng theo cách khác, kể cả câu đã đúng.

- 12 mảng: cấu trúc câu, gộp câu và đổi cách mở câu, thì, giới từ, từ thay thế, tránh lặp từ, cụm từ đi với nhau, cụm động từ, từ nối, đổi từ loại, nhấn mạnh và nói giảm, trang trọng hoặc thân mật. Thêm mảng thì sửa `ideaKinds`, `ideaKindLabel` và `ideaKindPromptList`.
- Mỗi gợi ý có câu gốc, câu viết thử, mẫu dùng lại được, lúc nào nên dùng và vài cách khác.
- 12 mảng chia hai lượt AI chạy song song (6 mảng về câu, 6 mảng về từ và giọng văn), mỗi mảng một gợi ý. Đo thật mất 15 và 47 giây; gộp một lượt có lúc vượt 90 giây và bị ngắt. Một lượt hỏng thì vẫn giữ phần đã nhận.
- Chỉ gọi AI khi bấm nút, mỗi lần hai lượt, tách khỏi lượt nhận xét để nhận xét không bị cắt vì quá dài.
- App bỏ gợi ý trích câu không có trong bài, mảng lạ, gợi ý trùng câu gốc và giữ tối đa 2 gợi ý mỗi mảng.
- 24 mẫu gần nhất được gửi kèm để không gợi ý lặp. AI báo bài này đã dùng mẫu nào thì app chỉ tin khi câu trích có thật trong bài.
- Khi đang viết bài mới, **Hôm nay** nhắc 3 mẫu của lần gợi ý gần nhất.
- Không đọc được tệp gợi ý cũ thì không cho tạo mới, tránh ghi đè. Ghi lỗi thì giữ lại và hiện nút **Lưu lại**.

### Đặt câu

Mục **Luyện tập** có hai phần: **Đặt câu** (tự viết câu, mặc định) và **TOEIC** (câu trắc nghiệm).

- Khi nhận xét nhật ký hoặc bài viết tuần, AI gắn cho mỗi lỗi một mã kỹ năng (`skill`), không tốn thêm lượt gọi. Mã lạ bị bỏ, nhận xét cũ không có mã thì không đưa vào hồ sơ.
- Mỗi ngày 3 câu của 3 kỹ năng khác nhau: đến hạn và hay sai trước, rồi kỹ năng chưa thử. Nhiều nhất một câu là sửa lại câu từng viết sai, còn lại phải viết câu mới. Chưa có lỗi nào thì dùng câu mẫu soạn sẵn.
- Hay sai nghĩa là từ 3 lỗi trong ít nhất 2 ngày, tính trong 30 ngày gần đây.
- Chấm cả 3 câu bằng một lượt AI riêng tư trong app. Đúng nghĩa và đúng kỹ năng mới tính là đúng; AI không chắc thì không tính.
- Đúng câu mới thì gặp lại sau 1, 3, 7, 14, 30 ngày, mỗi lần một câu khác. Sai thì gặp lại hôm sau. Sửa đúng câu cũ chưa được lên bậc.
- **Nhận xét này sai** bỏ lỗi khỏi hồ sơ và chấm lại cũng không đưa trở lại. **Chấm sai câu này** hoàn lại lịch ôn của câu đó.
- Nhận xét lại cùng một bài thì thay lỗi cũ của bài đó, không cộng dồn.
- Mọi thay đổi là sự kiện có mã riêng: ghi vào hàng đợi trên máy trước, rồi đọc bản mới nhất trên đám mây, áp dụng và ghi lại. Tệp trên đám mây không đọc được thì không bao giờ ghi đè.

### Nhắc viết mỗi ngày

Trong mục **Cài đặt**, thẻ **Nhắc viết mỗi ngày** đọc và lưu trạng thái trực tiếp trên máy chủ Scheduler (không lưu trong `settings.json`):

- Lịch chạy `schedule/remindJournal.atl` chỉ đọc `OsCloud` và gửi thông báo qua `OsNotify` với khóa `journal-<YYYY-MM-DD>`.
- Thời gian được tính theo giờ Việt Nam (`UTC+7`, không đổi giờ mùa hè). Nếu lượt chạy bị trễ qua nửa đêm (`localMinutes < input.time`), tác vụ trả về trạng thái `late` và không gửi thông báo để tránh dùng mất lượt nhắc của ngày mới.
- Nếu bài hôm nay chưa có hoặc nội dung rỗng: gửi nhắc chưa viết. Nếu đã hoàn thành (`done`): không gửi. Nếu là bản nháp: gửi số từ còn thiếu hoặc nhắc bấm **Hoàn thành**.
- Lỗi đọc hoặc giải mã bài viết không được coi là thiếu bài; tác vụ thất bại để máy chủ thử lại (tối đa 2 lần).
- Thông báo chỉ gửi tới thiết bị đã bật thông báo WebOS. Lịch nhắc cần được triển khai một lần từ App Studio (**Triển khai Schedule lên máy chủ**).

## Hợp đồng và giới hạn

### Đường dẫn lưu trữ

- `entries/<YYYY>/<YYYY-MM-DD>.json` (nguồn sự thật trên `OsCloud`).
- `index.json` (chỉ mục đệm cho lịch và tiến bộ).
- `settings.json` (số từ tối thiểu 20..2000, ngôn ngữ nhận xét `Tiếng Việt` / `English`).
- `draft-<YYYY-MM-DD>.json` (bản nháp cục bộ trong `OsData`, ghi trước khi ghi đám mây và chỉ xóa sau khi đồng bộ khớp nội dung).
- `shared/done/<YYYY-MM>/<DD>.txt` (dấu đã hoàn thành trên `OsCloud`, nội dung `"1"` khi bài `done`, xóa khi không còn `done`).
- `shared/practice-done/<YYYY-MM>/<DD>.txt` (dấu đã luyện tập hôm nay trên `OsCloud`, nội dung `"1"`).
- `shared/week-stats.json` (số liệu tổng hợp 14 ngày chỉ gồm con số, do `WeekStatsPublisher` công bố để Trợ lý đọc).
- `practice/sets/<YYYY-MM-DD>-<kind>-<n>.json` (bộ đề luyện tập do lịch ghi, app chỉ đọc).
- `practice/state.json` (tiến độ luyện tập, chỉ app ghi).
- `ideas/entry/<YYYY-MM-DD>.json`, `ideas/week/<tuần>.json` (gợi ý cách viết mới của từng bài) và `ideas/recent.json` (30 mẫu gần nhất, 3 mẫu nhắc thử).
- `learning/state.json` (lỗi theo kỹ năng, lịch ôn và 150 câu đã chấm gần nhất, chỉ app ghi).
- `learning-session.json`, `learning-pending.json`, `learning-cache.json` (câu đang viết, hàng đợi sự kiện và bản đệm hồ sơ trong `OsData`).
- `practice-session.json`, `practice-pending.json`, `practice-progress.json` (lưu phiên, hàng đợi sự kiện và bản đệm tiến độ trong `OsData`).
- `topic-inbox.json` (danh sách ID chủ đề Trợ lý đã xử lý trong `OsData`).

### Quyền AI công khai

- `practiceDaily` và `weeklyLesson` có quyền `ai.public`: lời nhắc không được chứa câu hay lỗi lấy từ nhật ký. Nhận xét nhật ký và chấm bài chạy trong app nên luôn là nội dung riêng tư.
