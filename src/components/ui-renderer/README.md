# `src/components/ui-renderer/` — hiện thực `os.ui.render()`

`SchemaRenderer.tsx` nhận `UISchema` đã được validate và render bằng component tin cậy. Tool không bao giờ chạm DOM.

## Kiến trúc WebOS Design System

Bộ kết xuất mở rộng được tách mô-đun dưới `src/components/ui-renderer/design-system/` và định kiểu qua `src/app/design-system.css` (token sáng/tối + container queries):

- `icons.tsx` / `types.ts`: danh sách biểu tượng an toàn (bổ sung nhóm biểu tượng ghi chú/soạn thảo/tác vụ như `pin`, `pin-off`, `bold`, `italic`, `heading`, `quote`, `table`, `list-checks`, `list-ordered`, `webhook`, `wifi`, `sun`, `moon`, ...), ánh xạ kiểu và kích thước cho `ButtonTone` (7 giá trị) và `ButtonSize`.
  Thêm icon mới: thêm tên vào `src/runtime/contracts/icon-names.ts` rồi khai báo hình trong `ICON_MAP`; thiếu một trong hai thì TypeScript báo lỗi.
- `child-key.ts` (thư mục cha): key React cho danh sách con; id trùng được thêm hậu tố thay vì làm React lẫn các dòng.
- `NavigationWidgets.tsx`: `sidebar`, `navigationrail`, `bottomnavigation`, `drawer`, `appbar`, `menubar`, `segmentedcontrol`, `breadcrumb`, `pagination`, `stepper`.
- `LayoutWidgets.tsx`: `stack`, `wrap`, `center`, `align`, `box`, `aspectratio`, `responsivelayout`, `adaptivescaffold` (hỗ trợ `sidebarFooter`, `activeBar`, ghim `bottomBar` toàn chiều ngang; `body` chỉ gắn một lần, CSS chọn thanh điều hướng theo cỡ khung nên đổi cỡ không mất nội dung đang nhập), `resizablesplit` (hỗ trợ `minFirstWidth`/`maxFirstWidth`), `section`, `stickyheader`.
- `ActionWidgets.tsx`: `buttongroup`, `dropdownbutton`, `splitbutton`, `fab`, `togglebutton`, `link`, `chip`, `actionmenu`, `tooltip`, cộng `iconbutton` và `button` mở rộng (`disabled`, `loading`, `icon`, `size`).
- `FormWidgets.tsx`: `form`, `formfield`, `searchbar` (hỗ trợ `shortcut` + nhấn `${id}:shortcut`), `autocomplete`, `combobox`, `multiselect`, `taginput`, `colorpicker`, `daterangepicker`, `rating`, `filedropzone`, `richtexteditor` (thanh công cụ `flex-wrap` không cuộn ngang, tự xuống dòng khi cửa sổ hẹp, giữ `ml-auto` cho `trailingActions`, hỗ trợ `extraActions` chèn tại vị trí con trỏ, có `title`/`aria-label` cho nút "Tiêu đề cấp 2" và "Danh sách"), cùng `input` mở rộng.
- `DataDisplayWidgets.tsx`: `datagrid`, `calendar` (đồng bộ `month` từ bên ngoài và hỗ trợ `showNavigation`), `weekcalendar`, `agenda`, `timeline`, `kanban`, `avatar`, `tag`, `keyvalue`, `descriptionlist`, `accordion`, `emptystate`, `skeleton`, `virtuallist`.
- `FeedbackWidgets.tsx`: `spinner`, `loadingoverlay`, `snackbar`, `popover`, `bottomsheet`, `sidesheet`, `banner`, `confirmdialog`, `progressring`. `popover` có `notify` gửi `change` với `"1"`/`"0"` khi người dùng mở hoặc đóng.
- Dòng của `list` và `virtuallist` có `clickId` thì gửi `click` tới id đó, nếu không thì gửi tới id của danh sách.
- `ChartWidgets.tsx`: `chart` (`line`, `bar`, `pie`, `donut`, `area`, `sparkline`, `gauge`) và `canvas` (lệnh vẽ vector SVG an toàn).
- `chart-geometry.ts`: hàm thuần tính khoảng giá trị và vị trí nhãn. Trục luôn chứa số 0 và mọi giá trị; `max` chỉ nâng trần nên dữ liệu không vẽ ra ngoài khung.
- `overlay.tsx`: `useDismiss` đóng menu/popover khi bấm ra ngoài hoặc nhấn Escape. `ModalLayer` là lớp nền chung của `modal`, `drawer`, `bottomsheet`, `sidesheet`, `confirmdialog`: nhận tiêu điểm khi mở, trả lại khi đóng, Escape gửi sự kiện đóng. Lớp này không lấy tiêu điểm khỏi cửa sổ khác.

## Node cơ bản

Định nghĩa ở `src/runtime/contracts/ui.ts`:

`text` (`h1|h2|body|muted`), `button` (`primary|secondary|ghost|outline|danger|success|link`, `sm|md|lg`, `disabled`, `loading`, `icon`), `input`, `textarea` (`error`, `helperText`, `disabled`, `readOnly`, `monospace`, `dark`), `select`, `checkbox`, `switch`, `slider`, `radiogroup`, `row` (`noWrap`, `clickable`), `column` (`clickable`), `card` (`default|accent`, `clickable`), `tabs`, `table`, `stat`, `badge` (`info|warn|error`), `alert`, `progress` (0..1), `divider`, `list`, `grid`, `scroll`, `collapsible`, `image`, `webview`, `codeeditor`, `split`, `tree`, `filepicker`, `markdown`, `toolbar` (`noWrap`), `statusbar` (`rightItems`, `dotColor`), `spacer`, `modal` (`maxWidth`, `maxHeight`, `scrollable`, `footer`), `code`.

`modifier-style.ts` ánh xạ `Modifier` (`minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `paddingHorizontal`, `paddingVertical`, `overflow`, `cursor`, `visible`, `disabled`, `fontSize`, `fontWeight`, `textAlign`, `fontFamily`, `noWrap`, cùng các khóa gốc) và chuyển đổi màu ngữ nghĩa `theme:*` sang biến CSS tương ứng.

## Hợp đồng tương tác

- `input`/`textarea`: `change` (debounce 80 ms), value là chuỗi.
- `select`: `change` ngay, value là option được chọn.
- `checkbox`: `change` ngay, value `"1"`/`"0"`.
- `button`: `click`, không kèm value.
- `tabs`: `click` với `nodeId` = id của tab vừa chọn; app đổi `active` rồi render lại. Hỗ trợ Arrow/Home/End và `role="tablist"`.

## Tiếp cận

- Form control luôn có `<label>` (khi node có `label`) hoặc `aria-label`; id DOM sinh bằng `useId` nên nhiều cửa sổ không đụng nhau.
- `table` dùng `<table>`/`<caption>`/`<th scope="col">`; `alert` dùng `role="alert"|"status"`; `badge` có `aria-live="polite"`; `code` có `translate="no"`.
- Ô sửa của `datagrid` gắn `key` theo giá trị nên hiện đúng dữ liệu mới khi app đổi bảng.
- `resizablesplit` dọc cần `height` xác định thì tỉ lệ kéo mới có tác dụng; mỗi ngăn tự cuộn. Bản ngang xếp dọc khi cửa sổ hẹp dưới 620px, và nhảy theo `ratio` mới khi app đổi giá trị này.
- `datagrid` gửi `contextmenu` kèm chỉ số dòng gốc khi có `rightClick`, hoặc mở `contextMenu` của node.
- Text dùng thẻ semantic `h1`/`h2`/`p`; card title là `h3`.
- Không render HTML thô; mọi chuỗi là text node.

## Vì sao input là "locally controlled"

1. Gõ phím cập nhật state local ngay → không có độ trễ do round-trip qua Worker.
2. Sau 80 ms không gõ, gửi `change` (debounce) → Worker chạy lại và trả schema mới.
3. Nếu field đang focus, giá trị ngoài không ghi đè (tránh nhảy con trỏ); khi blur sẽ flush thay đổi cuối.
4. Rời trang/đổi cửa sổ: timer được clear, không rò rỉ.

Mọi sự kiện đi qua `dispatchToolEvent(instanceId, type, nodeId, value)` — kèm `seq` tăng dần để Worker nhận đúng thứ tự.

## Giới hạn

- `memo` theo `schema` object: store chỉ tạo object mới khi schema thực đổi.
- Không render HTML thô; mọi chuỗi là text node.
- Schema quá lớn/sâu bị từ chối từ trước (`validateUiJson`) nên renderer không cần phòng thủ thêm.

## Nền tối và định danh ô nhập

- WebOS dùng nền sáng. Nền tối chỉ có trong Live Preview của App Studio: thuộc tính `data-theme="dark"` đổi biến `--os-*` (`src/app/design-system.css`) và các lớp `.os-schema` (`src/app/sandbox-apps.css`). Widget mới nên dùng biến `--os-*` thay cho màu cố định.
- Ô nhập mang `data-field-id` để shell gửi giá trị đang gõ trước khi chạy phím tắt.
