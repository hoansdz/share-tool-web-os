import { joinParts } from "../../sdk/source-slice";
import { dsFun, sdkNative, uiNative } from "./ui-slice";

export const UI_NAVIGATION_SOURCE = joinParts(
  sdkNative("Tab"),
  sdkNative("__ui_tabs"),
  sdkNative("__ui_tab_matched"),
  uiNative("__ui_nav_item"),
  uiNative("__ui_sidebar"),
  uiNative("__ui_nav_rail"),
  uiNative("__ui_bottom_nav"),
  uiNative("__ui_appbar"),
  uiNative("__ui_menu_def"),
  uiNative("__ui_menubar"),
  uiNative("__ui_segmented"),
  uiNative("__ui_breadcrumb_item"),
  uiNative("__ui_breadcrumb"),
  uiNative("__ui_pagination"),
  uiNative("__ui_step_item"),
  uiNative("__ui_stepper"),
  `fun Tabs(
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
}`,
  dsFun("NavigationItem"),
  dsFun("Sidebar"),
  dsFun("NavigationRail"),
  dsFun("BottomNavigation"),
  dsFun("AppBar"),
  dsFun("MenuDefinition"),
  dsFun("MenuBar"),
  dsFun("SegmentedControl"),
  dsFun("BreadcrumbItem"),
  dsFun("Breadcrumb"),
  dsFun("Pagination"),
  dsFun("StepItem"),
  dsFun("Stepper"),
);
