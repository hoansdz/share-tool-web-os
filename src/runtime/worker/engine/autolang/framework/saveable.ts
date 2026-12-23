import { joinParts, sliceNative } from "../sdk/source-slice";

export const FRAMEWORK_SAVEABLE_SOURCE = joinParts(
  // Saveable native hooks are registered on os/core; keep shared helper declarations here for readability & doc indexing.
  `typealias Widget = String`,
  `var __os_widget_seq: Int = 0
var __os_dispatch_active: Int = 1
var __os_event_handled: Int = 0`,
  `fun __os_next_id(explicitId: String = ""): String {
    val seq = __os_widget_seq
    __os_widget_seq = seq + 1
    if (explicitId != "") {
        return explicitId
    }
    return "__w_" + seq.toString()
}`,
  `fun __os_noop() {
}`,
  `fun __os_noop_str(v: String) {
}`,
  `fun __os_noop_num(v: Double) {
}`,
  `fun __os_noop_bool(v: Bool) {
}`,
  sliceNative("Render"),
);
