# `src/components/ui-renderer/` — hiện thực `os.ui.render()`

`SchemaRenderer.tsx` nhận `UISchema` đã được xác thực và hiển thị bằng component tin cậy của OS; ứng dụng sandbox không bao giờ chạm trực tiếp DOM.

## Nội dung

- `SchemaRenderer.tsx`: bộ kết xuất chính; nhận prop tùy chọn `assets`, truyền xuống `ImageNode` qua `AssetsContext` (tránh truyền thủ công qua từng nhánh đệ quy) và đăng ký phông chữ đóng gói (`font/woff2`, `font/woff`, `font/ttf`, `font/otf`) qua `FontFace` API kèm dọn dẹp khi gỡ component.
- `ImageNode.tsx`: hiển thị node `image` từ chuỗi base64 nội tuyến, URL HTTPS thuộc `allowedOrigins`, hoặc tài nguyên đóng gói `asset:<đường-dẫn>` thông qua `AssetsContext` / prop `assets` (chỉ cho phép ảnh raster `png`/`jpeg`/`gif`/`webp`/`avif`, hiển thị thông báo dự phòng khi thiếu hoặc sai định dạng).
- `child-key.ts`: sinh key React cho danh sách con; id trùng được thêm hậu tố để tránh React lẫn các dòng.
- `modifier-style.ts`: ánh xạ `Modifier` (`minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `paddingHorizontal`, `paddingVertical`, `overflow`, `cursor`, `visible`, `disabled`, `fontSize`, `fontWeight`, `textAlign`, `fontFamily`, `noWrap` cùng các khóa gốc) và chuyển màu ngữ nghĩa `theme:*` sang biến CSS tương ứng.
- `design-system/`: bộ widget WebOS Design System — xem [design-system/README.md](design-system/README.md).

## Cách hoạt động

- Input được quản lý cục bộ (`locally controlled`): gõ phím cập nhật state ngay, sau `80 ms` ngừng gõ mới gửi sự kiện `change` qua `dispatchToolEvent(instanceId, type, nodeId, value)` (kèm `seq` tăng dần).
- Khi ô đang có tiêu điểm, giá trị từ bên ngoài không ghi đè để tránh nhảy con trỏ; khi `blur` sẽ gửi giá trị cuối cùng.
- Timer được dọn sạch khi rời trang hoặc đổi cửa sổ.
- `select` và `checkbox` gửi `change` ngay (`"1"`/`"0"` cho checkbox); `button` gửi `click`; `tabs` gửi `click` với `nodeId` là id của tab vừa chọn (hỗ trợ Arrow/Home/End và `role="tablist"`).
- Dòng của `list` và `virtuallist` có `clickId` thì gửi `click` tới id đó, ngược lại gửi tới id danh sách.
- `popover` có `notify` gửi `change` với `"1"`/`"0"` khi mở hoặc đóng.
- `datagrid` gửi `contextmenu` kèm chỉ số dòng gốc khi có `rightClick`, hoặc mở `contextMenu` của node.
- `resizablesplit` dọc cần `height` xác định; bản ngang xếp dọc khi khung hẹp dưới `620 px`. `.os-grid` từ 3 cột trở lên tự thu về 2 cột khi khung hẹp dưới `620 px`.
- Nền tối chỉ có trong Live Preview của App Studio qua thuộc tính `data-theme="dark"` (`src/app/design-system.css` và `src/app/sandbox-apps.css`). Ô nhập mang `data-field-id` để shell gửi giá trị đang gõ trước khi chạy phím tắt.

## Hợp đồng và giới hạn

- Node cơ bản định nghĩa tại `src/runtime/contracts/ui.ts`: `text`, `button`, `input`, `textarea`, `select`, `checkbox`, `switch`, `slider`, `radiogroup`, `row`, `column`, `card`, `tabs`, `table`, `stat`, `badge`, `alert`, `progress`, `divider`, `list`, `grid`, `scroll`, `collapsible`, `image`, `webview`, `codeeditor`, `split`, `tree`, `filepicker`, `markdown`, `toolbar`, `statusbar`, `spacer`, `modal`, `code`.
- Thêm icon mới: thêm tên vào `src/runtime/contracts/icon-names.ts` rồi khai báo hình trong `ICON_MAP` của `design-system/icons.tsx`.
- Tiếp cận: form control luôn có `<label>` hoặc `aria-label` (id DOM sinh bằng `useId`); `table` dùng `<caption>`/`<th scope="col">`; `alert` dùng `role="alert"|"status"`; `badge` có `aria-live="polite"`; `code` có `translate="no"`.
- Không render HTML thô; mọi chuỗi là text node.
- `memo` theo object `schema`; schema quá lớn hoặc quá sâu bị từ chối trước đó bởi `validateUiJson`.
