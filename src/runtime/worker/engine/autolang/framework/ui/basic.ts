import { joinParts } from "../../sdk/source-slice";
import { dsBlock, dsEnum, dsFun, osEnum, osFun, sdkNative, uiNative } from "./ui-slice";

export const UI_BASIC_SOURCE = joinParts(
  osEnum("ButtonTone"),
  osFun("__btnToneStr"),
  dsEnum("ButtonSize"),
  dsEnum("Overflow"),
  dsEnum("Cursor"),
  dsFun("__btnSizeStr"),
  dsFun("__overflowStr"),
  dsFun("__cursorStr"),
  dsBlock("class Theme {"),
  sdkNative("__ui_title"),
  sdkNative("__ui_heading"),
  `fun Title(value: String, modifier: String = "", level: Int = 1): Widget {
    if (level >= 2) { return __ui_heading(value, modifier) }
    return __ui_title(value, modifier)
}`,
  sdkNative("Text"),
  sdkNative("Muted"),
  sdkNative("Divider"),
  sdkNative("Spacer"),
  sdkNative("Code"),
  sdkNative("Items"),
  sdkNative("Progress"),
  sdkNative("ProgressPercent"),
  sdkNative("__ui_button"),
  sdkNative("__ui_badge"),
  sdkNative("__ui_stat"),
  sdkNative("__ui_alert"),
  sdkNative("__ui_list_item"),
  uiNative("__ui_button_ext"),
  uiNative("__ui_icon"),
  uiNative("__ui_icon_button"),
  uiNative("__ui_button_group"),
  uiNative("__ui_dropdown_button"),
  uiNative("__ui_split_button"),
  uiNative("__ui_fab"),
  uiNative("__ui_toggle_button"),
  uiNative("__ui_link"),
  uiNative("__ui_chip"),
  uiNative("__ui_action_menu"),
  uiNative("__ui_tooltip"),
  uiNative("__ui_avatar"),
  uiNative("__ui_tag"),
  uiNative("__ui_key_value"),
  uiNative("__ui_description_list"),
  uiNative("__ui_accordion"),
  uiNative("__ui_empty_state"),
  uiNative("__ui_skeleton"),
  uiNative("__ui_spinner"),
  uiNative("__ui_loading_overlay"),
  uiNative("__ui_banner"),
  uiNative("__ui_progress_ring"),
  `fun Button(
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
}`,
  `fun Badge(label: String, tone: Tone = Tone.INFO, modifier: String = ""): Widget {
    return __ui_badge(label, __toneStr(tone), modifier)
}`,
  `fun Stat(label: String, value: String, hint: String = "", tone: Tone = Tone.INFO, modifier: String = ""): Widget {
    return __ui_stat(label, value, hint, __toneStr(tone), modifier)
}`,
  `fun Alert(tone: Tone, title: String, message: String, modifier: String = ""): Widget {
    return __ui_alert(__toneStr(tone), title, message, modifier)
}`,
  `fun ListItem(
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
}`,
  dsFun("Icon"),
  dsFun("IconButton"),
  dsFun("ButtonGroup"),
  dsFun("DropdownButton"),
  dsFun("SplitButton"),
  dsFun("FloatingActionButton"),
  dsFun("ToggleButton"),
  dsFun("Link"),
  dsFun("Chip"),
  dsFun("ActionMenu"),
  dsFun("Tooltip"),
  dsFun("Avatar"),
  dsFun("Tag"),
  dsFun("KeyValue"),
  dsFun("DescriptionList"),
  dsFun("Accordion"),
  dsFun("EmptyState"),
  dsFun("Skeleton"),
  dsFun("Spinner"),
  dsFun("LoadingOverlay"),
  dsFun("Banner"),
  dsFun("ProgressRing"),
);
