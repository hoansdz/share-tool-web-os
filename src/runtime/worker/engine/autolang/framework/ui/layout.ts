import { defineAutolangModule, joinParts, specNatives } from "../define";

export const UI_LAYOUT = defineAutolangModule({
  id: "ui/layout",
  category: "ui",
  autoImport: true,
  description: "Row, Column, Grid, Card, Panel, Scroll, Scaffold, Toolbar, StatusBar, Modifier, AdaptiveScaffold, Split",
  deps: ["app/core", "ui/basic"],
  source: joinParts(
    `enum SplitDirection {
    HORIZONTAL,
    VERTICAL
}

fun __splitDirStr(dir: SplitDirection): String {
    return when (dir) {
        SplitDirection.VERTICAL -> "vertical"
        else -> "horizontal"
    }
}`,
    specNatives("Page", "Scaffold", "Grid", "Scroll", "Panel", "__ui_collapsible"),
    `@native("__ui_modifier_ext")
fun __ui_modifier_ext(padding: Int, fill: Int, width: Int, rounded: Int, align: String, background: String, color: String, textAlign: String, fontSize: Int, fontWeight: String, height: Int, margin: Int, border: Int, borderColor: String, shadow: Int, opacity: Double, fillMaxWidth: Bool, fillMaxHeight: Bool, aspectRatio: Double, minWidth: Int, maxWidth: Int, minHeight: Int, maxHeight: Int, paddingHorizontal: Int, paddingVertical: Int, overflow: String, cursor: String, visible: Int, disabled: Int, fontFamily: String, noWrap: Int): String

@native("__ui_statusbar_ext")
fun __ui_statusbar_ext(items: String[], rightItems: String[], dotColor: String, modifier: String): String

@native("__ui_row_ext")
fun __ui_row_ext(id: String, gap: Int, noWrap: Int, clickable: Int, children: String[], modifier: String): String

@native("__ui_column_ext")
fun __ui_column_ext(id: String, gap: Int, clickable: Int, children: String[], modifier: String): String

@native("__ui_card_ext")
fun __ui_card_ext(id: String, title: String, subtitle: String, clickable: Int, children: String[], modifier: String): String

@native("__ui_toolbar_ext")
fun __ui_toolbar_ext(gap: Int, noWrap: Int, children: String[], modifier: String): String

@native("__ui_stack")
fun __ui_stack(children: String[], align: String, justify: String, modifier: String): String

@native("__ui_wrap")
fun __ui_wrap(children: String[], gap: Int, align: String, modifier: String): String

@native("__ui_center")
fun __ui_center(children: String[], modifier: String): String

@native("__ui_align")
fun __ui_align(children: String[], align: String, verticalAlign: String, modifier: String): String

@native("__ui_box")
fun __ui_box(children: String[], modifier: String): String

@native("__ui_aspect_ratio")
fun __ui_aspect_ratio(ratio: Double, child: String, modifier: String): String

@native("__ui_responsive_layout")
fun __ui_responsive_layout(desktop: String, tablet: String, mobile: String, modifier: String): String

@native("__ui_adaptive_scaffold")
fun __ui_adaptive_scaffold(id: String, title: String, subtitle: String, navigation: String[], selected: String, body: String, topBar: String, bottomBar: String, actions: String[], sidebarFooter: String[], activeBar: Int, modifier: String): String

@native("__ui_resizable_split")
fun __ui_resizable_split(first: String, second: String, ratio: Int, direction: String, height: Int, gap: Int, minFirstWidth: Int, maxFirstWidth: Int, modifier: String): String

@native("__ui_section")
fun __ui_section(title: String, subtitle: String, children: String[], actions: String[], modifier: String): String

@native("__ui_sticky_header")
fun __ui_sticky_header(children: String[], offset: Int, modifier: String): String

fun Collapsible(title: String, children: String[], defaultOpen: Bool = true, subtitle: String = "", modifier: String = ""): Widget {
    val openFlag = if (defaultOpen) 1 else 0
    return __ui_collapsible(title, children, openFlag, subtitle, modifier)
}

fun Split(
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
}

fun StatusBar(items: String[], modifier: String = "", right: String[] = [], dotColor: String = ""): Widget {
    return __ui_statusbar_ext(items, right, dotColor, modifier)
}

fun Row(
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
}

fun Column(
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
}

fun Card(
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
}

fun Toolbar(children: String[], gap: Int = 6, modifier: String = "", noWrap: Bool = false): Widget {
    val nwFlag = if (noWrap) 1 else 0
    return __ui_toolbar_ext(gap, nwFlag, children, modifier)
}

fun Modifier(
    padding: Int = -1,
    fill: Int = -1,
    width: Int = -1,
    rounded: Int = -1,
    align: String = "",
    background: String = "",
    color: String = "",
    textAlign: String = "",
    fontSize: Int = -1,
    fontWeight: String = "",
    height: Int = -1,
    margin: Int = -1,
    border: Int = -1,
    borderColor: String = "",
    shadow: Int = -1,
    opacity: Double = -1.0,
    fillMaxWidth: Bool = false,
    fillMaxHeight: Bool = false,
    aspectRatio: Double = -1.0,
    minWidth: Int = -1,
    maxWidth: Int = -1,
    minHeight: Int = -1,
    maxHeight: Int = -1,
    paddingHorizontal: Int = -1,
    paddingVertical: Int = -1,
    overflow: Overflow = Overflow.VISIBLE,
    cursor: Cursor = Cursor.DEFAULT,
    visible: Bool = true,
    disabled: Bool = false,
    fontFamily: String = "",
    noWrap: Bool = false
): String {
    val visFlag = if (visible) 1 else 0
    val disFlag = if (disabled) 1 else 0
    val noWrapFlag = if (noWrap) 1 else 0
    return __ui_modifier_ext(
        padding, fill, width, rounded, align, background, color, textAlign,
        fontSize, fontWeight, height, margin, border, borderColor, shadow, opacity,
        fillMaxWidth, fillMaxHeight, aspectRatio,
        minWidth, maxWidth, minHeight, maxHeight, paddingHorizontal, paddingVertical,
        __overflowStr(overflow), __cursorStr(cursor), visFlag, disFlag, fontFamily, noWrapFlag
    )
}

fun Stack(children: String[], align: String = "stretch", justify: String = "start", modifier: String = ""): Widget {
    return __ui_stack(children, align, justify, modifier)
}

fun Wrap(children: String[], gap: Int = 8, align: String = "center", modifier: String = ""): Widget {
    return __ui_wrap(children, gap, align, modifier)
}

fun Center(children: String[], modifier: String = ""): Widget {
    return __ui_center(children, modifier)
}

fun Align(children: String[], align: String = "start", verticalAlign: String = "start", modifier: String = ""): Widget {
    return __ui_align(children, align, verticalAlign, modifier)
}

fun Box(children: String[], modifier: String = ""): Widget {
    return __ui_box(children, modifier)
}

fun Expanded(child: Widget, flex: Int = 1): Widget {
    return __ui_box([child], Modifier(fill = flex))
}

fun AspectRatio(ratio: Double, child: Widget, modifier: String = ""): Widget {
    return __ui_aspect_ratio(ratio, child, modifier)
}

fun ResponsiveLayout(desktop: Widget, tablet: String = "", mobile: String = "", modifier: String = ""): Widget {
    return __ui_responsive_layout(desktop, tablet, mobile, modifier)
}

fun AdaptiveScaffold(
    title: String,
    navigation: String[],
    selected: String,
    body: Widget,
    subtitle: String = "",
    topBar: String = "",
    bottomBar: String = "",
    actions: String[] = [],
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = "",
    sidebarFooter: String[] = [],
    activeBar: Bool = false
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val barFlag = if (activeBar) 1 else 0
    return __ui_adaptive_scaffold(wid, title, subtitle, navigation, selected, body, topBar, bottomBar, actions, sidebarFooter, barFlag, modifier)
}

fun Section(
    title: String,
    children: String[],
    subtitle: String = "",
    actions: String[] = [],
    modifier: String = ""
): Widget {
    return __ui_section(title, subtitle, children, actions, modifier)
}

fun StickyHeader(children: String[], offset: Int = 0, modifier: String = ""): Widget {
    return __ui_sticky_header(children, offset, modifier)
}`,
  ),
});
