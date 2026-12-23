import { defineAutolangModule } from "../define";

export const UI_FORMS = defineAutolangModule({
  id: "ui/forms",
  category: "ui",
  autoImport: false,
  description: "DatePicker, TimePicker, NumberInput, PasswordInput, Slider, RadioGroup, Form, FormField, SearchBar, Autocomplete, ComboBox, MultiSelect, TagInput, ColorPicker, DateRangePicker, Rating, FileDropZone, RichTextEditor",
  deps: ["app/core", "os/core"],
  source: `@native("__ui_input_typed")
fun __ui_input_typed(id: String, label: String, value: String, inputType: String, placeholder: String, min: Double, max: Double, step: Double, modifier: String): String

@native("__ui_number_input")
fun __ui_number_input(id: String, label: String, value: Double, placeholder: String, min: Double, max: Double, step: Double, modifier: String): String

@native("__ui_slider")
fun __ui_slider(id: String, label: String, value: Double, min: Double, max: Double, step: Double, modifier: String): String

@native("__ui_radio_group")
fun __ui_radio_group(id: String, label: String, value: String, options: String[], modifier: String): String

@native("__ui_form")
fun __ui_form(children: String[], gap: Int, modifier: String): String

@native("__ui_form_field")
fun __ui_form_field(label: String, child: String, required: Int, helperText: String, error: String, modifier: String): String

@native("__ui_search_bar")
fun __ui_search_bar(id: String, value: String, placeholder: String, debounceMs: Int, clearable: Int, shortcut: String, modifier: String): String

@native("__ui_autocomplete")
fun __ui_autocomplete(id: String, label: String, value: String, options: String[], placeholder: String, error: String, helperText: String, modifier: String): String

@native("__ui_combobox")
fun __ui_combobox(id: String, label: String, value: String, options: String[], placeholder: String, error: String, helperText: String, modifier: String): String

@native("__ui_multi_select")
fun __ui_multi_select(id: String, label: String, values: String[], options: String[], placeholder: String, modifier: String): String

@native("__ui_tag_input")
fun __ui_tag_input(id: String, label: String, tags: String[], placeholder: String, maxTags: Int, modifier: String): String

@native("__ui_color_picker")
fun __ui_color_picker(id: String, label: String, value: String, presets: String[], modifier: String): String

@native("__ui_date_range_picker")
fun __ui_date_range_picker(id: String, label: String, start: String, end: String, modifier: String): String

@native("__ui_rating")
fun __ui_rating(id: String, label: String, value: Double, max: Int, readOnly: Int, modifier: String): String

@native("__ui_file_dropzone")
fun __ui_file_dropzone(id: String, label: String, hint: String, accept: String, multiple: Int, modifier: String): String

@native("__ui_editor_action")
fun __ui_editor_action(label: String, snippet: String, icon: String, tooltip: String): String

@native("__ui_rich_text_editor")
fun __ui_rich_text_editor(id: String, label: String, value: String, placeholder: String, height: Int, extraActions: String[], trailingActions: String[], modifier: String): String

fun DatePicker(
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
}

fun TimePicker(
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
}

fun PasswordInput(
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
}

fun NumberInput(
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
}

fun RadioGroup(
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
}

fun Slider(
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
}

fun Form(children: String[], gap: Int = 12, modifier: String = ""): Widget {
    return __ui_form(children, gap, modifier)
}

fun FormField(
    label: String,
    child: Widget,
    required: Bool = false,
    helperText: String = "",
    error: String = "",
    modifier: String = ""
): Widget {
    val reqFlag = if (required) 1 else 0
    return __ui_form_field(label, child, reqFlag, helperText, error, modifier)
}

fun SearchBar(
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "Tìm kiếm...",
    debounceMs: Int = 150,
    clearable: Bool = true,
    modifier: String = "",
    id: String = "",
    shortcut: String = "",
    onShortcut: () -> Void = __os_noop
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.changed(wid)) {
            __os_event_handled = 1
            onChange(OsUi.value())
            OsUi.__setSkipAlloc(1)
        } else if (shortcut != "" && OsUi.clicked(wid + ":shortcut")) {
            __os_event_handled = 1
            onShortcut()
            OsUi.__setSkipAlloc(1)
        }
    }
    val clrFlag = if (clearable) 1 else 0
    return __ui_search_bar(wid, value, placeholder, debounceMs, clrFlag, shortcut, modifier)
}

fun Autocomplete(
    label: String,
    value: String,
    options: String[],
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    error: String = "",
    helperText: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_autocomplete(wid, label, value, options, placeholder, error, helperText, modifier)
}

fun ComboBox(
    label: String,
    value: String,
    options: String[],
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    error: String = "",
    helperText: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_combobox(wid, label, value, options, placeholder, error, helperText, modifier)
}

fun MultiSelect(
    label: String,
    values: String[],
    options: String[],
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
    return __ui_multi_select(wid, label, values, options, placeholder, modifier)
}

fun TagInput(
    label: String,
    tags: String[],
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    maxTags: Int = 0,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_tag_input(wid, label, tags, placeholder, maxTags, modifier)
}

fun ColorPicker(
    label: String,
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    presets: String[] = [],
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_color_picker(wid, label, value, presets, modifier)
}

fun DateRangePicker(
    label: String,
    start: String,
    end: String,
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
    return __ui_date_range_picker(wid, label, start, end, modifier)
}

fun Rating(
    label: String,
    value: Double,
    max: Int = 5,
    readOnly: Bool = false,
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
    val roFlag = if (readOnly) 1 else 0
    return __ui_rating(wid, label, value, max, roFlag, modifier)
}

fun FileDropZone(
    label: String = "Kéo thả tệp vào đây",
    hint: String = "",
    accept: String = "",
    multiple: Bool = false,
    onDrop: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onDrop(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val mulFlag = if (multiple) 1 else 0
    return __ui_file_dropzone(wid, label, hint, accept, mulFlag, modifier)
}

fun EditorAction(
    label: String,
    snippet: String,
    icon: String = "",
    tooltip: String = ""
): String {
    return __ui_editor_action(label, snippet, icon, tooltip)
}

fun RichTextEditor(
    label: String,
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    height: Int = 220,
    modifier: String = "",
    id: String = "",
    extraActions: String[] = [],
    trailingActions: String[] = []
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_rich_text_editor(wid, label, value, placeholder, height, extraActions, trailingActions, modifier)
}`,
});
