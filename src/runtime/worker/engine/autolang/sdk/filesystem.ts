import { joinParts, sliceDto, sliceEnum, sliceFun, sliceNative, sliceOsClass } from "./source-slice";

export const OS_FS_SOURCE = joinParts(
  sliceEnum("FilePickerMode"),
  sliceFun("__filePickerModeStr"),
  sliceDto("GrepHit"),
  sliceDto("FileWriteResult"),
  sliceDto("SearchPage"),
  sliceFun("__cloneGrepHits"),
  sliceOsClass("OsFs"),
  sliceOsClass("OsPath"),
  sliceOsClass("OsSearch"),
  sliceNative("__ui_file_picker"),
  `fun FilePicker(
    id: String,
    label: String,
    value: String,
    mode: FilePickerMode = FilePickerMode.FILE,
    startDir: String = "",
    placeholder: String = "",
    height: Int = 320,
    emptyText: String = "",
    modifier: String = "",
    onChange: (String) -> Void = __os_noop_str
): Widget {
    if (__os_dispatch_active == 1 && OsUi.changed(id)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_file_picker(id, label, value, __filePickerModeStr(mode), startDir, placeholder, height, emptyText, modifier)
}`,
);
