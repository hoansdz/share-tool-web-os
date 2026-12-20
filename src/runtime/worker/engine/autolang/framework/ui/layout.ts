import { joinParts } from "../../sdk/source-slice";
import { dsFun, osEnum, osFun, sdkNative, uiNative } from "./ui-slice";

export const UI_LAYOUT_SOURCE = joinParts(
  osEnum("SplitDirection"),
  osFun("__splitDirStr"),
  sdkNative("Page"),
  sdkNative("Scaffold"),
  sdkNative("Toolbar"),
  sdkNative("StatusBar"),
  sdkNative("Row"),
  sdkNative("RowGap"),
  sdkNative("Column"),
  sdkNative("ColumnGap"),
  sdkNative("Grid"),
  sdkNative("Scroll"),
  sdkNative("Card"),
  sdkNative("CardSub"),
  sdkNative("Panel"),
  sdkNative("Modifier"),
  sdkNative("__ui_collapsible"),
  sdkNative("__ui_split"),
  uiNative("__ui_modifier_ext"),
  uiNative("__ui_statusbar_ext"),
  uiNative("__ui_row_ext"),
  uiNative("__ui_column_ext"),
  uiNative("__ui_card_ext"),
  uiNative("__ui_toolbar_ext"),
  uiNative("__ui_stack"),
  uiNative("__ui_wrap"),
  uiNative("__ui_center"),
  uiNative("__ui_align"),
  uiNative("__ui_box"),
  uiNative("__ui_aspect_ratio"),
  uiNative("__ui_responsive_layout"),
  uiNative("__ui_adaptive_scaffold"),
  uiNative("__ui_resizable_split"),
  uiNative("__ui_section"),
  uiNative("__ui_sticky_header"),
  `fun Collapsible(title: String, children: String[], defaultOpen: Bool = true, subtitle: String = "", modifier: String = ""): Widget {
    val openFlag = if (defaultOpen) 1 else 0
    return __ui_collapsible(title, children, openFlag, subtitle, modifier)
}`,
  `fun Split(first: Widget, second: Widget, ratio: Int = 28, direction: SplitDirection = SplitDirection.HORIZONTAL, height: Int = 460, gap: Int = 8, modifier: String = ""): Widget {
    return __ui_split(first, second, ratio, __splitDirStr(direction), height, gap, modifier)
}`,
  `fun StatusBarEx(
    items: String[],
    right: String[] = [],
    dotColor: String = "",
    modifier: String = ""
): Widget {
    return __ui_statusbar_ext(items, right, dotColor, modifier)
}`,
  `fun RowEx(
    children: String[],
    gap: Int = 8,
    noWrap: Bool = false,
    modifier: String = "",
    clickable: Bool = false,
    onClick: () -> Void = __os_noop,
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    val clickFlag = if (clickable) 1 else 0
    if (clickable && __os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    val nwFlag = if (noWrap) 1 else 0
    return __ui_row_ext(wid, gap, nwFlag, clickFlag, children, modifier)
}`,
  `fun ColumnEx(
    children: String[],
    gap: Int = 10,
    modifier: String = "",
    clickable: Bool = false,
    onClick: () -> Void = __os_noop,
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    val clickFlag = if (clickable) 1 else 0
    if (clickable && __os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_column_ext(wid, gap, clickFlag, children, modifier)
}`,
  `fun CardEx(
    title: String,
    children: String[],
    subtitle: String = "",
    modifier: String = "",
    clickable: Bool = false,
    onClick: () -> Void = __os_noop,
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    val clickFlag = if (clickable) 1 else 0
    if (clickable && __os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_card_ext(wid, title, subtitle, clickFlag, children, modifier)
}`,
  `fun ToolbarEx(
    children: String[],
    gap: Int = 8,
    noWrap: Bool = false,
    modifier: String = ""
): Widget {
    val nwFlag = if (noWrap) 1 else 0
    return __ui_toolbar_ext(gap, nwFlag, children, modifier)
}`,
  dsFun("ModifierEx"),
  dsFun("Stack"),
  dsFun("Wrap"),
  dsFun("Center"),
  dsFun("Align"),
  dsFun("Box"),
  dsFun("Expanded"),
  dsFun("AspectRatio"),
  dsFun("ResponsiveLayout"),
  dsFun("AdaptiveScaffold"),
  dsFun("ResizableSplit"),
  dsFun("Section"),
  dsFun("StickyHeader"),
);
