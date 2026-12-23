import { defineAutolangModule, joinParts, specNatives } from "../define";

export const UI_OVERLAY = defineAutolangModule({
  id: "ui/overlay",
  category: "ui",
  autoImport: false,
  description: "Modal, ContextMenu, OnRightClick, MenuItem, Drawer, Popover, BottomSheet, SideSheet, Snackbar, ConfirmDialog",
  deps: ["app/core", "os/core"],
  source: joinParts(
    specNatives("ContextMenu", "OnRightClick", "__ui_modal"),
    `@native("__ui_modal_ext")
fun __ui_modal_ext(title: String, closeId: String, open: Int, children: String[], footer: String[], maxWidth: Int, maxHeight: String, scrollable: Int, modifier: String): String`,
    specNatives("__ui_menu_item"),
    `@native("__ui_menu_picked")
fun __ui_menu_picked(id: String): Bool

@native("__ui_drawer")
fun __ui_drawer(title: String, closeId: String, open: Int, side: String, children: String[], modifier: String): String

@native("__ui_popover")
fun __ui_popover(id: String, triggerLabel: String, children: String[], open: Int, notify: Int, modifier: String): String

@native("__ui_bottom_sheet")
fun __ui_bottom_sheet(title: String, closeId: String, open: Int, children: String[], modifier: String): String

@native("__ui_side_sheet")
fun __ui_side_sheet(title: String, closeId: String, open: Int, side: String, width: Int, children: String[], modifier: String): String

@native("__ui_snackbar")
fun __ui_snackbar(id: String, open: Int, message: String, actionLabel: String, tone: String, modifier: String): String

@native("__ui_confirm_dialog")
fun __ui_confirm_dialog(title: String, message: String, open: Int, confirmId: String, cancelId: String, confirmLabel: String, cancelLabel: String, danger: Int, modifier: String): String

fun Modal(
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
}

fun MenuItem(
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
}

fun Drawer(
    open: Bool,
    children: String[],
    title: String = "",
    side: String = "left",
    onClose: () -> Void = __os_noop,
    modifier: String = "",
    closeId: String = ""
): Widget {
    val cid = __os_next_id(closeId)
    if (__os_dispatch_active == 1 && OsUi.clicked(cid)) {
        __os_event_handled = 1
        onClose()
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_drawer(title, cid, openFlag, side, children, modifier)
}

fun Popover(
    triggerLabel: String,
    children: String[],
    open: Bool = false,
    onOpenChange: ((Bool) -> Void)? = null,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (onOpenChange != null && __os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onOpenChange(OsUi.value() == "1")
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    val notifyFlag = if (onOpenChange != null) 1 else 0
    return __ui_popover(wid, triggerLabel, children, openFlag, notifyFlag, modifier)
}

fun BottomSheet(
    open: Bool,
    children: String[],
    title: String = "",
    onClose: () -> Void = __os_noop,
    modifier: String = "",
    closeId: String = ""
): Widget {
    val cid = __os_next_id(closeId)
    if (__os_dispatch_active == 1 && OsUi.clicked(cid)) {
        __os_event_handled = 1
        onClose()
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_bottom_sheet(title, cid, openFlag, children, modifier)
}

fun SideSheet(
    open: Bool,
    children: String[],
    title: String = "",
    side: String = "right",
    width: Int = 360,
    onClose: () -> Void = __os_noop,
    modifier: String = "",
    closeId: String = ""
): Widget {
    val cid = __os_next_id(closeId)
    if (__os_dispatch_active == 1 && OsUi.clicked(cid)) {
        __os_event_handled = 1
        onClose()
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_side_sheet(title, cid, openFlag, side, width, children, modifier)
}

fun Snackbar(
    open: Bool,
    message: String,
    actionLabel: String = "",
    tone: Tone = Tone.INFO,
    onAction: () -> Void = __os_noop,
    onDismiss: () -> Void = __os_noop,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        if (OsUi.value() == "action") { onAction() } else { onDismiss() }
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_snackbar(wid, openFlag, message, actionLabel, __toneStr(tone), modifier)
}

fun ConfirmDialog(
    title: String,
    message: String,
    open: Bool,
    onConfirm: () -> Void = __os_noop,
    onCancel: () -> Void = __os_noop,
    confirmLabel: String = "Xác nhận",
    cancelLabel: String = "Hủy",
    danger: Bool = false,
    confirmId: String = "",
    cancelId: String = "",
    modifier: String = ""
): Widget {
    val cid = __os_next_id(confirmId)
    val xid = __os_next_id(cancelId)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(cid)) {
            __os_event_handled = 1
            onConfirm()
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.clicked(xid)) {
            __os_event_handled = 1
            onCancel()
            OsUi.__setSkipAlloc(1)
        }
    }
    val openFlag = if (open) 1 else 0
    val dangerFlag = if (danger) 1 else 0
    return __ui_confirm_dialog(title, message, openFlag, cid, xid, confirmLabel, cancelLabel, dangerFlag, modifier)
}`,
  ),
});
