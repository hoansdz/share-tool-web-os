import { ICON_NAMES, iconConstant } from "@/runtime/contracts/icon-names";
import { defineAutolangModule, joinParts, specNatives } from "../define";

export const UI_BASIC = defineAutolangModule({
  id: "ui/basic",
  category: "ui",
  autoImport: true,
  description: "Văn bản, nút bấm, biểu tượng, huy hiệu, Stat, Alert, Code, Items, Progress, Divider, Spacer và Action/Feedback cơ bản",
  deps: ["app/core", "os/core"],
  source: joinParts(
    `enum ButtonTone {
    PRIMARY,
    SECONDARY,
    GHOST,
    OUTLINE,
    DANGER,
    SUCCESS,
    LINK
}

fun __btnToneStr(tone: ButtonTone): String {
    return when (tone) {
        ButtonTone.SECONDARY -> "secondary"
        ButtonTone.GHOST -> "ghost"
        ButtonTone.OUTLINE -> "outline"
        ButtonTone.DANGER -> "danger"
        ButtonTone.SUCCESS -> "success"
        ButtonTone.LINK -> "link"
        else -> "primary"
    }
}

enum ButtonSize {
    SM,
    MD,
    LG
}

enum Overflow {
    VISIBLE,
    HIDDEN,
    AUTO,
    SCROLL
}

enum Cursor {
    DEFAULT,
    POINTER,
    TEXT,
    MOVE,
    NOT_ALLOWED
}

fun __btnSizeStr(size: ButtonSize): String {
    return when (size) {
        ButtonSize.SM -> "sm"
        ButtonSize.LG -> "lg"
        else -> "md"
    }
}

fun __overflowStr(ov: Overflow): String {
    return when (ov) {
        Overflow.HIDDEN -> "hidden"
        Overflow.AUTO -> "auto"
        Overflow.SCROLL -> "scroll"
        else -> "visible"
    }
}

fun __cursorStr(cur: Cursor): String {
    return when (cur) {
        Cursor.POINTER -> "pointer"
        Cursor.TEXT -> "text"
        Cursor.MOVE -> "move"
        Cursor.NOT_ALLOWED -> "not-allowed"
        else -> "default"
    }
}

@no_constructor
class Theme {
    static val SURFACE: String = "theme:surface"
    static val BACKGROUND: String = "theme:background"
    static val PRIMARY: String = "theme:primary"
    static val SECONDARY: String = "theme:secondary"
    static val TEXT: String = "theme:text"
    static val TEXT_MUTED: String = "theme:text-muted"
    static val BORDER: String = "theme:border"
    static val DANGER: String = "theme:danger"
    static val SUCCESS: String = "theme:success"
    static val WARNING: String = "theme:warning"
    static val ACCENT: String = "theme:accent"
}`,
    `@no_constructor
class Icons {
${ICON_NAMES.map((name) => `    static val ${iconConstant(name)}: String = "${name}"`).join("\n")}
}`,
    specNatives("__ui_title", "__ui_heading"),
    `fun Title(value: String, modifier: String = "", level: Int = 1): Widget {
    if (level >= 2) { return __ui_heading(value, modifier) }
    return __ui_title(value, modifier)
}`,
    specNatives("Text", "Muted", "Divider", "Spacer", "Code", "Items", "Progress", "ProgressPercent", "__ui_button", "__ui_badge", "__ui_stat", "__ui_alert", "__ui_list_item"),
    `@native("__ui_button_ext")
fun __ui_button_ext(id: String, label: String, tone: String, disabled: Int, loading: Int, icon: String, size: String, modifier: String): String

@native("__ui_icon")
fun __ui_icon(name: String, size: Int, color: String, label: String, modifier: String): String

@native("__ui_icon_button")
fun __ui_icon_button(id: String, icon: String, label: String, tone: String, size: String, disabled: Int, loading: Int, modifier: String): String

@native("__ui_button_group")
fun __ui_button_group(children: String[], attached: Int, gap: Int, modifier: String): String

@native("__ui_dropdown_button")
fun __ui_dropdown_button(id: String, label: String, items: String[], tone: String, icon: String, disabled: Int, modifier: String): String

@native("__ui_split_button")
fun __ui_split_button(id: String, label: String, items: String[], tone: String, disabled: Int, modifier: String): String

@native("__ui_fab")
fun __ui_fab(id: String, icon: String, label: String, position: String, tone: String, modifier: String): String

@native("__ui_toggle_button")
fun __ui_toggle_button(id: String, label: String, pressed: Int, icon: String, disabled: Int, modifier: String): String

@native("__ui_link")
fun __ui_link(id: String, label: String, href: String, external: Int, disabled: Int, modifier: String): String

@native("__ui_chip")
fun __ui_chip(id: String, label: String, selected: Int, removable: Int, tone: String, icon: String, modifier: String): String

@native("__ui_action_menu")
fun __ui_action_menu(id: String, items: String[], label: String, modifier: String): String

@native("__ui_tooltip")
fun __ui_tooltip(text: String, child: String, position: String, modifier: String): String

@native("__ui_avatar")
fun __ui_avatar(name: String, src: String, size: String, status: String, modifier: String): String

@native("__ui_tag")
fun __ui_tag(id: String, label: String, tone: String, removable: Int, modifier: String): String

@native("__ui_key_value")
fun __ui_key_value(label: String, value: String, mono: Int, copyable: Int, modifier: String): String

@native("__ui_description_list")
fun __ui_description_list(itemsJson: String, columns: Int, modifier: String): String

@native("__ui_accordion")
fun __ui_accordion(itemsJson: String, allowMultiple: Int, modifier: String): String

@native("__ui_empty_state")
fun __ui_empty_state(title: String, description: String, actionLabel: String, actionId: String, modifier: String): String

@native("__ui_skeleton")
fun __ui_skeleton(variant: String, lines: Int, height: Int, width: Int, modifier: String): String

@native("__ui_spinner")
fun __ui_spinner(size: String, label: String, modifier: String): String

@native("__ui_loading_overlay")
fun __ui_loading_overlay(open: Int, label: String, child: String, modifier: String): String

@native("__ui_banner")
fun __ui_banner(tone: String, title: String, message: String, dismissId: String, actionLabel: String, actionId: String, modifier: String): String

@native("__ui_progress_ring")
fun __ui_progress_ring(value: Double, size: Int, strokeWidth: Int, label: String, tone: String, modifier: String): String

fun Button(
    label: String,
    onClick: () -> Void = __os_noop,
    tone: ButtonTone = ButtonTone.PRIMARY,
    modifier: String = "",
    id: String = "",
    disabled: Bool = false,
    loading: Bool = false,
    icon: String = "",
    size: ButtonSize = ButtonSize.MD
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    if (!disabled && !loading && icon == "" && size == ButtonSize.MD) {
        return __ui_button(wid, label, __btnToneStr(tone), modifier)
    }
    val disFlag = if (disabled) 1 else 0
    val loadFlag = if (loading) 1 else 0
    return __ui_button_ext(wid, label, __btnToneStr(tone), disFlag, loadFlag, icon, __btnSizeStr(size), modifier)
}

fun Badge(label: String, tone: Tone = Tone.INFO, modifier: String = ""): Widget {
    return __ui_badge(label, __toneStr(tone), modifier)
}

fun Stat(label: String, value: String, hint: String = "", tone: Tone = Tone.INFO, modifier: String = ""): Widget {
    return __ui_stat(label, value, hint, __toneStr(tone), modifier)
}

fun Alert(tone: Tone, title: String, message: String, modifier: String = ""): Widget {
    return __ui_alert(__toneStr(tone), title, message, modifier)
}

fun ListItem(
    title: String,
    subtitle: String = "",
    meta: String = "",
    badge: String = "",
    tone: Tone = Tone.INFO,
    id: String = "",
    onClick: (() -> Void)? = null
): Widget {
    if (onClick == null) {
        return __ui_list_item(title, subtitle, meta, badge, __toneStr(tone), id, "")
    }
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_list_item(title, subtitle, meta, badge, __toneStr(tone), id, wid)
}

fun Icon(name: String, size: Int = 16, color: String = "", label: String = "", modifier: String = ""): Widget {
    return __ui_icon(name, size, color, label, modifier)
}

fun IconButton(
    icon: String,
    label: String,
    onClick: () -> Void = __os_noop,
    tone: ButtonTone = ButtonTone.GHOST,
    size: ButtonSize = ButtonSize.MD,
    disabled: Bool = false,
    loading: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    val disFlag = if (disabled) 1 else 0
    val loadFlag = if (loading) 1 else 0
    return __ui_icon_button(wid, icon, label, __btnToneStr(tone), __btnSizeStr(size), disFlag, loadFlag, modifier)
}

fun ButtonGroup(children: String[], attached: Bool = false, gap: Int = 6, modifier: String = ""): Widget {
    val attFlag = if (attached) 1 else 0
    return __ui_button_group(children, attFlag, gap, modifier)
}

fun DropdownButton(
    label: String,
    items: String[],
    onSelect: (String) -> Void = __os_noop_str,
    tone: ButtonTone = ButtonTone.OUTLINE,
    icon: String = "",
    disabled: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val disFlag = if (disabled) 1 else 0
    return __ui_dropdown_button(wid, label, items, __btnToneStr(tone), icon, disFlag, modifier)
}

fun SplitButton(
    label: String,
    items: String[],
    onClick: () -> Void = __os_noop,
    onSelect: (String) -> Void = __os_noop_str,
    tone: ButtonTone = ButtonTone.PRIMARY,
    disabled: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        val v = OsUi.value()
        if (v == "") { onClick() } else { onSelect(v) }
        OsUi.__setSkipAlloc(1)
    }
    val disFlag = if (disabled) 1 else 0
    return __ui_split_button(wid, label, items, __btnToneStr(tone), disFlag, modifier)
}

fun FloatingActionButton(
    onClick: () -> Void = __os_noop,
    icon: String = "plus",
    label: String = "",
    position: String = "bottom-right",
    tone: ButtonTone = ButtonTone.PRIMARY,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_fab(wid, icon, label, position, __btnToneStr(tone), modifier)
}

fun ToggleButton(
    label: String,
    pressed: Bool,
    onChange: (Bool) -> Void = __os_noop_bool,
    icon: String = "",
    disabled: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value() == "1")
        OsUi.__setSkipAlloc(1)
    }
    val pFlag = if (pressed) 1 else 0
    val dFlag = if (disabled) 1 else 0
    return __ui_toggle_button(wid, label, pFlag, icon, dFlag, modifier)
}

fun Link(
    label: String,
    href: String = "",
    external: Bool = true,
    disabled: Bool = false,
    onClick: () -> Void = __os_noop,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    val extFlag = if (external) 1 else 0
    val disFlag = if (disabled) 1 else 0
    return __ui_link(wid, label, href, extFlag, disFlag, modifier)
}

fun Chip(
    label: String,
    selected: Bool = false,
    removable: Bool = false,
    tone: Tone = Tone.INFO,
    icon: String = "",
    onClick: () -> Void = __os_noop,
    onRemove: () -> Void = __os_noop,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(wid)) {
            __os_event_handled = 1
            onClick()
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.clicked(wid + ":remove")) {
            __os_event_handled = 1
            onRemove()
            OsUi.__setSkipAlloc(1)
        }
    }
    val selFlag = if (selected) 1 else 0
    val remFlag = if (removable) 1 else 0
    return __ui_chip(wid, label, selFlag, remFlag, __toneStr(tone), icon, modifier)
}

fun ActionMenu(
    items: String[],
    onSelect: (String) -> Void = __os_noop_str,
    label: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_action_menu(wid, items, label, modifier)
}

fun Tooltip(text: String, child: Widget, position: String = "top", modifier: String = ""): Widget {
    return __ui_tooltip(text, child, position, modifier)
}

fun Avatar(name: String, src: String = "", size: String = "md", status: String = "", modifier: String = ""): Widget {
    return __ui_avatar(name, src, size, status, modifier)
}

fun Tag(label: String, tone: Tone = Tone.INFO, removable: Bool = false, onRemove: () -> Void = __os_noop, modifier: String = "", id: String = ""): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onRemove()
        OsUi.__setSkipAlloc(1)
    }
    val remFlag = if (removable) 1 else 0
    return __ui_tag(wid, label, __toneStr(tone), remFlag, modifier)
}

fun KeyValue(label: String, value: String, mono: Bool = false, copyable: Bool = false, modifier: String = ""): Widget {
    val mFlag = if (mono) 1 else 0
    val cFlag = if (copyable) 1 else 0
    return __ui_key_value(label, value, mFlag, cFlag, modifier)
}

fun DescriptionList(itemsJson: String, columns: Int = 2, modifier: String = ""): Widget {
    return __ui_description_list(itemsJson, columns, modifier)
}

fun Accordion(itemsJson: String, allowMultiple: Bool = false, modifier: String = ""): Widget {
    val amFlag = if (allowMultiple) 1 else 0
    return __ui_accordion(itemsJson, amFlag, modifier)
}

fun EmptyState(
    title: String,
    description: String = "",
    actionLabel: String = "",
    onAction: () -> Void = __os_noop,
    modifier: String = "",
    actionId: String = ""
): Widget {
    val aid = if (actionLabel != "") __os_next_id(actionId) else ""
    if (aid != "" && __os_dispatch_active == 1 && OsUi.clicked(aid)) {
        __os_event_handled = 1
        onAction()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_empty_state(title, description, actionLabel, aid, modifier)
}

fun Skeleton(variant: String = "text", lines: Int = 3, height: Int = 0, width: Int = 0, modifier: String = ""): Widget {
    return __ui_skeleton(variant, lines, height, width, modifier)
}

fun Spinner(size: String = "md", label: String = "", modifier: String = ""): Widget {
    return __ui_spinner(size, label, modifier)
}

fun LoadingOverlay(open: Bool, label: String = "", child: String = "", modifier: String = ""): Widget {
    val openFlag = if (open) 1 else 0
    return __ui_loading_overlay(openFlag, label, child, modifier)
}

fun Banner(
    tone: Tone,
    message: String,
    title: String = "",
    actionLabel: String = "",
    onAction: () -> Void = __os_noop,
    onDismiss: (() -> Void)? = null,
    dismissId: String = "",
    actionId: String = "",
    modifier: String = ""
): Widget {
    val did = if (onDismiss != null || dismissId != "") __os_next_id(dismissId) else ""
    if (did != "" && __os_dispatch_active == 1 && OsUi.clicked(did)) {
        __os_event_handled = 1
        if (onDismiss != null) { onDismiss() }
        OsUi.__setSkipAlloc(1)
    }
    val aid = if (actionLabel != "") __os_next_id(actionId) else ""
    if (aid != "" && __os_dispatch_active == 1 && OsUi.clicked(aid)) {
        __os_event_handled = 1
        onAction()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_banner(__toneStr(tone), title, message, did, actionLabel, aid, modifier)
}

fun ProgressRing(
    value: Double,
    size: Int = 64,
    strokeWidth: Int = 6,
    label: String = "",
    tone: Tone = Tone.INFO,
    modifier: String = ""
): Widget {
    return __ui_progress_ring(value, size, strokeWidth, label, __toneStr(tone), modifier)
}`,
  ),
});
