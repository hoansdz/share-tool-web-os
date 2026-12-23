import { joinParts } from "../../sdk/source-slice";
import { dsFun, uiNative } from "./ui-slice";

export const UI_FORMS_SOURCE = joinParts(
  uiNative("__ui_input_typed"),
  uiNative("__ui_number_input"),
  uiNative("__ui_slider"),
  uiNative("__ui_radio_group"),
  uiNative("__ui_form"),
  uiNative("__ui_form_field"),
  uiNative("__ui_search_bar"),
  uiNative("__ui_autocomplete"),
  uiNative("__ui_combobox"),
  uiNative("__ui_multi_select"),
  uiNative("__ui_tag_input"),
  uiNative("__ui_color_picker"),
  uiNative("__ui_date_range_picker"),
  uiNative("__ui_rating"),
  uiNative("__ui_file_dropzone"),
  uiNative("__ui_editor_action"),
  uiNative("__ui_rich_text_editor"),
  `fun DatePicker(
    label: String,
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
    return __ui_input_typed(wid, label, value, "date", "", 0.0, 0.0, 1.0, modifier)
}`,
  `fun TimePicker(
    label: String,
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
    return __ui_input_typed(wid, label, value, "time", "", 0.0, 0.0, 1.0, modifier)
}`,
  `fun PasswordInput(
    label: String,
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_input_typed(wid, label, value, "password", placeholder, 0.0, 0.0, 1.0, modifier)
}`,
  `fun NumberInput(
    label: String,
    value: Double?,
    onChange: (Double) -> Void = __os_noop_num,
    min: Double = 0.0,
    max: Double = 0.0,
    step: Double = 1.0,
    placeholder: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        // The browser sends "" while the text is not a number yet.
        val raw = OsUi.value()
        if (raw != "") { onChange(raw.toDouble()) }
        OsUi.__setSkipAlloc(1)
    }
    if (value == null) {
        return __ui_input_typed(wid, label, "", "number", placeholder, min, max, step, modifier)
    }
    return __ui_number_input(wid, label, value, placeholder, min, max, step, modifier)
}`,
  `fun RadioGroup(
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
    return __ui_radio_group(wid, label, value, options, modifier)
}`,
  `fun Slider(
    label: String,
    value: Double,
    min: Double = 0.0,
    max: Double = 100.0,
    step: Double = 1.0,
    onChange: (Double) -> Void = __os_noop_num,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value().toDouble())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_slider(wid, label, value, min, max, step, modifier)
}`,
  dsFun("Form"),
  dsFun("FormField"),
  dsFun("SearchBar"),
  dsFun("Autocomplete"),
  dsFun("ComboBox"),
  dsFun("MultiSelect"),
  dsFun("TagInput"),
  dsFun("ColorPicker"),
  dsFun("DateRangePicker"),
  dsFun("Rating"),
  dsFun("FileDropZone"),
  dsFun("EditorAction"),
  dsFun("RichTextEditor"),
);
