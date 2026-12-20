import { joinParts } from "../../sdk/source-slice";
import { sdkNative, uiNative } from "./ui-slice";

export const UI_INPUT_SOURCE = joinParts(
  sdkNative("__ui_input"),
  sdkNative("__ui_textarea"),
  sdkNative("__ui_select"),
  sdkNative("__ui_checkbox"),
  uiNative("__ui_input_ext"),
  uiNative("__ui_textarea_ext"),
  uiNative("__ui_switch"),
  `fun Input(
    label: String,
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    modifier: String = "",
    id: String = "",
    required: Bool = false,
    disabled: Bool = false,
    error: String = "",
    helperText: String = "",
    maxLength: Int = 0,
    prefixIcon: String = "",
    suffixIcon: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    if (!required && !disabled && error == "" && helperText == "" && maxLength == 0 && prefixIcon == "" && suffixIcon == "") {
        return __ui_input(wid, label, value, placeholder, modifier)
    }
    val reqFlag = if (required) 1 else 0
    val disFlag = if (disabled) 1 else 0
    return __ui_input_ext(wid, label, value, placeholder, reqFlag, disFlag, error, helperText, maxLength, prefixIcon, suffixIcon, modifier)
}`,
  `fun TextArea(
    label: String,
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    rows: Int = 8,
    placeholder: String = "",
    modifier: String = "",
    id: String = "",
    error: String = "",
    helperText: String = "",
    disabled: Bool = false,
    readOnly: Bool = false,
    monospace: Bool = false,
    dark: Bool = false
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    if (error == "" && helperText == "" && !disabled && !readOnly && !monospace && !dark) {
        return __ui_textarea(wid, label, value, rows, placeholder, modifier)
    }
    val disFlag = if (disabled) 1 else 0
    val roFlag = if (readOnly) 1 else 0
    val monoFlag = if (monospace) 1 else 0
    val darkFlag = if (dark) 1 else 0
    return __ui_textarea_ext(wid, label, value, rows, placeholder, error, helperText, disFlag, roFlag, monoFlag, darkFlag, modifier)
}`,
  `fun Select(
    label: String,
    value: String,
    options: String[],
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
    return __ui_select(wid, label, value, options, modifier)
}`,
  `fun Checkbox(
    label: String,
    checked: Bool,
    onChange: (Bool) -> Void = __os_noop_bool,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value() == "1")
        OsUi.__setSkipAlloc(1)
    }
    val checkedFlag = if (checked) 1 else 0
    return __ui_checkbox(wid, label, checkedFlag, modifier)
}`,
  `fun Switch(
    label: String,
    checked: Bool,
    onChange: (Bool) -> Void = __os_noop_bool,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value() == "1")
        OsUi.__setSkipAlloc(1)
    }
    val checkedFlag = if (checked) 1 else 0
    return __ui_switch(wid, label, checkedFlag, modifier)
}`,
);
