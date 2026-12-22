import type { AutolangNativeFunc } from "autolang-compiler";
import type { VirtualDirEntry } from "../contracts/fs";
import type { HostAPI } from "../contracts/host-api";
import { asNumber, asString, asStringList } from "./native-spec";
import { createOsApi } from "./os-api";
import type { WidgetHandlePool } from "./widget-handles";

/**
 * Standardized static `Os*` service API and shared UI/OS enums for Autolang
 * scripts (`@no_constructor` static service classes, immutable DTO value
 * classes, `Bool`, nullable returns, and typed exceptions caught with `try/catch`).
 */
export const AUTOLANG_OS_API_SOURCE = `
enum Tone {
    INFO,
    WARN,
    ERROR
}

enum ButtonTone {
    PRIMARY,
    SECONDARY,
    GHOST,
    OUTLINE,
    DANGER,
    SUCCESS,
    LINK
}

enum SplitDirection {
    HORIZONTAL,
    VERTICAL
}

enum TreeNodeKind {
    FILE,
    DIR
}

enum ImageFit {
    CONTAIN,
    COVER,
    FILL,
    NONE,
    SCALE_DOWN
}

enum FilePickerMode {
    FILE,
    DIR,
    SAVE
}

enum TaskAction {
    NOTIFY,
    WEBHOOK,
    TELEGRAM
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

fun __btnToneStr(tone: ButtonTone): String {
    return when (tone) {
        ButtonTone.SECONDARY -> "secondary"
        ButtonTone.GHOST -> "ghost"
        ButtonTone.OUTLINE -> "outline"
        ButtonTone.DANGER -> "danger"
        ButtonTone.SUCCESS -> "success"
        ButtonTone.LINK -> "link"
        else -> "primary"
    }
}

fun __splitDirStr(dir: SplitDirection): String {
    return when (dir) {
        SplitDirection.VERTICAL -> "vertical"
        else -> "horizontal"
    }
}

fun __treeKindStr(kind: TreeNodeKind): String {
    return when (kind) {
        TreeNodeKind.DIR -> "dir"
        else -> "file"
    }
}

fun __imageFitStr(fit: ImageFit): String {
    return when (fit) {
        ImageFit.COVER -> "cover"
        ImageFit.FILL -> "fill"
        ImageFit.NONE -> "none"
        ImageFit.SCALE_DOWN -> "scale-down"
        else -> "contain"
    }
}

fun __filePickerModeStr(mode: FilePickerMode): String {
    return when (mode) {
        FilePickerMode.DIR -> "dir"
        FilePickerMode.SAVE -> "save"
        else -> "file"
    }
}

fun __taskActionStr(action: TaskAction): String {
    return when (action) {
        TaskAction.WEBHOOK -> "webhook"
        TaskAction.TELEGRAM -> "telegram"
        else -> "notify"
    }
}

class FsEntry(val path: String, val kind: String, val size: Int, val updatedAt: Int)
class GrepHit(val path: String, val line: Int, val text: String)
class TextStats(val lines: Int, val words: Int, val chars: Int, val bytes: Int)
class ReplaceResult(val text: String, val count: Int)
class EventInfo(val hasEvent: Bool, val type: String, val nodeId: String, val value: String)
class Viewport(val width: Int, val height: Int)
class FileWriteResult(val ok: Bool, val path: String, val bytes: Int, val error: String)
class DbPage(val itemsJson: String, val total: Int, val offset: Int, val limit: Int, val hasMore: Bool)
class SearchPage(val itemsJson: String, val total: Int, val offset: Int, val limit: Int, val hasMore: Bool, val truncated: Bool, val skipped: Int)

fun __cloneFsEntries(raw: Array<FsEntry>): Array<FsEntry> {
    var out: Array<FsEntry> = []
    var i: Int = 0
    while (i < raw.size()) {
        val e = raw[i]
        out.add(FsEntry(e.path + "", e.kind + "", e.size, e.updatedAt))
        i = i + 1
    }
    return out
}

fun __cloneGrepHits(raw: Array<GrepHit>): Array<GrepHit> {
    var out: Array<GrepHit> = []
    var i: Int = 0
    while (i < raw.size()) {
        val h = raw[i]
        out.add(GrepHit(h.path + "", h.line, h.text + ""))
        i = i + 1
    }
    return out
}

@no_constructor
class OsFs {
    @native("__os_oop_fs_exists")
    static fun exists(path: String): Bool

    @native("__os_oop_fs_is_file")
    static fun isFile(path: String): Bool

    @native("__os_oop_fs_is_dir")
    static fun isDir(path: String): Bool

    @native("__os_oop_fs_read_text")
    static fun readText(path: String): String

    @native("__os_oop_fs_write_text")
    static fun writeText(path: String, data: String): Void

    @native("__os_oop_fs_remove")
    static fun remove(path: String): Bool

    @native("__os_oop_fs_mkdir")
    static fun mkdir(path: String): Bool

    @native("__os_oop_fs_list")
    static fun list(dir: String = ""): String

    @native("__os_oop_fs_tree_nodes")
    static fun treeNodes(dir: String = ""): String[]

    @native("__os_oop_fs_list_entries")
    static fun __listEntriesRaw(dir: String): Array<FsEntry>

    static fun listEntries(dir: String = ""): Array<FsEntry> {
        return __cloneFsEntries(OsFs.__listEntriesRaw(dir))
    }

    @native("__os_oop_fs_stat")
    static fun stat(path: String): String

    @native("__os_oop_fs_stat_entry")
    static fun __statEntryRaw(path: String): FsEntry?

    static fun statEntry(path: String): FsEntry? {
        val hit = OsFs.__statEntryRaw(path)
        if (hit == null) { return null }
        return FsEntry(hit.path + "", hit.kind + "", hit.size, hit.updatedAt)
    }

    @native("__os_oop_fs_copy")
    static fun copy(src: String, dest: String): Void

    @native("__os_oop_fs_move")
    static fun move(src: String, dest: String): Void

    @native("__os_oop_fs_rename")
    static fun rename(src: String, dest: String): Void

    @native("__os_oop_fs_append_text")
    static fun appendText(path: String, data: String): Void

    @native("__os_oop_fs_write_atomic")
    static fun __writeAtomicRaw(path: String, data: String): FileWriteResult

    static fun writeAtomic(path: String, data: String): FileWriteResult {
        val r = OsFs.__writeAtomicRaw(path, data)
        return FileWriteResult(r.ok, r.path + "", r.bytes, r.error + "")
    }

    @native("__os_oop_fs_walk")
    static fun __walkRaw(dir: String, maxDepth: Int): Array<FsEntry>

    static fun walk(dir: String = "", maxDepth: Int = 4): Array<FsEntry> {
        return __cloneFsEntries(OsFs.__walkRaw(dir, maxDepth))
    }

    @native("__os_oop_fs_find")
    static fun __findRaw(dir: String, query: String): Array<FsEntry>

    static fun find(dir: String = "", query: String = ""): Array<FsEntry> {
        return __cloneFsEntries(OsFs.__findRaw(dir, query))
    }

    @native("__os_oop_fs_grep")
    static fun __grepRaw(dir: String, query: String, caseSensitive: Bool): Array<GrepHit>

    static fun grep(dir: String = "", query: String = "", caseSensitive: Bool = false): Array<GrepHit> {
        return __cloneGrepHits(OsFs.__grepRaw(dir, query, caseSensitive))
    }

    @native("__os_oop_fs_open")
    static fun open(path: String, mode: String): Int

    @native("__os_oop_fs_read")
    static fun read(fd: Int): String

    @native("__os_oop_fs_write")
    static fun write(fd: Int, data: String): Void

    @native("__os_oop_fs_flush")
    static fun flush(fd: Int): Void

    @native("__os_oop_fs_close")
    static fun close(fd: Int): Void
}

@no_constructor
class OsData {
    @native("__os_oop_data_exists")
    static fun exists(path: String): Bool

    @native("__os_oop_data_read_text")
    static fun readText(path: String): String

    @native("__os_oop_data_write_text")
    static fun writeText(path: String, data: String): Void

    @native("__os_oop_data_remove")
    static fun remove(path: String): Bool

    @native("__os_oop_data_mkdir")
    static fun mkdir(path: String): Bool

    @native("__os_oop_data_list")
    static fun list(dir: String = ""): String

    @native("__os_oop_data_list_entries")
    static fun __listEntriesRaw(dir: String): Array<FsEntry>

    static fun listEntries(dir: String = ""): Array<FsEntry> {
        return __cloneFsEntries(OsData.__listEntriesRaw(dir))
    }

    @native("__os_oop_data_stat")
    static fun stat(path: String): String

    @native("__os_oop_data_stat_entry")
    static fun __statEntryRaw(path: String): FsEntry?

    static fun statEntry(path: String): FsEntry? {
        val hit = OsData.__statEntryRaw(path)
        if (hit == null) { return null }
        return FsEntry(hit.path + "", hit.kind + "", hit.size, hit.updatedAt)
    }

    @native("__os_oop_data_clear")
    static fun clear(): Void

    @native("__os_oop_data_usage")
    static fun usage(): Int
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
class OsFormat {
    @native("__os_oop_format_code")
    static fun code(text: String, language: String = "auto"): String

    @native("__os_oop_format_json")
    static fun json(text: String, pretty: Bool = true): String

    @native("__os_oop_format_minify_json")
    static fun minifyJson(text: String): String

    @native("__os_oop_format_detect")
    static fun detect(pathOrLang: String): String

    @native("__os_oop_format_currency")
    static fun currency(amount: Double, code: String = "VND"): String

    @native("__os_oop_format_number")
    static fun number(value: Double, decimals: Int = 0): String

    @native("__os_oop_format_file_size")
    static fun fileSize(bytes: Int): String

    @native("__os_oop_format_percent")
    static fun percent(value: Double, decimals: Int = 1): String
}

@no_constructor
class OsPath {
    @native("__os_oop_path_join")
    static fun join(a: String, b: String): String

    @native("__os_oop_path_dirname")
    static fun dirname(path: String): String

    @native("__os_oop_path_basename")
    static fun basename(path: String): String

    @native("__os_oop_path_ext")
    static fun ext(path: String): String

    @native("__os_oop_path_normalize")
    static fun normalize(path: String): String

    @native("__os_oop_path_relative")
    static fun relative(from: String, to: String): String

    @native("__os_oop_path_without_ext")
    static fun withoutExtension(path: String): String

    @native("__os_oop_path_change_ext")
    static fun changeExtension(path: String, newExt: String): String

    @native("__os_oop_path_equals")
    static fun equals(a: String, b: String): Bool
}

@no_constructor
class OsText {
    @native("__os_oop_text_stats")
    static fun stats(text: String): TextStats

    @native("__os_oop_text_count_chars")
    static fun countCharacters(text: String): Int

    @native("__os_oop_text_truncate")
    static fun truncate(text: String, maxChars: Int, suffix: String = "..."): String

    @native("__os_oop_text_find_count")
    static fun findCount(text: String, query: String, matchCase: Bool = false): Int

    @native("__os_oop_text_replace_all")
    static fun __replaceAllRaw(text: String, search: String, replacement: String, matchCase: Bool): ReplaceResult

    static fun replaceAll(text: String, search: String, replacement: String, matchCase: Bool = false): ReplaceResult {
        val r = OsText.__replaceAllRaw(text, search, replacement, matchCase)
        return ReplaceResult(r.text + "", r.count)
    }

    @native("__os_oop_text_lines")
    static fun lines(text: String): String[]
}

@no_constructor
class OsTime {
    @native("__os_oop_time_now")
    static fun now(): Int

    @native("__os_oop_time_iso")
    static fun iso(): String

    @native("__os_oop_time_local")
    static fun local(): String

    @native("__os_oop_time_add_minutes")
    static fun addMinutes(base: String = "", minutes: Int = 0): String

    @native("__os_oop_time_add_minutes_or_null")
    static fun addMinutesOrNull(base: String = "", minutes: Int = 0): String?

    @native("__os_oop_time_diff_minutes")
    static fun diffMinutes(target: String): Int

    @native("__os_oop_time_diff_minutes_or_null")
    static fun diffMinutesOrNull(target: String): Int?

    @native("__os_oop_time_add_days")
    static fun addDays(base: String = "", days: Int = 0): String

    @native("__os_oop_time_diff_days")
    static fun diffDays(target: String): Int

    @native("__os_oop_time_timezone")
    static fun timezone(): String

    @native("__os_oop_time_format")
    static fun format(ms: Int, pattern: String = "local"): String

    @native("__os_oop_time_is_valid")
    static fun isValid(dateStr: String): Bool
}

@no_constructor
class OsSchedule {
    @native("__os_oop_schedule_set")
    static fun set(id: String, title: String, atTime: String, repeatMinutes: Int = 0, message: String = ""): Bool

    @native("__os_oop_schedule_enqueue")
    static fun __enqueueRaw(
        id: String,
        title: String,
        atTime: String,
        repeatMinutes: Int,
        message: String,
        actionType: String,
        targetUrl: String,
        payloadJson: String
    ): Bool

    static fun enqueue(
        id: String,
        title: String,
        atTime: String,
        repeatMinutes: Int = 0,
        message: String = "",
        action: TaskAction = TaskAction.NOTIFY,
        targetUrl: String = "",
        payloadJson: String = ""
    ): Bool {
        return OsSchedule.__enqueueRaw(
            id,
            title,
            atTime,
            repeatMinutes,
            message,
            __taskActionStr(action),
            targetUrl,
            payloadJson
        )
    }

    @native("__os_oop_schedule_cancel")
    static fun cancel(id: String): Void

    @native("__os_oop_schedule_run_now")
    static fun runNow(id: String): Bool

    @native("__os_oop_schedule_get")
    static fun get(id: String): String

    @native("__os_oop_schedule_list_json")
    static fun listJson(): String
}

@no_constructor
class OsDb {
    @native("__os_oop_db_put")
    static fun put(collection: String, id: String, valueJson: String): String

    @native("__os_oop_db_get")
    static fun get(collection: String, id: String): String

    @native("__os_oop_db_exists")
    static fun exists(collection: String, id: String): Bool

    @native("__os_oop_db_update")
    static fun update(collection: String, id: String, patchJson: String): String

    @native("__os_oop_db_remove")
    static fun remove(collection: String, id: String): Bool

    @native("__os_oop_db_list")
    static fun list(collection: String, filterJson: String = ""): String

    @native("__os_oop_db_query")
    static fun query(
        collection: String,
        filterJson: String = "",
        sortBy: String = "id",
        sortDir: String = "asc",
        offset: Int = 0,
        limit: Int = 50
    ): String

    @native("__os_oop_db_count")
    static fun count(collection: String): Int

    @native("__os_oop_db_clear")
    static fun clear(collection: String): Int
}

@no_constructor
class OsNet {
    @native("__os_oop_net_fetch")
    static fun fetch(requestJson: String): String

    @native("__os_oop_net_get")
    static fun get(url: String): String

    @native("__os_oop_net_post")
    static fun post(url: String, body: String = ""): String

    @native("__os_oop_net_put")
    static fun put(url: String, body: String = ""): String

    @native("__os_oop_net_patch")
    static fun patch(url: String, body: String = ""): String

    @native("__os_oop_net_del")
    static fun del(url: String): String
}

@no_constructor
class OsEnv {
    @native("__os_oop_env_profile")
    static fun profile(): String

    @native("__os_oop_env_sdk_version")
    static fun sdkVersion(): Int

    @native("__os_oop_env_locale")
    static fun locale(): String

    @native("__os_oop_env_timezone")
    static fun timezone(): String

    @native("__os_oop_env_has_capability")
    static fun hasCapability(name: String): Bool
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
class OsDialog {
    @native("__os_oop_dialog_open_file")
    static fun openFile(requestId: String = "dialog.open", startDir: String = "", title: String = ""): Void

    @native("__os_oop_dialog_save_file")
    static fun saveFile(requestId: String = "dialog.save", initialPath: String = "", startDir: String = "", title: String = ""): Void

    @native("__os_oop_dialog_select_folder")
    static fun selectFolder(requestId: String = "dialog.folder", startDir: String = "", title: String = ""): Void

    @native("__os_oop_dialog_confirm")
    static fun confirm(
        requestId: String = "dialog.confirm",
        title: String = "Xác nhận",
        message: String = "",
        confirmLabel: String = "Xác nhận",
        cancelLabel: String = "Hủy",
        danger: Bool = false
    ): Void

    @native("__os_oop_dialog_responded")
    static fun responded(requestId: String): Bool

    @native("__os_oop_dialog_result")
    static fun result(requestId: String): String

    @native("__os_oop_dialog_confirmed")
    static fun confirmed(requestId: String): Bool
}

@no_constructor
class OsSearch {
    @native("__os_oop_search_find_in_files")
    static fun __findInFilesRaw(query: String, dir: String, caseSensitive: Bool): Array<GrepHit>

    static fun findInFiles(query: String, dir: String = "", caseSensitive: Bool = false): Array<GrepHit> {
        return __cloneGrepHits(OsSearch.__findInFilesRaw(query, dir, caseSensitive))
    }

    @native("__os_oop_search_find_files")
    static fun __findFilesRaw(query: String, dir: String): Array<FsEntry>

    static fun findFiles(query: String, dir: String = ""): Array<FsEntry> {
        return __cloneFsEntries(OsSearch.__findFilesRaw(query, dir))
    }

    @native("__os_oop_search_find_paged")
    static fun __findPagedRaw(query: String, dir: String, offset: Int, limit: Int): SearchPage

    static fun findPaged(query: String, dir: String = "", offset: Int = 0, limit: Int = 50): SearchPage {
        val p = OsSearch.__findPagedRaw(query, dir, offset, limit)
        return SearchPage(p.itemsJson + "", p.total, p.offset, p.limit, p.hasMore, p.truncated, p.skipped)
    }

    @native("__os_oop_search_grep_paged")
    static fun __grepPagedRaw(query: String, dir: String, caseSensitive: Bool, offset: Int, limit: Int): SearchPage

    static fun grepPaged(query: String, dir: String = "", caseSensitive: Bool = false, offset: Int = 0, limit: Int = 50): SearchPage {
        val p = OsSearch.__grepPagedRaw(query, dir, caseSensitive, offset, limit)
        return SearchPage(p.itemsJson + "", p.total, p.offset, p.limit, p.hasMore, p.truncated, p.skipped)
    }
}

@no_constructor
class OsEditor {
    @native("__os_oop_editor_format")
    static fun format(text: String, language: String = "auto"): String

    @native("__os_oop_editor_highlight")
    static fun highlight(text: String, language: String = "auto"): String

    @native("__os_oop_editor_highlight_range")
    static fun highlightRange(text: String, language: String = "auto", startLine: Int = 1, maxLines: Int = 500): String

    @native("__os_oop_editor_detect")
    static fun detect(pathOrLang: String): String
}

@no_constructor
class OsAuth {
    @native("__os_oop_auth_user_id")
    static fun userId(): String

    @native("__os_oop_auth_can")
    static fun can(key: String): Bool
}

@no_constructor
class OsClipboard {
    @native("__os_oop_clipboard_get")
    static fun get(): String

    @native("__os_oop_clipboard_set")
    static fun set(text: String): Void

    @native("__os_oop_clipboard_clear")
    static fun clear(): Void

    @native("__os_oop_clipboard_has_text")
    static fun hasText(): Bool
}

@no_constructor
class OsTimer {
    @native("__os_oop_timer_set_timeout")
    static fun setTimeout(id: String, delayMs: Int): Bool

    @native("__os_oop_timer_set_interval")
    static fun setInterval(id: String, intervalMs: Int): Bool

    @native("__os_oop_timer_cancel")
    static fun cancel(id: String): Void

    @native("__os_oop_timer_cancel_all")
    static fun cancelAll(): Void
}

@no_constructor
class OsPreferences {
    @native("__os_oop_prefs_set_string")
    static fun setString(key: String, value: String): Void

    @native("__os_oop_prefs_get_string")
    static fun getString(key: String, fallback: String = ""): String

    @native("__os_oop_prefs_set_int")
    static fun setInt(key: String, value: Int): Void

    @native("__os_oop_prefs_get_int")
    static fun getInt(key: String, fallback: Int = 0): Int

    @native("__os_oop_prefs_set_bool")
    static fun setBool(key: String, value: Bool): Void

    @native("__os_oop_prefs_get_bool")
    static fun getBool(key: String, fallback: Bool = false): Bool

    @native("__os_oop_prefs_has")
    static fun has(key: String): Bool

    @native("__os_oop_prefs_remove")
    static fun remove(key: String): Void

    @native("__os_oop_prefs_clear")
    static fun clear(): Void
}

@no_constructor
class OsKeyboard {
    @native("__os_oop_keyboard_register")
    static fun register(id: String, shortcut: String): Void

    @native("__os_oop_keyboard_unregister")
    static fun unregister(id: String): Void

    @native("__os_oop_keyboard_clear")
    static fun clear(): Void

    @native("__os_oop_keyboard_list_json")
    static fun listJson(): String
}

@no_constructor
class OsTheme {
    @native("__os_oop_theme_is_dark")
    static fun isDark(): Bool

    @native("__os_oop_theme_mode")
    static fun mode(): String

    @native("__os_oop_theme_primary")
    static fun primary(): String

    @native("__os_oop_theme_background")
    static fun background(): String

    @native("__os_oop_theme_foreground")
    static fun foreground(): String

    @native("__os_oop_theme_accent")
    static fun accent(): String
}

@no_constructor
class OsUi {
    @native("__os_oop_ui_render")
    static fun render(schemaJson: String): Void

    @native("__ui_skip_alloc")
    static fun __setSkipAlloc(enabled: Int): Void

    @native("__os_oop_ui_toast")
    static fun __toastRaw(message: String, level: String, durationMs: Int): Void

    static fun toast(message: String, level: Tone = Tone.INFO, durationMs: Int = 0): Void {
        OsUi.__toastRaw(message, __toneStr(level), durationMs)
    }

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
class Os {
    @native("__os_oop_notify")
    static fun __notifyRaw(message: String, level: String): Void

    static fun notify(message: String, level: Tone = Tone.INFO): Void {
        Os.__notifyRaw(message, __toneStr(level))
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
fun __os_oop_save_json(key: String, valueJson: String): Void

@native("__ui_input_typed")
fun __ui_input_typed(id: String, label: String, value: String, inputType: String, placeholder: String, min: Double, max: Double, step: Double, modifier: String): String

@native("__ui_switch")
fun __ui_switch(id: String, label: String, checked: Int, modifier: String): String

@native("__ui_slider")
fun __ui_slider(id: String, label: String, value: Double, min: Double, max: Double, step: Double, modifier: String): String

@native("__ui_radio_group")
fun __ui_radio_group(id: String, label: String, value: String, options: String[], modifier: String): String

@native("__ui_button_ext")
fun __ui_button_ext(id: String, label: String, tone: String, disabled: Int, loading: Int, icon: String, size: String, modifier: String): String

@native("__ui_input_ext")
fun __ui_input_ext(id: String, label: String, value: String, placeholder: String, required: Int, disabled: Int, error: String, helperText: String, maxLength: Int, prefixIcon: String, suffixIcon: String, modifier: String): String

@native("__ui_modifier_ext")
fun __ui_modifier_ext(minWidth: Int, maxWidth: Int, minHeight: Int, maxHeight: Int, paddingHorizontal: Int, paddingVertical: Int, radius: Int, overflow: String, cursor: String, visible: Int, disabled: Int, background: String, color: String, border: Int, borderColor: String, padding: Int, fill: Int, fillMaxWidth: Bool, fillMaxHeight: Bool, height: Int, width: Int, fontSize: Int, fontWeight: String, textAlign: String, fontFamily: String, noWrap: Int): String

@native("__ui_modal_ext")
fun __ui_modal_ext(title: String, closeId: String, open: Int, children: String[], footer: String[], maxWidth: Int, maxHeight: String, scrollable: Int, modifier: String): String

@native("__ui_textarea_ext")
fun __ui_textarea_ext(id: String, label: String, value: String, rows: Int, placeholder: String, error: String, helperText: String, disabled: Int, readOnly: Int, monospace: Int, dark: Int, modifier: String): String

@native("__ui_statusbar_ext")
fun __ui_statusbar_ext(items: String[], rightItems: String[], dotColor: String, modifier: String): String

@native("__ui_row_ext")
fun __ui_row_ext(id: String, gap: Int, noWrap: Int, clickable: Int, children: String[], modifier: String): String

@native("__ui_column_ext")
fun __ui_column_ext(id: String, gap: Int, clickable: Int, children: String[], modifier: String): String

@native("__ui_card_ext")
fun __ui_card_ext(id: String, title: String, subtitle: String, clickable: Int, children: String[], modifier: String): String

@native("__ui_toolbar_ext")
fun __ui_toolbar_ext(gap: Int, noWrap: Int, children: String[], modifier: String): String

@native("__ui_editor_action")
fun __ui_editor_action(label: String, snippet: String, icon: String, tooltip: String): String

@native("__ui_nav_item")
fun __ui_nav_item(id: String, label: String, icon: String, badge: String, group: String, disabled: Int): String

@native("__ui_sidebar")
fun __ui_sidebar(id: String, title: String, subtitle: String, selected: String, items: String[], collapsed: Int, footer: String, modifier: String): String

@native("__ui_nav_rail")
fun __ui_nav_rail(id: String, selected: String, items: String[], modifier: String): String

@native("__ui_bottom_nav")
fun __ui_bottom_nav(id: String, selected: String, items: String[], modifier: String): String

@native("__ui_drawer")
fun __ui_drawer(title: String, closeId: String, open: Int, side: String, children: String[], modifier: String): String

@native("__ui_appbar")
fun __ui_appbar(title: String, subtitle: String, backId: String, menuId: String, actions: String[], modifier: String): String

@native("__ui_menu_def")
fun __ui_menu_def(id: String, label: String, items: String[]): String

@native("__ui_menubar")
fun __ui_menubar(id: String, menus: String[], modifier: String): String

@native("__ui_segmented")
fun __ui_segmented(id: String, options: String[], value: String, modifier: String): String

@native("__ui_breadcrumb_item")
fun __ui_breadcrumb_item(id: String, label: String): String

@native("__ui_breadcrumb")
fun __ui_breadcrumb(id: String, items: String[], modifier: String): String

@native("__ui_pagination")
fun __ui_pagination(id: String, page: Int, totalPages: Int, pageSize: Int, totalItems: Int, modifier: String): String

@native("__ui_step_item")
fun __ui_step_item(id: String, label: String, description: String): String

@native("__ui_stepper")
fun __ui_stepper(id: String, steps: String[], activeStep: Int, modifier: String): String

@native("__ui_stack")
fun __ui_stack(children: String[], align: String, justify: String, modifier: String): String

@native("__ui_wrap")
fun __ui_wrap(children: String[], gap: Int, align: String, modifier: String): String

@native("__ui_center")
fun __ui_center(children: String[], modifier: String): String

@native("__ui_align")
fun __ui_align(children: String[], align: String, verticalAlign: String, modifier: String): String

@native("__ui_box")
fun __ui_box(children: String[], modifier: String): String

@native("__ui_aspect_ratio")
fun __ui_aspect_ratio(ratio: Double, child: String, modifier: String): String

@native("__ui_responsive_layout")
fun __ui_responsive_layout(desktop: String, tablet: String, mobile: String, modifier: String): String

@native("__ui_adaptive_scaffold")
fun __ui_adaptive_scaffold(id: String, title: String, subtitle: String, navigation: String[], selected: String, body: String, topBar: String, bottomBar: String, actions: String[], sidebarFooter: String[], activeBar: Int, modifier: String): String

@native("__ui_resizable_split")
fun __ui_resizable_split(first: String, second: String, ratio: Int, direction: String, height: Int, gap: Int, minFirstWidth: Int, maxFirstWidth: Int, modifier: String): String

@native("__ui_section")
fun __ui_section(title: String, subtitle: String, children: String[], actions: String[], modifier: String): String

@native("__ui_sticky_header")
fun __ui_sticky_header(children: String[], offset: Int, modifier: String): String

@native("__ui_icon")
fun __ui_icon(name: String, size: Int, color: String, label: String, modifier: String): String

@native("__ui_icon_button")
fun __ui_icon_button(id: String, icon: String, label: String, tone: String, size: String, disabled: Int, loading: Int, modifier: String): String

@native("__ui_button_group")
fun __ui_button_group(children: String[], attached: Int, gap: Int, modifier: String): String

@native("__ui_dropdown_button")
fun __ui_dropdown_button(id: String, label: String, items: String[], tone: String, icon: String, disabled: Int, modifier: String): String

@native("__ui_split_button")
fun __ui_split_button(id: String, label: String, items: String[], tone: String, disabled: Int, modifier: String): String

@native("__ui_fab")
fun __ui_fab(id: String, icon: String, label: String, position: String, tone: String, modifier: String): String

@native("__ui_toggle_button")
fun __ui_toggle_button(id: String, label: String, pressed: Int, icon: String, disabled: Int, modifier: String): String

@native("__ui_link")
fun __ui_link(id: String, label: String, href: String, external: Int, disabled: Int, modifier: String): String

@native("__ui_chip")
fun __ui_chip(id: String, label: String, selected: Int, removable: Int, tone: String, icon: String, modifier: String): String

@native("__ui_action_menu")
fun __ui_action_menu(id: String, items: String[], label: String, modifier: String): String

@native("__ui_tooltip")
fun __ui_tooltip(text: String, child: String, position: String, modifier: String): String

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

@native("__ui_rich_text_editor")
fun __ui_rich_text_editor(id: String, label: String, value: String, placeholder: String, height: Int, extraActions: String[], trailingActions: String[], modifier: String): String

@native("__ui_datagrid")
fun __ui_datagrid(id: String, caption: String, columnsJson: String, rows: String[], sortable: Int, filterable: Int, editable: Int, pageSize: Int, height: Int, modifier: String): String

@native("__ui_calendar_event")
fun __ui_calendar_event(id: String, title: String, date: String, time: String, endTime: String, tone: String, description: String): String

@native("__ui_calendar")
fun __ui_calendar(id: String, month: String, selectedDate: String, events: String[], showNavigation: Int, modifier: String): String

@native("__ui_week_calendar")
fun __ui_week_calendar(id: String, weekStart: String, selectedDate: String, events: String[], modifier: String): String

@native("__ui_agenda")
fun __ui_agenda(id: String, items: String[], emptyText: String, modifier: String): String

@native("__ui_timeline_item")
fun __ui_timeline_item(title: String, time: String, description: String, tone: String, id: String): String

@native("__ui_timeline")
fun __ui_timeline(items: String[], modifier: String): String

@native("__ui_kanban")
fun __ui_kanban(id: String, columnsJson: String, modifier: String): String

@native("__ui_avatar")
fun __ui_avatar(name: String, src: String, size: String, status: String, modifier: String): String

@native("__ui_tag")
fun __ui_tag(id: String, label: String, tone: String, removable: Int, modifier: String): String

@native("__ui_key_value")
fun __ui_key_value(label: String, value: String, mono: Int, copyable: Int, modifier: String): String

@native("__ui_description_list")
fun __ui_description_list(itemsJson: String, columns: Int, modifier: String): String

@native("__ui_accordion")
fun __ui_accordion(itemsJson: String, allowMultiple: Int, modifier: String): String

@native("__ui_empty_state")
fun __ui_empty_state(title: String, description: String, actionLabel: String, actionId: String, modifier: String): String

@native("__ui_skeleton")
fun __ui_skeleton(variant: String, lines: Int, height: Int, width: Int, modifier: String): String

@native("__ui_virtual_list")
fun __ui_virtual_list(id: String, items: String[], itemHeight: Int, height: Int, emptyText: String, modifier: String): String

@native("__ui_spinner")
fun __ui_spinner(size: String, label: String, modifier: String): String

@native("__ui_loading_overlay")
fun __ui_loading_overlay(open: Int, label: String, child: String, modifier: String): String

@native("__ui_snackbar")
fun __ui_snackbar(id: String, open: Int, message: String, actionLabel: String, tone: String, modifier: String): String

@native("__ui_popover")
fun __ui_popover(id: String, triggerLabel: String, children: String[], open: Int, modifier: String): String

@native("__ui_bottom_sheet")
fun __ui_bottom_sheet(title: String, closeId: String, open: Int, children: String[], modifier: String): String

@native("__ui_side_sheet")
fun __ui_side_sheet(title: String, closeId: String, open: Int, side: String, width: Int, children: String[], modifier: String): String

@native("__ui_banner")
fun __ui_banner(tone: String, title: String, message: String, dismissId: String, actionLabel: String, actionId: String, modifier: String): String

@native("__ui_confirm_dialog")
fun __ui_confirm_dialog(title: String, message: String, open: Int, confirmId: String, cancelId: String, confirmLabel: String, cancelLabel: String, danger: Int, modifier: String): String

@native("__ui_progress_ring")
fun __ui_progress_ring(value: Double, size: Int, strokeWidth: Int, label: String, tone: String, modifier: String): String

@native("__ui_chart")
fun __ui_chart(chartType: String, title: String, seriesJson: String, labels: String[], height: Int, value: Double, max: Double, unit: String, showLegend: Int, modifier: String): String

@native("__ui_canvas")
fun __ui_canvas(width: Int, height: Int, commandsJson: String, modifier: String): String`;

function toFsEntryDto(entry: VirtualDirEntry) {
  return {
    path: String(entry.path ?? ""),
    kind: String(entry.kind ?? "file"),
    size: Number.isFinite(entry.size) ? Math.trunc(entry.size) : 0,
    updatedAt: Number.isFinite(entry.updatedAt) ? Math.trunc(entry.updatedAt) : 0,
  };
}

/**
 * Bind every `@native("__os_oop_*")` static method for Autolang.
 */
export function createAutolangOsMethods(
  host: HostAPI,
  pool?: WidgetHandlePool,
): Record<string, AutolangNativeFunc> {
  const api = createOsApi(host);

  // Build nested nodes on the host. Recursing over native DTO arrays in the
  // Autolang VM can corrupt the serialized widget on populated home volumes.
  function treeNodes(root: string) {
    let remaining = 800;
    function visit(dir: string, depth: number): object[] {
      if (depth > 3 || remaining <= 0) return [];
      const nodes: object[] = [];
      for (const entry of api.fs.listEntries(dir)) {
        if (!remaining || nodes.length >= 200) break;
        const id = entry.path;
        if (!id || id.length > 256) continue;
        const label = id.split("/").pop()?.slice(0, 160);
        if (!label) continue;
        remaining--;
        nodes.push(entry.kind === "dir"
          ? { id, label, kind: "dir", expanded: depth === 0, children: visit(id, depth + 1) }
          : { id, label, kind: "file", badge: (label.includes(".") ? label.split(".").pop() || "txt" : "txt").slice(0, 32) });
      }
      return nodes;
    }
    const built = visit(root, 0);
    return pool ? built.map((node) => pool.alloc(node)) : built.map((node) => JSON.stringify(node));
  }

  return {
    __os_oop_notify: (message, level) => api.notify(asString(message), asString(level || "info")),
    __os_oop_log: (line) => api.log(asString(line)),

    // OsFs
    __os_oop_fs_exists: (path) => api.fs.exists(asString(path)) === 1,
    __os_oop_fs_is_file: (path) => api.fs.statEntry(asString(path))?.kind === "file",
    __os_oop_fs_is_dir: (path) => api.fs.statEntry(asString(path))?.kind === "dir",
    __os_oop_fs_read_text: (path) => api.fs.readText(asString(path)),
    __os_oop_fs_write_text: (path, data) => {
      api.fs.writeText(asString(path), asString(data));
    },
    __os_oop_fs_remove: (path) => api.fs.remove(asString(path)) === 1,
    __os_oop_fs_mkdir: (path) => api.fs.mkdir(asString(path)) === 1,
    __os_oop_fs_list: (dir) => api.fs.list(asString(dir)),
    __os_oop_fs_tree_nodes: dir => treeNodes(asString(dir)),
    __os_oop_fs_list_entries: (dir) => api.fs.listEntries(asString(dir)).map(toFsEntryDto),
    __os_oop_fs_stat: (path) => api.fs.stat(asString(path)),
    __os_oop_fs_stat_entry: (path) => {
      const clean = asString(path);
      const entry = api.fs.statEntry(clean);
      if (!entry) return null;
      return {
        path: String(entry.path ?? clean),
        kind: String(entry.kind ?? "file"),
        size: typeof entry.size === "number" && Number.isFinite(entry.size) ? Math.trunc(entry.size) : 0,
        updatedAt:
          typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
            ? Math.trunc(entry.updatedAt)
            : 0,
      };
    },
    __os_oop_fs_copy: (src, dest) => {
      api.fs.copy(asString(src), asString(dest));
    },
    __os_oop_fs_move: (src, dest) => {
      api.fs.move(asString(src), asString(dest));
    },
    __os_oop_fs_rename: (src, dest) => {
      api.fs.rename(asString(src), asString(dest));
    },
    __os_oop_fs_append_text: (path, data) => {
      api.fs.appendText(asString(path), asString(data));
    },
    __os_oop_fs_write_atomic: (path, data) => {
      const res = api.fs.writeAtomic(asString(path), asString(data));
      return {
        ok: Boolean(res.ok),
        path: String(res.path ?? ""),
        bytes: Math.trunc(res.bytes || 0),
        error: String(res.error ?? ""),
      };
    },
    __os_oop_fs_walk: (dir, maxDepth) => api.fs.walk(asString(dir), asNumber(maxDepth)).map(toFsEntryDto),
    __os_oop_fs_find: (dir, query) => api.fs.find(asString(dir), asString(query)).map(toFsEntryDto),
    __os_oop_fs_grep: (dir, query, caseSensitive) =>
      api.fs.grep(asString(dir), asString(query), Boolean(caseSensitive)).map((hit) => ({
        path: String(hit.path),
        line: Math.trunc(hit.line),
        text: String(hit.text),
      })),
    __os_oop_fs_open: (path, mode) => api.fs.open(asString(path), asString(mode)),
    __os_oop_fs_read: (fd) => api.fs.read(asNumber(fd)),
    __os_oop_fs_write: (fd, data) => {
      api.fs.write(asNumber(fd), asString(data));
    },
    __os_oop_fs_flush: (fd) => {
      api.fs.flush(asNumber(fd));
    },
    __os_oop_fs_close: (fd) => {
      api.fs.close(asNumber(fd));
    },

    // OsData
    __os_oop_data_exists: (path) => api.data.exists(asString(path)) === 1,
    __os_oop_data_read_text: (path) => api.data.readText(asString(path)),
    __os_oop_data_write_text: (path, data) => {
      api.data.writeText(asString(path), asString(data));
    },
    __os_oop_data_remove: (path) => api.data.remove(asString(path)) === 1,
    __os_oop_data_mkdir: (path) => api.data.mkdir(asString(path)) === 1,
    __os_oop_data_list: (dir) => api.data.list(asString(dir)),
    __os_oop_data_list_entries: (dir) => api.data.listEntries(asString(dir)).map(toFsEntryDto),
    __os_oop_data_stat: (path) => api.data.stat(asString(path)),
    __os_oop_data_stat_entry: (path) => {
      const clean = asString(path);
      const entry = api.data.statEntry(clean);
      if (!entry) return null;
      return {
        path: String(entry.path ?? clean),
        kind: String(entry.kind ?? "file"),
        size: typeof entry.size === "number" && Number.isFinite(entry.size) ? Math.trunc(entry.size) : 0,
        updatedAt:
          typeof entry.updatedAt === "number" && Number.isFinite(entry.updatedAt)
            ? Math.trunc(entry.updatedAt)
            : 0,
      };
    },
    __os_oop_data_clear: () => {
      api.data.clear();
    },
    __os_oop_data_usage: () => Math.trunc(api.data.usage()),

    // OsState
    __os_oop_state_get: (key, fallback) => {
      const value = api.state.get(asString(key));
      return value !== "" ? value : asString(fallback);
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

    // OsFormat
    __os_oop_format_code: (text, language) => api.format.code(asString(text), asString(language || "auto")),
    __os_oop_format_json: (text, pretty) => api.format.json(asString(text), Boolean(pretty)),
    __os_oop_format_minify_json: (text) => api.format.minifyJson(asString(text)),
    __os_oop_format_detect: (pathOrLang) => api.format.detect(asString(pathOrLang)),
    __os_oop_format_currency: (amount, code) => api.format.currency(asNumber(amount), asString(code || "VND")),
    __os_oop_format_number: (value, decimals) => api.format.number(asNumber(value), asNumber(decimals)),
    __os_oop_format_file_size: (bytes) => api.format.fileSize(asNumber(bytes)),
    __os_oop_format_percent: (value, decimals) => api.format.percent(asNumber(value), asNumber(decimals)),

    // OsPath
    __os_oop_path_join: (a, b) => api.path.join(asString(a), asString(b)),
    __os_oop_path_dirname: (path) => api.path.dirname(asString(path)),
    __os_oop_path_basename: (path) => api.path.basename(asString(path)),
    __os_oop_path_ext: (path) => api.path.ext(asString(path)),
    __os_oop_path_normalize: (path) => api.path.normalize(asString(path)),
    __os_oop_path_relative: (from, to) => api.path.relative(asString(from), asString(to)),
    __os_oop_path_without_ext: (path) => api.path.withoutExtension(asString(path)),
    __os_oop_path_change_ext: (path, newExt) => api.path.changeExtension(asString(path), asString(newExt)),
    __os_oop_path_equals: (a, b) => api.path.equals(asString(a), asString(b)),

    // OsText
    __os_oop_text_stats: (text) => api.text.stats(asString(text)),
    __os_oop_text_count_chars: (text) => api.text.countCharacters(asString(text)),
    __os_oop_text_truncate: (text, maxChars, suffix) =>
      api.text.truncate(asString(text), asNumber(maxChars), asString(suffix)),
    __os_oop_text_find_count: (text, query, matchCase) =>
      api.text.findAll(asString(text), asString(query), Boolean(matchCase)).length,
    __os_oop_text_replace_all: (text, search, replacement, matchCase) =>
      api.text.replaceAll(asString(text), asString(search), asString(replacement), Boolean(matchCase)),
    __os_oop_text_lines: (text) => api.text.lines(asString(text)),

    // OsTime
    __os_oop_time_now: () => Math.trunc(api.time.now()),
    __os_oop_time_iso: () => api.time.iso(),
    __os_oop_time_local: () => api.time.local(),
    __os_oop_time_add_minutes: (base, minutes) => api.time.addMinutes(asString(base), asNumber(minutes)),
    __os_oop_time_add_minutes_or_null: (base, minutes) => api.time.addMinutesOrNull(asString(base), asNumber(minutes)),
    __os_oop_time_diff_minutes: (target) => api.time.diffMinutes(asString(target)),
    __os_oop_time_diff_minutes_or_null: (target) => api.time.diffMinutesOrNull(asString(target)),
    __os_oop_time_add_days: (base, days) => api.time.addDays(asString(base), asNumber(days)),
    __os_oop_time_diff_days: (target) => api.time.diffDays(asString(target)),
    __os_oop_time_timezone: () => api.time.timezone(),
    __os_oop_time_format: (ms, pattern) => api.time.format(asNumber(ms), asString(pattern || "local")),
    __os_oop_time_is_valid: (dateStr) => api.time.isValid(asString(dateStr)),

    // OsSchedule
    __os_oop_schedule_set: (id, title, atTime, repeatMinutes, message) =>
      api.schedule.set(
        asString(id),
        asString(title),
        asString(atTime),
        asNumber(repeatMinutes),
        asString(message),
      ),
    __os_oop_schedule_enqueue: (id, title, atTime, repeatMinutes, message, actionType, targetUrl, payloadJson) =>
      api.schedule.enqueue(
        asString(id),
        asString(title),
        asString(atTime),
        asNumber(repeatMinutes),
        asString(message),
        asString(actionType) as "notify" | "webhook" | "telegram",
        asString(targetUrl),
        asString(payloadJson),
      ),
    __os_oop_schedule_cancel: (id) => {
      api.schedule.cancel(asString(id));
    },
    __os_oop_schedule_run_now: (id) => api.schedule.runNow(asString(id)),
    __os_oop_schedule_get: (id) => {
      const item = api.schedule.get(asString(id));
      return item ? JSON.stringify(item) : "";
    },
    __os_oop_schedule_list_json: () => api.schedule.listJson(),

    // OsDb
    __os_oop_db_put: (collection, id, valueJson) => {
      const parsed: unknown = JSON.parse(asString(valueJson));
      if (parsed === undefined) throw new Error("Giá trị phải là JSON hợp lệ.");
      return JSON.stringify(api.db.put(asString(collection), asString(id), parsed));
    },
    __os_oop_db_get: (collection, id) => {
      const rec = api.db.get(asString(collection), asString(id));
      return rec ? JSON.stringify(rec) : "";
    },
    __os_oop_db_exists: (collection, id) => api.db.exists(asString(collection), asString(id)),
    __os_oop_db_update: (collection, id, patchJson) => {
      const parsed: unknown = JSON.parse(asString(patchJson));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Dữ liệu cập nhật phải là đối tượng JSON.");
      }
      const updated = api.db.update(asString(collection), asString(id), parsed as Record<string, unknown>);
      return updated ? JSON.stringify(updated) : "";
    },
    __os_oop_db_remove: (collection, id) => api.db.remove(asString(collection), asString(id)),
    __os_oop_db_list: (collection, filterJson) =>
      JSON.stringify(api.db.list(asString(collection), asString(filterJson))),
    __os_oop_db_query: (collection, filterJson, sortBy, sortDir, offset, limit) => {
      const cleanSort = asString(sortBy);
      const safeSortBy =
        cleanSort === "createdAt" || cleanSort === "updatedAt" ? cleanSort : "id";
      const safeSortDir = asString(sortDir) === "desc" ? "desc" : "asc";
      return JSON.stringify(
        api.db.query(asString(collection), {
          filter: asString(filterJson),
          sortBy: safeSortBy,
          sortDir: safeSortDir,
          offset: asNumber(offset),
          limit: asNumber(limit),
        }),
      );
    },
    __os_oop_db_count: (collection) => api.db.count(asString(collection)),
    __os_oop_db_clear: (collection) => api.db.clear(asString(collection)),

    // OsNet
    __os_oop_net_fetch: (requestJson) => api.net.fetch(asString(requestJson)),
    __os_oop_net_get: (url) => api.net.fetch(JSON.stringify({ method: "GET", url: asString(url) })),
    __os_oop_net_post: (url, body) => {
      const payload: Record<string, unknown> = { method: "POST", url: asString(url) };
      const rawBody = asString(body);
      if (rawBody !== "") payload.body = rawBody;
      return api.net.fetch(JSON.stringify(payload));
    },
    __os_oop_net_put: (url, body) => {
      const payload: Record<string, unknown> = { method: "PUT", url: asString(url) };
      const rawBody = asString(body);
      if (rawBody !== "") payload.body = rawBody;
      return api.net.fetch(JSON.stringify(payload));
    },
    __os_oop_net_patch: (url, body) => {
      const payload: Record<string, unknown> = { method: "PATCH", url: asString(url) };
      const rawBody = asString(body);
      if (rawBody !== "") payload.body = rawBody;
      return api.net.fetch(JSON.stringify(payload));
    },
    __os_oop_net_del: (url) => api.net.fetch(JSON.stringify({ method: "DELETE", url: asString(url) })),

    // OsEnv
    __os_oop_env_profile: () => api.env.profile(),
    __os_oop_env_sdk_version: () => api.env.sdkVersion(),
    __os_oop_env_locale: () => api.env.locale(),
    __os_oop_env_timezone: () => api.env.timezone(),
    __os_oop_env_has_capability: (name) => api.env.hasCapability(asString(name)),

    // OsApp
    __os_oop_app_launch_file: () => api.app.launchFile(),
    __os_oop_app_open: (appId, filePath) => {
      api.app.open(asString(appId), asString(filePath));
    },
    __os_oop_app_open_with: (filePath, appId) => {
      api.app.openWith(asString(filePath), asString(appId));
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

    // OsDialog
    __os_oop_dialog_open_file: (requestId, startDir, title) => {
      api.dialog.openFile(asString(requestId), asString(startDir), asString(title));
    },
    __os_oop_dialog_save_file: (requestId, initialPath, startDir, title) => {
      api.dialog.saveFile(asString(requestId), asString(initialPath), asString(startDir), asString(title));
    },
    __os_oop_dialog_select_folder: (requestId, startDir, title) => {
      api.dialog.selectFolder(asString(requestId), asString(startDir), asString(title));
    },
    __os_oop_dialog_confirm: (requestId, title, message, confirmLabel, cancelLabel, danger) => {
      api.dialog.confirm(
        asString(requestId),
        asString(title),
        asString(message),
        asString(confirmLabel),
        asString(cancelLabel),
        Boolean(danger),
      );
    },
    __os_oop_dialog_responded: (requestId) => api.dialog.responded(asString(requestId)),
    __os_oop_dialog_result: (requestId) => api.dialog.result(asString(requestId)),
    __os_oop_dialog_confirmed: (requestId) => api.dialog.confirmed(asString(requestId)),

    // OsSearch
    __os_oop_search_find_in_files: (query, dir, caseSensitive) =>
      api.search.findInFiles(asString(query), asString(dir), Boolean(caseSensitive)).map((hit) => ({
        path: String(hit.path),
        line: Math.trunc(hit.line),
        text: String(hit.text),
      })),
    __os_oop_search_find_files: (query, dir) =>
      api.search.findFiles(asString(query), asString(dir)).map(toFsEntryDto),
    __os_oop_search_find_paged: (query, dir, offset, limit) => {
      const page = api.search.findPaged(asString(query), asString(dir), asNumber(offset), asNumber(limit));
      return {
        itemsJson: JSON.stringify(page.items.map(toFsEntryDto)),
        total: Math.trunc(page.total),
        offset: Math.trunc(page.offset),
        limit: Math.trunc(page.limit),
        hasMore: Boolean(page.hasMore),
        truncated: Boolean(page.truncated),
        skipped: Math.trunc(page.skipped),
      };
    },
    __os_oop_search_grep_paged: (query, dir, caseSensitive, offset, limit) => {
      const page = api.search.grepPaged(
        asString(query),
        asString(dir),
        Boolean(caseSensitive),
        asNumber(offset),
        asNumber(limit),
      );
      return {
        itemsJson: JSON.stringify(page.items),
        total: Math.trunc(page.total),
        offset: Math.trunc(page.offset),
        limit: Math.trunc(page.limit),
        hasMore: Boolean(page.hasMore),
        truncated: Boolean(page.truncated),
        skipped: Math.trunc(page.skipped),
      };
    },

    // OsEditor
    __os_oop_editor_format: (text, language) => api.editor.format(asString(text), asString(language || "auto")),
    __os_oop_editor_highlight: (text, language) =>
      JSON.stringify(api.editor.highlight(asString(text), asString(language || "auto"))),
    __os_oop_editor_highlight_range: (text, language, startLine, maxLines) =>
      JSON.stringify(
        api.editor.highlightRange(
          asString(text),
          asString(language || "auto"),
          asNumber(startLine),
          asNumber(maxLines),
        ),
      ),
    __os_oop_editor_detect: (pathOrLang) => api.editor.detect(asString(pathOrLang)),

    // OsAuth
    __os_oop_auth_user_id: () => api.auth.userId(),
    __os_oop_auth_can: (key) => api.auth.can(asString(key)),

    // OsClipboard
    __os_oop_clipboard_get: () => api.clipboard.get(),
    __os_oop_clipboard_set: (text) => {
      api.clipboard.set(asString(text));
    },
    __os_oop_clipboard_clear: () => {
      api.clipboard.clear();
    },
    __os_oop_clipboard_has_text: () => api.clipboard.hasText(),

    // OsTimer
    __os_oop_timer_set_timeout: (id, delayMs) => host.timer?.setTimeout(asString(id), asNumber(delayMs)) ?? false,
    __os_oop_timer_set_interval: (id, intervalMs) => host.timer?.setInterval(asString(id), asNumber(intervalMs)) ?? false,
    __os_oop_timer_cancel: (id) => {
      host.timer?.cancel(asString(id));
    },
    __os_oop_timer_cancel_all: () => {
      host.timer?.cancelAll();
    },

    // OsPreferences (backed by OsData preferences.json)
    __os_oop_prefs_set_string: (key, value) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      prefs[asString(key)] = asString(value);
      api.data.writeJson("preferences.json", prefs, false);
    },
    __os_oop_prefs_get_string: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      const val = prefs[asString(key)];
      return typeof val === "string" ? val : asString(fallback);
    },
    __os_oop_prefs_set_int: (key, value) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      prefs[asString(key)] = Math.trunc(asNumber(value));
      api.data.writeJson("preferences.json", prefs, false);
    },
    __os_oop_prefs_get_int: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      const val = prefs[asString(key)];
      return typeof val === "number" && Number.isFinite(val) ? Math.trunc(val) : Math.trunc(asNumber(fallback));
    },
    __os_oop_prefs_set_bool: (key, value) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      prefs[asString(key)] = Boolean(value);
      api.data.writeJson("preferences.json", prefs, false);
    },
    __os_oop_prefs_get_bool: (key, fallback) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      const val = prefs[asString(key)];
      return typeof val === "boolean" ? val : Boolean(fallback);
    },
    __os_oop_prefs_has: (key) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      return Object.prototype.hasOwnProperty.call(prefs, asString(key));
    },
    __os_oop_prefs_remove: (key) => {
      const prefs = api.data.readJson<Record<string, unknown>>("preferences.json", {});
      if (Object.prototype.hasOwnProperty.call(prefs, asString(key))) {
        delete prefs[asString(key)];
        api.data.writeJson("preferences.json", prefs, false);
      }
    },
    __os_oop_prefs_clear: () => {
      api.data.writeJson("preferences.json", {}, false);
    },

    // OsKeyboard
    __os_oop_keyboard_register: (id, shortcut) => {
      host.keyboard?.register(asString(id), asString(shortcut));
    },
    __os_oop_keyboard_unregister: (id) => {
      host.keyboard?.unregister(asString(id));
    },
    __os_oop_keyboard_clear: () => {
      host.keyboard?.clear();
    },
    __os_oop_keyboard_list_json: () => host.keyboard?.listJson() ?? "[]",

    // OsTheme
    __os_oop_theme_is_dark: () => host.theme?.isDark() ?? false,
    __os_oop_theme_mode: () => host.theme?.mode() ?? "light",
    __os_oop_theme_primary: () => host.theme?.primary() ?? "#0a6cf0",
    __os_oop_theme_background: () => host.theme?.background() ?? "#f5f7fa",
    __os_oop_theme_foreground: () => host.theme?.foreground() ?? "#0f172a",
    __os_oop_theme_accent: () => host.theme?.accent() ?? "#4f46e5",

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
    __os_oop_ui_toast: (message, level, durationMs) => {
      api.ui.toast(asString(message), asString(level || "info"), asNumber(durationMs));
    },
    __os_oop_ui_event: () => api.ui.event(),
    __os_oop_ui_clicked: (id) => api.ui.clicked(asString(id)),
    __os_oop_ui_changed: (id) => api.ui.changed(asString(id)),
    __os_oop_ui_right_clicked: (id) => api.ui.rightClicked(asString(id)),
    __os_oop_ui_resized: () => api.ui.resized(),
    __os_oop_ui_viewport: () => api.ui.viewport() ?? { width: 0, height: 0 },
    __os_oop_ui_value: () => api.ui.value(),

    // Saveable arrays & JSON helpers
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
  };
}

export const AUTOLANG_OS_NATIVE_NAMES: readonly string[] = [
  ...new Set(
    [...AUTOLANG_OS_API_SOURCE.matchAll(/@native\("([^"]+)"\)/g)].map((match) => match[1]),
  ),
];
