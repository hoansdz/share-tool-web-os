# `src/components/ui-renderer/` — hiện thực `os.ui.render()`

`SchemaRenderer.tsx` nhận `UISchema` đã được validate và render bằng component tin cậy. Tool không bao giờ chạm DOM.

## Kiến trúc WebOS Design System

Bộ kết xuất mở rộng được tách mô-đun dưới `src/components/ui-renderer/design-system/` và định kiểu qua `src/app/design-system.css` (token sáng/tối + container queries):

- `icons.tsx` / `types.ts`: danh sách biểu tượng an toàn (chỉ dùng trong nút điều khiển hoặc widget `Icon`), ánh xạ kiểu và kích thước cho `ButtonTone` (7 giá trị) và `ButtonSize`.
- `NavigationWidgets.tsx`: `sidebar`, `navigationrail`, `bottomnavigation`, `drawer`, `appbar`, `menubar`, `segmentedcontrol`, `breadcrumb`, `pagination`, `stepper`.
- `LayoutWidgets.tsx`: `stack`, `wrap`, `center`, `align`, `box`, `aspectratio`, `responsivelayout`, `adaptivescaffold` (tự chuyển Sidebar ≥ 900px, NavigationRail 620–899px, AppBar + Drawer + BottomNavigation < 620px), `resizablesplit` (kéo đổi tỷ lệ + phím mũi tên), `section`, `stickyheader`.
- `ActionWidgets.tsx`: `buttongroup`, `dropdownbutton`, `splitbutton`, `fab`, `togglebutton`, `link`, `chip`, `actionmenu`, `tooltip`, cộng `iconbutton` và `button` mở rộng (`disabled`, `loading`, `icon`, `size`).
- `FormWidgets.tsx`: `form`, `formfield`, `searchbar`, `autocomplete`, `combobox`, `multiselect`, `taginput`, `colorpicker`, `daterangepicker`, `rating`, `filedropzone`, `richtexteditor`, cùng `input` mở rộng (`required`, `disabled`, `error`, `helperText`, `maxLength`, `prefixIcon`, `suffixIcon`).
- `DataDisplayWidgets.tsx`: `datagrid`, `calendar`, `weekcalendar`, `agenda`, `timeline`, `kanban`, `avatar`, `tag`, `keyvalue`, `descriptionlist`, `accordion`, `emptystate`, `skeleton`, `virtuallist`.
- `FeedbackWidgets.tsx`: `spinner`, `loadingoverlay`, `snackbar`, `popover`, `bottomsheet`, `sidesheet`, `banner`, `confirmdialog`, `progressring`.
- `ChartWidgets.tsx`: `chart` (`line`, `bar`, `pie`, `donut`, `area`, `sparkline`, `gauge`) và `canvas` (lệnh vẽ vector SVG an toàn).

## Node cơ bản

Định nghĩa ở `src/runtime/contracts/ui.ts`:

`text` (`h1|h2|body|muted`), `button` (`primary|secondary|ghost|outline|danger|success|link`, `sm|md|lg`, `disabled`, `loading`, `icon`), `input`, `textarea`, `select`, `checkbox`, `switch`, `slider`, `radiogroup`, `row`, `column`, `card` (`default|accent`), `tabs`, `table`, `stat`, `badge` (`info|warn|error`), `alert`, `progress` (0..1), `divider`, `list`, `grid`, `scroll`, `collapsible`, `image`, `webview`, `codeeditor`, `split`, `tree`, `filepicker`, `markdown`, `toolbar`, `statusbar`, `spacer`, `modal`, `code`.

`modifier-style.ts` ánh xạ `Modifier` / `ModifierEx` (`minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `paddingHorizontal`, `paddingVertical`, `radius`, `overflow`, `cursor`, `visible`, `disabled`, cùng các khóa gốc) và chuyển đổi màu ngữ nghĩa `theme:*` sang biến CSS tương ứng.

## Hợp đồng tương tác

- `input`/`textarea`: `change` (debounce 80 ms), value là chuỗi.
- `select`: `change` ngay, value là option được chọn.
- `checkbox`: `change` ngay, value `"1"`/`"0"`.
- `button`: `click`, không kèm value.
- `tabs`: `click` với `nodeId` = id của tab vừa chọn; app đổi `active` rồi render lại. Hỗ trợ Arrow/Home/End và `role="tablist"`.

## Tiếp cận

- Form control luôn có `<label>` (khi node có `label`) hoặc `aria-label`; id DOM sinh bằng `useId` nên nhiều cửa sổ không đụng nhau.
- `table` dùng `<table>`/`<caption>`/`<th scope="col">`; `alert` dùng `role="alert"|"status"`; `badge` có `aria-live="polite"`; `code` có `translate="no"`.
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
