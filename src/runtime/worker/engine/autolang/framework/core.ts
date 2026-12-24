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
var __os_handlers: Map<String, () -> Void> = Map<String, () -> Void>()
var __os_matchers: Array<() -> Bool> = []
var __os_bound: Bool = false

// __os_dispatch_active: 0 = only draw, 1 = run the callback of the current event while building,
// 2 = keep the callbacks so __os_fire() can call them later (manifest keepAlive).
fun __os_on(type: String, id: String, run: () -> Void) {
    if (__os_dispatch_active == 2) {
        val key = type + ":" + id
        val same = __os_handlers[key]
        if (same == null) {
            __os_handlers[key] = run
        } else {
            // Widgets that share an id all get the event.
            __os_handlers[key] = { ->
                same()
                run()
            }
        }
        return
    }
    val hit = if (type == "click") OsUi.clicked(id) else if (type == "change") OsUi.changed(id) else OsUi.rightClicked(id)
    if (hit) {
        __os_event_handled = 1
        run()
        OsUi.__setSkipAlloc(1)
    }
}

// For widgets whose event does not carry their own id. \`run\` tells whether it took the event.
fun __os_on_match(run: () -> Bool) {
    if (__os_dispatch_active == 2) {
        __os_matchers.add(run)
        return
    }
    if (run()) {
        __os_event_handled = 1
        OsUi.__setSkipAlloc(1)
    }
}

fun __os_bind_start() {
    OsUi.__resetWidgets()
    __os_handlers = Map<String, () -> Void>()
    __os_matchers = []
    __os_bound = true
    __os_widget_seq = 0
    __os_dispatch_active = 2
}

fun __os_fire(type: String, id: String) {
    // A menu click belongs to both the picked MenuItem and the menu around it.
    for (match in __os_matchers) { match() }
    val handler = __os_handlers[type + ":" + id]
    if (handler != null) { handler() }
}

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
