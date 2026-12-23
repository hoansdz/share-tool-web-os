import { joinParts } from "../../sdk/source-slice";
import { dsFun, sdkNative, uiNative } from "./ui-slice";

export const UI_OVERLAY_SOURCE = joinParts(
  sdkNative("ContextMenu"),
  sdkNative("OnRightClick"),
  sdkNative("__ui_modal"),
  uiNative("__ui_modal_ext"),
  sdkNative("__ui_menu_item"),
  uiNative("__ui_menu_picked"),
  uiNative("__ui_drawer"),
  uiNative("__ui_popover"),
  uiNative("__ui_bottom_sheet"),
  uiNative("__ui_side_sheet"),
  uiNative("__ui_snackbar"),
  uiNative("__ui_confirm_dialog"),
  `fun Modal(
    title: String,
    open: Bool,
    children: String[],
    modifier: String = "",
    onClose: () -> Void = __os_noop,
    closeId: String = "",
    footer: String[] = [],
    maxWidth: Int = 0,
    maxHeight: String = "",
    scrollable: Bool = true
): Widget {
    val cid = __os_next_id(closeId)
    if (__os_dispatch_active == 1 && OsUi.clicked(cid)) {
        __os_event_handled = 1
        onClose()
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    if (footer.size() == 0 && maxWidth == 0 && maxHeight == "" && scrollable) {
        return __ui_modal(title, cid, openFlag, children, modifier)
    }
    val scrollFlag = if (scrollable) 1 else 0
    return __ui_modal_ext(title, cid, openFlag, children, footer, maxWidth, maxHeight, scrollFlag, modifier)
}`,
  `fun MenuItem(
    label: String,
    danger: Bool = false,
    onSelect: (String) -> Void = __os_noop_str,
    id: String = ""
): Widget {
    val mid = __os_next_id(id)
    if (__os_dispatch_active == 1 && (OsUi.rightClicked(mid) || __ui_menu_picked(mid))) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val dangerFlag = if (danger) 1 else 0
    return __ui_menu_item(mid, label, dangerFlag)
}`,
  dsFun("Drawer"),
  dsFun("Popover"),
  dsFun("BottomSheet"),
  dsFun("SideSheet"),
  dsFun("Snackbar"),
  dsFun("ConfirmDialog"),
);
