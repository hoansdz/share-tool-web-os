import { joinParts } from "../../sdk/source-slice";
import { sdkNative } from "./ui-slice";

export const UI_EDITOR_SOURCE = joinParts(
  sdkNative("Markdown"),
  sdkNative("__ui_code_editor"),
  `fun CodeEditor(
    value: String,
    language: String = "txt",
    onChange: (String) -> Void = __os_noop_str,
    height: Int = 380,
    wrap: Bool = false,
    fontSize: Int = 12,
    readOnly: Bool = false,
    label: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val wrapFlag = if (wrap) 1 else 0
    val readOnlyFlag = if (readOnly) 1 else 0
    return __ui_code_editor(wid, value, language, height, wrapFlag, fontSize, readOnlyFlag, label, modifier)
}`,
);
