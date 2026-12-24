import { defineAutolangModule, joinParts, specNatives } from "./define";

export const APP_CORE = defineAutolangModule({
  id: "app/core",
  category: "app",
  autoImport: true,
  description: "Lớp Application, Widget, vòng đời, callback và rememberSaveable",
  deps: ["os/core", "os/async"],
  source: joinParts(
    `typealias Widget = String

var __os_widget_seq: Int = 0
var __os_dispatch_active: Int = 1
var __os_event_handled: Int = 0

fun __os_next_id(explicitId: String = ""): String {
    val seq = __os_widget_seq
    __os_widget_seq = seq + 1
    if (explicitId != "") {
        return explicitId
    }
    return "__w_" + seq.toString()
}

fun __os_noop() {
}

fun __os_noop_str(v: String) {
}

fun __os_noop_num(v: Double) {
}

fun __os_noop_bool(v: Bool) {
}`,
    specNatives("Render"),
    `class Application {
    fun onCreate() {
    }

    fun onOpenFile(path: String) {
    }

    fun onFocus() {
    }

    fun onBlur() {
    }

    fun onFileChanged(path: String) {
    }

    fun onClose() {
    }

    fun onEvent(eventType: String, nodeId: String, value: String) {
    }

    fun onResize(width: Int, height: Int) {
    }

    fun onTimer(id: String) {
    }

    fun onShortcut(id: String) {
    }

    fun onThemeChanged() {
    }

    fun onAppResult(id: String, result: String) {
    }

    fun onDialogResult(id: String, result: String) {
    }

    fun onAsyncResult(id: String, result: AsyncResult) {
    }

    fun onBuild(): Widget {
        return ""
    }
}`,
  ),
});
