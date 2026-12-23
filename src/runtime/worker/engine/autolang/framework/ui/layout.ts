import { joinParts } from "../../sdk/source-slice";
import { dsFun, osEnum, osFun, sdkNative, uiNative } from "./ui-slice";

export const UI_LAYOUT_SOURCE = joinParts(
  osEnum("SplitDirection"),
  osFun("__splitDirStr"),
  sdkNative("Page"),
  sdkNative("Scaffold"),
  sdkNative("Grid"),
  sdkNative("Scroll"),
  sdkNative("Panel"),
  sdkNative("__ui_collapsible"),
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
  `fun Split(
    first: Widget,
    second: Widget,
    ratio: Int = 28,
    direction: SplitDirection = SplitDirection.HORIZONTAL,
    height: Int = 460,
    gap: Int = 8,
    modifier: String = "",
    minFirstWidth: Int = 0,
    maxFirstWidth: Int = 0
): Widget {
    return __ui_resizable_split(first, second, ratio, __splitDirStr(direction), height, gap, minFirstWidth, maxFirstWidth, modifier)
}`,
  `fun StatusBar(items: String[], modifier: String = "", right: String[] = [], dotColor: String = ""): Widget {
    return __ui_statusbar_ext(items, right, dotColor, modifier)
}`,
  `fun Row(
    children: String[],
    gap: Int = 8,
    modifier: String = "",
    noWrap: Bool = false,
    onClick: (() -> Void)? = null,
    id: String = ""
): Widget {
    var wid = id
    var clickFlag = 0
    if (onClick != null) {
        clickFlag = 1
        wid = __os_next_id(id)
        if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
            __os_event_handled = 1
            onClick()
            OsUi.__setSkipAlloc(1)
        }
    }
    val nwFlag = if (noWrap) 1 else 0
    return __ui_row_ext(wid, gap, nwFlag, clickFlag, children, modifier)
}`,
  `fun Column(
    children: String[],
    gap: Int = 10,
    modifier: String = "",
    onClick: (() -> Void)? = null,
    id: String = ""
): Widget {
    var wid = id
    var clickFlag = 0
    if (onClick != null) {
        clickFlag = 1
        wid = __os_next_id(id)
        if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
            __os_event_handled = 1
            onClick()
            OsUi.__setSkipAlloc(1)
        }
    }
    return __ui_column_ext(wid, gap, clickFlag, children, modifier)
}`,
  `fun Card(
    title: String,
    children: String[],
    modifier: String = "",
    subtitle: String = "",
    onClick: (() -> Void)? = null,
    id: String = ""
): Widget {
    var wid = id
    var clickFlag = 0
    if (onClick != null) {
        clickFlag = 1
        wid = __os_next_id(id)
        if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
            __os_event_handled = 1
            onClick()
            OsUi.__setSkipAlloc(1)
        }
    }
    return __ui_card_ext(wid, title, subtitle, clickFlag, children, modifier)
}`,
  `fun Toolbar(children: String[], gap: Int = 6, modifier: String = "", noWrap: Bool = false): Widget {
    val nwFlag = if (noWrap) 1 else 0
    return __ui_toolbar_ext(gap, nwFlag, children, modifier)
}`,
  dsFun("Modifier"),
  dsFun("Stack"),
  dsFun("Wrap"),
  dsFun("Center"),
  dsFun("Align"),
  dsFun("Box"),
  dsFun("Expanded"),
  dsFun("AspectRatio"),
  dsFun("ResponsiveLayout"),
  dsFun("AdaptiveScaffold"),
  dsFun("Section"),
  dsFun("StickyHeader"),
);
