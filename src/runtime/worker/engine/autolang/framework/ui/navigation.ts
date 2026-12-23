import { defineAutolangModule, joinParts, specNatives } from "../define";

export const UI_NAVIGATION = defineAutolangModule({
  id: "ui/navigation",
  category: "ui",
  autoImport: false,
  description: "Tabs, Tab, Sidebar, NavigationRail, BottomNavigation, AppBar, MenuBar, SegmentedControl, Breadcrumb, Pagination, Stepper",
  deps: ["app/core", "os/core"],
  source: joinParts(
    specNatives("Tab", "__ui_tabs", "__ui_tab_matched"),
    `@native("__ui_nav_item")
fun __ui_nav_item(id: String, label: String, icon: String, badge: String, group: String, disabled: Int): String

@native("__ui_sidebar")
fun __ui_sidebar(id: String, title: String, subtitle: String, selected: String, items: String[], collapsed: Int, footer: String, modifier: String): String

@native("__ui_nav_rail")
fun __ui_nav_rail(id: String, selected: String, items: String[], modifier: String): String

@native("__ui_bottom_nav")
fun __ui_bottom_nav(id: String, selected: String, items: String[], modifier: String): String

@native("__ui_appbar")
fun __ui_appbar(title: String, subtitle: String, backId: String, menuId: String, actions: String[], modifier: String): String

@native("__ui_menu_def")
fun __ui_menu_def(id: String, label: String, items: String[]): String

@native("__ui_menubar")
fun __ui_menubar(id: String, menus: String[], modifier: String): String

@native("__ui_segmented")
fun __ui_segmented(id: String, options: String[], value: String, modifier: String): String

@native("__ui_breadcrumb_item")
fun __ui_breadcrumb_item(id: String, label: String): String

@native("__ui_breadcrumb")
fun __ui_breadcrumb(id: String, items: String[], modifier: String): String

@native("__ui_pagination")
fun __ui_pagination(id: String, page: Int, totalPages: Int, pageSize: Int, totalItems: Int, modifier: String): String

@native("__ui_step_item")
fun __ui_step_item(id: String, label: String, description: String): String

@native("__ui_stepper")
fun __ui_stepper(id: String, steps: String[], activeStep: Int, modifier: String): String

fun Tabs(
    tabs: String[],
    active: String,
    content: Widget,
    closable: Bool = false,
    modifier: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    onClose: (String) -> Void = __os_noop_str,
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        val ev = OsUi.event()
        if (ev.type == "click") {
            if (ev.nodeId == wid + ":close") {
                __os_event_handled = 1
                onClose(ev.value + "")
                OsUi.__setSkipAlloc(1)
            } else {
                val matchedTab = __ui_tab_matched(tabs, ev.nodeId + "")
                if (matchedTab != "") {
                    __os_event_handled = 1
                    onSelect(matchedTab)
                    OsUi.__setSkipAlloc(1)
                }
            }
        }
    }
    val closeFlag = if (closable) 1 else 0
    return __ui_tabs(wid, tabs, active, content, modifier, closeFlag)
}

fun NavigationItem(
    id: String,
    label: String,
    icon: String = "",
    badge: String = "",
    group: String = "",
    disabled: Bool = false
): String {
    val disFlag = if (disabled) 1 else 0
    return __ui_nav_item(id, label, icon, badge, group, disFlag)
}

fun Sidebar(
    items: String[],
    selected: String = "",
    title: String = "",
    subtitle: String = "",
    collapsed: Bool = false,
    footer: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val colFlag = if (collapsed) 1 else 0
    return __ui_sidebar(wid, title, subtitle, selected, items, colFlag, footer, modifier)
}

fun NavigationRail(
    items: String[],
    selected: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_nav_rail(wid, selected, items, modifier)
}

fun BottomNavigation(
    items: String[],
    selected: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_bottom_nav(wid, selected, items, modifier)
}

fun AppBar(
    title: String,
    subtitle: String = "",
    actions: String[] = [],
    onBack: (() -> Void)? = null,
    onMenu: (() -> Void)? = null,
    backId: String = "",
    menuId: String = "",
    modifier: String = ""
): Widget {
    val bid = if (onBack != null || backId != "") __os_next_id(backId) else ""
    if (bid != "" && __os_dispatch_active == 1 && OsUi.clicked(bid)) {
        __os_event_handled = 1
        if (onBack != null) { onBack() }
        OsUi.__setSkipAlloc(1)
    }
    val mid = if (onMenu != null || menuId != "") __os_next_id(menuId) else ""
    if (mid != "" && __os_dispatch_active == 1 && OsUi.clicked(mid)) {
        __os_event_handled = 1
        if (onMenu != null) { onMenu() }
        OsUi.__setSkipAlloc(1)
    }
    return __ui_appbar(title, subtitle, bid, mid, actions, modifier)
}

fun MenuDefinition(id: String, label: String, items: String[]): String {
    return __ui_menu_def(id, label, items)
}

fun MenuBar(
    menus: String[],
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_menubar(wid, menus, modifier)
}

fun SegmentedControl(
    options: String[],
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_segmented(wid, options, value, modifier)
}

fun BreadcrumbItem(id: String, label: String): String {
    return __ui_breadcrumb_item(id, label)
}

fun Breadcrumb(
    items: String[],
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_breadcrumb(wid, items, modifier)
}

fun Pagination(
    page: Int,
    totalPages: Int,
    pageSize: Int = 0,
    totalItems: Int = -1,
    onChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_pagination(wid, page, totalPages, pageSize, totalItems, modifier)
}

fun StepItem(id: String, label: String, description: String = ""): String {
    return __ui_step_item(id, label, description)
}

fun Stepper(
    steps: String[],
    activeStep: Int = 0,
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_stepper(wid, steps, activeStep, modifier)
}`,
  ),
});
