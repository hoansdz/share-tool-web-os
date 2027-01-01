# `src/components/ui-renderer/design-system/` — bộ widget WebOS Design System

Tập hợp các thành phần giao diện tin cậy do OS cung cấp cho `SchemaRenderer`, định kiểu qua `src/app/design-system.css`.

## Nội dung

| Tệp | Vai trò |
| --- | --- |
| `NavigationWidgets.tsx` | Điều hướng: `sidebar`, `navigationrail`, `bottomnavigation`, `drawer`, `appbar`, `menubar`, `segmentedcontrol`, `breadcrumb`, `pagination`, `stepper` |
| `LayoutWidgets.tsx` | Bố cục: `stack`, `wrap`, `center`, `align`, `box`, `aspectratio`, `responsivelayout`, `adaptivescaffold`, `resizablesplit`, `section`, `stickyheader` |
| `ActionWidgets.tsx` | Thao tác: `buttongroup`, `dropdownbutton`, `splitbutton`, `fab`, `togglebutton`, `link`, `chip`, `actionmenu`, `tooltip` |
| `FormWidgets.tsx` | Biểu mẫu: `form`, `formfield`, `searchbar`, `autocomplete`, `combobox`, `multiselect`, `taginput`, `colorpicker`, `daterangepicker`, `rating`, `filedropzone`, `richtexteditor` |
| `DataDisplayWidgets.tsx` | Hiển thị dữ liệu: `datagrid`, `calendar`, `weekcalendar`, `agenda`, `timeline`, `kanban`, `avatar`, `tag`, `keyvalue`, `descriptionlist`, `accordion`, `emptystate`, `skeleton`, `virtuallist` |
| `FeedbackWidgets.tsx` | Phản hồi và lớp phủ: `spinner`, `loadingoverlay`, `snackbar`, `popover`, `bottomsheet`, `sidesheet`, `banner`, `confirmdialog`, `progressring` |
| `ChartWidgets.tsx` | Biểu đồ (`line`, `bar`, `pie`, `donut`, `area`, `sparkline`, `gauge`) và `canvas` SVG an toàn |
| `chart-geometry.ts` | Hàm thuần tính trục và vị trí nhãn cho biểu đồ |
| `icons.tsx` | Ánh xạ tên icon (`ICON_MAP`) từ `src/runtime/contracts/icon-names.ts` sang hình SVG |
| `overlay.tsx` | `useDismiss` (đóng khi bấm ngoài/Escape) và `ModalLayer` (hỗ trợ `onEscape`, `onBackdropClick`) dùng chung cho hộp thoại/ngăn kéo; `drawer`, `bottomsheet`, `sidesheet` đóng được khi bấm vùng nền mờ bên ngoài. |
| `types.ts` | Kiểu dữ liệu và ánh xạ kiểu/kích thước dùng chung trong design system |
| `chart-geometry.test.ts` | Kiểm thử hàm tính hình học biểu đồ |

## Kiểm thử

- `src/components/ui-renderer/design-system/chart-geometry.test.ts`
