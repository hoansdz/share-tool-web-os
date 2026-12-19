export const FRAMEWORK_LIFECYCLE_SOURCE = `
class Application {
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

    fun onBuild(): Widget {
        return ""
    }
}
`.trim();
