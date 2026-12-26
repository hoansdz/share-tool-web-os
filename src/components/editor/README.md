# `src/components/editor/` — thành phần soạn thảo mã nguồn

Chứa bề mặt soạn thảo mã nguồn dùng chung (`CodeSurface.tsx`), hiển thị Markdown (`MarkdownNode.tsx`) và các hàm thuần hỗ trợ thao tác soạn thảo (`editing.ts`, `line-endings.ts`).

## Nội dung

- `editing.ts`:
  - `detectIndentUnit(text, language)`: tự nhận diện đơn vị thụt lề (`\t`, `4` dấu cách hoặc `2` dấu cách); mặc định `4` dấu cách cho `.atl` và `2` dấu cách cho ngôn ngữ khác.
  - `applyTabEdit(text, selectionStart, selectionEnd, indentUnit, shift)`: con trỏ đơn + `Tab` chèn một đơn vị thụt lề; vùng chọn nhiều dòng + `Tab` / `Shift+Tab` thụt vào/ra tất cả dòng chạm tới (bỏ qua dòng cuối nếu vùng chọn kết thúc ngay ở cột 1).
  - `applyEnterEdit(text, selectionStart, selectionEnd, indentUnit)`: giữ khoảng trắng đầu dòng hiện tại, tự tăng một mức sau `{`, `[`, `(`, và tách `{|}` thành ba dòng với con trỏ ở dòng giữa.
- `CodeSurface.tsx`: bỏ qua `Tab` / `Enter` thông minh khi đang gõ bộ gõ (IME composition); `onCaretOffsetChange` truyền lý do (`"edit"` hoặc `"select"`); `onCompleteShortcut` truyền tọa độ pixel của con trỏ; `onBlur` đóng popup gợi ý khi mất tiêu điểm.
- `line-endings.ts`: `textarea` chỉ giữ `\n`, nên `CodeSurface` làm việc trên văn bản `\n` và trả `onChangeText` đúng kiểu xuống dòng của tệp (`\r\n` nếu tệp dùng chủ yếu kiểu đó); `searchMatches` và vị trí truyền cho định nghĩa/tham chiếu/đổi tên tính theo văn bản gốc.
- `EditHistoryStore`: giữ lịch sử hoàn tác theo từng tệp (đổi tab không mất hoàn tác); hỗ trợ hoàn tác cho Thay thế tất cả, định dạng, đổi tên và nạp lại tệp. Cột số dòng có nền đặc để mã không hiện xuyên qua khi cuộn ngang.
