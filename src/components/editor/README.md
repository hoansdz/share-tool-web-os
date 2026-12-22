# Editor Components

Thư mục này chứa bề mặt soạn thảo mã nguồn dùng chung (`CodeSurface.tsx`), hiển thị Markdown (`MarkdownNode.tsx`) và các hàm thuần hỗ trợ thao tác soạn thảo (`editing.ts`).

## `editing.ts`

- `detectIndentUnit(text, language)`: tự nhận diện đơn vị thụt lề (`\t`, 4 dấu cách hoặc 2 dấu cách) từ nội dung tài liệu; mặc định 4 dấu cách cho `.atl` và 2 dấu cách cho ngôn ngữ khác.
- `applyTabEdit(text, selectionStart, selectionEnd, indentUnit, shift)`:
  - Con trỏ đơn + `Tab`: chèn một đơn vị thụt lề.
  - Vùng chọn nhiều dòng + `Tab` / `Shift+Tab`: thụt vào hoặc thụt ra tất cả các dòng chạm tới và giữ nguyên vùng chọn (không tác động lên dòng cuối nếu vùng chọn kết thúc ngay ở cột 1).
- `applyEnterEdit(text, selectionStart, selectionEnd, indentUnit)`: giữ khoảng trắng đầu dòng hiện tại, tự tăng một mức sau `{`, `[`, `(`, và tách `{|}` thành ba dòng với con trỏ ở dòng giữa đã thụt lề.

## `CodeSurface.tsx`

- Bỏ qua xử lý `Tab` / `Enter` thông minh khi đang gõ bộ gõ (IME composition); mỗi thao tác tương ứng một bước hoàn tác.
- `onCaretOffsetChange` truyền kèm lý do thay đổi (`"edit"` khi gõ/xóa/chèn, `"select"` khi bấm chuột hoặc di chuyển con trỏ).
- `onCompleteShortcut` truyền đầy đủ vị trí pixel của con trỏ để popup gợi ý mở đúng chỗ.
- `onBlur` cho phép đóng popup gợi ý khi trình soạn thảo mất tiêu điểm.

## `line-endings.ts`

`textarea` chỉ giữ `\n`, nên `CodeSurface` làm việc trên văn bản `\n` và trả về `onChangeText` đúng kiểu xuống dòng của tệp (`\r\n` nếu tệp dùng chủ yếu kiểu đó). Tệp trộn nhiều kiểu được đưa về kiểu dùng nhiều nhất khi sửa. `searchMatches` và vị trí truyền cho định nghĩa, tham chiếu, đổi tên tính theo văn bản gốc của tệp; `onCaretOffsetChange`, `onCompleteShortcut` và `replaceRange` dùng văn bản `\n`.

## Lịch sử hoàn tác và cột số dòng

- `EditHistoryStore` giữ lịch sử theo từng tệp, nên đổi tab không mất hoàn tác. Thay thế tất cả, định dạng, đổi tên và nạp lại tệp đều hoàn tác được.
- Cột số dòng có nền đặc để mã không hiện xuyên qua khi cuộn ngang.
