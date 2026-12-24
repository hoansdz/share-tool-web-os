import { asNumber, asString, asStringList } from "../../../../api/native-spec";
import { defineAutolangModule, joinParts, specNatives } from "../framework/define";

export const OS_CORE = defineAutolangModule({
  id: "os/core",
  category: "os",
  autoImport: true,
  description: "Dịch vụ lõi: Os, OsUi, OsState, OsWindow, OsApp, Tone, EventInfo, Viewport",
  deps: [],
  services: {
    Os: "Thông báo hệ thống và ghi nhật ký.",
    OsUi: "Điều khiển giao diện, thông báo ngắn và đọc sự kiện tương tác.",
    OsState: "Lưu trạng thái tạm theo phiên chạy của ứng dụng.",
    OsWindow: "Cập nhật tiêu đề cửa sổ và trạng thái chưa lưu.",
    OsApp: "Khởi chạy ứng dụng hoặc mở tệp bằng ứng dụng phù hợp.",
  },
  source: joinParts(
    `enum Tone {
    INFO,
    WARN,
    ERROR
}

enum OsErrorCode {
    NOT_FOUND,
    ACCESS_DENIED,
    ALREADY_EXISTS,
    INVALID_ARGUMENT,
    QUOTA_EXCEEDED,
    TIMEOUT,
    CANCELLED,
    IO_ERROR
}

fun __toneStr(tone: Tone): String {
    return when (tone) {
        Tone.WARN -> "warn"
        Tone.ERROR -> "error"
        else -> "info"
    }
}

class EventInfo(val hasEvent: Bool, val type: String, val nodeId: String, val value: String)

class Viewport(val width: Int, val height: Int)

@no_constructor
class Os {
    @native("__os_oop_notify")
    static fun __notifyRaw(message: String, level: String, durationMs: Int): Void

    static fun notify(message: String, level: Tone = Tone.INFO, durationMs: Int = 0): Void {
        Os.__notifyRaw(message, __toneStr(level), durationMs)
    }

    @native("__os_oop_log")
    static fun log(line: String): Void

    static fun warn(line: String): Void {
        Os.log("[WARN] " + line)
    }

    static fun error(line: String): Void {
        Os.log("[ERROR] " + line)
    }

    static fun debug(line: String): Void {
        Os.log("[DEBUG] " + line)
    }
}

var __os_skip_render: Bool = false

@no_constructor
class OsUi {
    @native("__os_oop_ui_render")
    static fun render(schemaJson: String): Void

    @native("__ui_skip_alloc")
    static fun __setSkipAlloc(enabled: Int): Void

    static fun skipRender(): Void {
        __os_skip_render = true
    }

    @native("__os_oop_ui_reset_widgets")
    static fun __resetWidgets(): Void

    @native("__os_oop_ui_event")
    static fun __eventRaw(): EventInfo

    static fun event(): EventInfo {
        val ev = OsUi.__eventRaw()
        return EventInfo(ev.hasEvent, ev.type + "", ev.nodeId + "", ev.value + "")
    }

    @native("__os_oop_ui_clicked")
    static fun clicked(id: String): Bool

    @native("__os_oop_ui_changed")
    static fun changed(id: String): Bool

    @native("__os_oop_ui_right_clicked")
    static fun rightClicked(id: String): Bool

    @native("__os_oop_ui_resized")
    static fun resized(): Bool

    @native("__os_oop_ui_viewport")
    static fun viewport(): Viewport

    @native("__os_oop_ui_value")
    static fun value(): String
}

@no_constructor
class OsState {
    @native("__os_oop_state_get")
    static fun get(key: String, fallback: String = ""): String

    @native("__os_oop_state_get_or_null")
    static fun getOrNull(key: String): String?

    @native("__os_oop_state_has")
    static fun has(key: String): Bool

    @native("__os_oop_state_keys")
    static fun keys(): String[]

    @native("__os_oop_state_set")
    static fun set(key: String, value: String): Void

    @native("__os_oop_state_remove")
    static fun remove(key: String): Void

    @native("__os_oop_state_clear")
    static fun clear(): Void
}

@no_constructor
class OsWindow {
    @native("__os_oop_window_set_title")
    static fun setTitle(title: String, windowId: String = ""): Void

    @native("__os_oop_window_set_dirty")
    static fun setDirty(dirty: Bool): Void

    @native("__os_oop_window_create")
    static fun create(
        windowId: String,
        title: String = "",
        kind: String = "secondary",
        width: Int = 520,
        height: Int = 420,
        alwaysOnTop: Bool = false
    ): Bool

    @native("__os_oop_window_show")
    static fun show(windowId: String): Void

    @native("__os_oop_window_hide")
    static fun hide(windowId: String): Void

    @native("__os_oop_window_close")
    static fun close(windowId: String): Void

    @native("__os_oop_window_focus")
    static fun focus(windowId: String): Void

    @native("__os_oop_window_render")
    static fun render(windowId: String, schemaJson: String): Void

    @native("__os_oop_window_get_current")
    static fun getCurrent(): String

    @native("__os_oop_window_get_all")
    static fun getAll(): String[]

    @native("__os_oop_window_set_size")
    static fun setSize(windowId: String, width: Int, height: Int): Void

    @native("__os_oop_window_minimize")
    static fun minimize(windowId: String): Void

    @native("__os_oop_window_maximize")
    static fun maximize(windowId: String): Void

    @native("__os_oop_window_restore")
    static fun restore(windowId: String): Void

    @native("__os_oop_window_set_always_on_top")
    static fun setAlwaysOnTop(windowId: String, alwaysOnTop: Bool): Void
}

@no_constructor
class OsApp {
    @native("__os_oop_app_launch_file")
    static fun launchFile(): String

    @native("__os_oop_app_open")
    static fun open(appId: String, filePath: String = ""): Void

    @native("__os_oop_app_open_with")
    static fun openWith(filePath: String, appId: String = ""): Void
}

@native("__os_oop_restore_string_array")
fun __os_oop_restore_string_array(key: String, fallback: String[]): String[]

@native("__os_oop_save_string_array")
fun __os_oop_save_string_array(key: String, value: String[]): Void

@native("__os_oop_restore_int_array")
fun __os_oop_restore_int_array(key: String, fallback: Int[]): Int[]

@native("__os_oop_save_int_array")
fun __os_oop_save_int_array(key: String, value: Int[]): Void

@native("__os_oop_restore_json")
fun __os_oop_restore_json(key: String, fallback: String): String

@native("__os_oop_save_json")
fun __os_oop_save_json(key: String, valueJson: String): Void`,
    specNatives("__os_restore_int", "__os_restore_string", "__os_restore_boolean", "__os_restore_double", "__os_save_int", "__os_save_string", "__os_save_boolean", "__os_save_double"),
  ),
  natives: ({ api, host, pool }) => ({
    // Os
    __os_oop_notify: (message, level, durationMs) => {
      const tone = asString(level || "info");
      if (asNumber(durationMs) > 0) api.ui.toast(asString(message), tone, asNumber(durationMs));
      else api.notify(asString(message), tone);
    },
    __os_oop_log: (line) => api.log(asString(line)),

    // OsUi
    __os_oop_ui_render: (schemaJson) => {
      const raw = asString(schemaJson);
      if (pool && host.ui.renderSchema) {
        const resolved = pool.resolveSchemaObject(raw);
        if (resolved.ok) {
          host.ui.renderSchema(resolved.schema);
          return;
        }
        host.ui.render(resolved.raw);
        return;
      }
      api.ui.render(pool ? pool.resolveSchemaJson(raw) : raw);
    },
    __os_oop_ui_reset_widgets: () => {
      pool?.reset();
    },
    __os_oop_ui_event: () => api.ui.event(),
    __os_oop_ui_clicked: (id) => api.ui.clicked(asString(id)),
    __os_oop_ui_changed: (id) => api.ui.changed(asString(id)),
    __os_oop_ui_right_clicked: (id) => api.ui.rightClicked(asString(id)),
    __os_oop_ui_resized: () => api.ui.resized(),
    __os_oop_ui_viewport: () => api.ui.viewport() ?? { width: 0, height: 0 },
    __os_oop_ui_value: () => api.ui.value(),

    // OsState
    __os_oop_state_get: (key, fallback) => {
      // A stored "" is a real value; only a missing key uses the fallback.
      return api.state.getOrNull(asString(key)) ?? asString(fallback);
    },
    __os_oop_state_get_or_null: (key) => api.state.getOrNull(asString(key)),
    __os_oop_state_has: (key) => api.state.has(asString(key)),
    __os_oop_state_keys: () => api.state.keys(),
    __os_oop_state_set: (key, value) => {
      api.state.set(asString(key), asString(value));
    },
    __os_oop_state_remove: (key) => {
      api.state.remove(asString(key));
    },
    __os_oop_state_clear: () => {
      api.state.clear();
    },

    // OsWindow
    __os_oop_window_set_title: (title, windowId) => {
      api.window.setTitle(asString(title), asString(windowId));
    },
    __os_oop_window_set_dirty: (dirty) => {
      api.window.setDirty(Boolean(dirty));
    },
    __os_oop_window_create: (windowId, title, kind, width, height, alwaysOnTop) =>
      api.window.create(
        asString(windowId),
        asString(title),
        asString(kind) || "secondary",
        asNumber(width) || 520,
        asNumber(height) || 420,
        Boolean(alwaysOnTop),
      ),
    __os_oop_window_show: (windowId) => {
      api.window.show(asString(windowId));
    },
    __os_oop_window_hide: (windowId) => {
      api.window.hide(asString(windowId));
    },
    __os_oop_window_close: (windowId) => {
      api.window.close(asString(windowId));
    },
    __os_oop_window_focus: (windowId) => {
      api.window.focus(asString(windowId));
    },
    __os_oop_window_render: (windowId, schemaJson) => {
      api.window.render(asString(windowId), asString(schemaJson));
    },
    __os_oop_window_get_current: () => api.window.getCurrent(),
    __os_oop_window_get_all: () => api.window.getAll(),
    __os_oop_window_set_size: (windowId, width, height) => {
      api.window.setSize(asString(windowId), asNumber(width), asNumber(height));
    },
    __os_oop_window_minimize: (windowId) => {
      api.window.minimize(asString(windowId));
    },
    __os_oop_window_maximize: (windowId) => {
      api.window.maximize(asString(windowId));
    },
    __os_oop_window_restore: (windowId) => {
      api.window.restore(asString(windowId));
    },
    __os_oop_window_set_always_on_top: (windowId, alwaysOnTop) => {
      api.window.setAlwaysOnTop(asString(windowId), Boolean(alwaysOnTop));
    },

    // OsApp
    __os_oop_app_launch_file: () => api.app.launchFile(),
    __os_oop_app_open: (appId, filePath) => {
      api.app.open(asString(appId), asString(filePath));
    },
    __os_oop_app_open_with: (filePath, appId) => {
      api.app.openWith(asString(filePath), asString(appId));
    },

    // Saveable
    __os_oop_restore_string_array: (key, fallback) => {
      const raw = api.state.get(`save:${asString(key)}`);
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
            return parsed;
          }
        } catch {
          /* fallback to default */
        }
      }
      return asStringList(fallback);
    },
    __os_oop_save_string_array: (key, value) => {
      api.state.set(`save:${asString(key)}`, JSON.stringify(asStringList(value)));
    },
    __os_oop_restore_int_array: (key, fallback) => {
      const raw = api.state.get(`save:${asString(key)}`);
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.every((item) => typeof item === "number" && Number.isSafeInteger(item))) {
            return parsed;
          }
        } catch {
          /* fallback to default */
        }
      }
      return Array.isArray(fallback) ? fallback.map((n) => Math.trunc(asNumber(n))) : [];
    },
    __os_oop_save_int_array: (key, value) => {
      const clean = Array.isArray(value) ? value.map((n) => Math.trunc(asNumber(n))) : [];
      api.state.set(`save:${asString(key)}`, JSON.stringify(clean));
    },
    __os_oop_restore_json: (key, fallback) => {
      const raw = api.state.get(`save:${asString(key)}`);
      return raw !== "" ? raw : asString(fallback);
    },
    __os_oop_save_json: (key, valueJson) => {
      api.state.set(`save:${asString(key)}`, asString(valueJson));
    },
  }),
});
