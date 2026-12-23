import type { ProjectTemplate } from "./templates";

const MODELS_ATL = `@import("std/json")
@import("os/editor")

@json
class NoteItem(
    var id: String,
    var title: String,
    var category: String,
    var pinned: Bool,
    var content: String,
    var updatedAt: String
)

@json
class LegacyScheduleItem(
    var id: String,
    var title: String,
    var dueAt: String,
    var repeatMinutes: Int,
    var priority: String,
    var noteId: String,
    var done: Bool,
    var detail: String
)

@json
class ScheduleItem(
    var id: String,
    var title: String,
    var dueAt: String,
    var repeatMinutes: Int,
    var priority: String,
    var noteId: String,
    var done: Bool,
    var detail: String,
    var actionType: String,
    var targetUrl: String,
    var payloadJson: String,
    var queueStatus: String,
    var lastRunAt: String,
    var lastRunResult: String
)

@json
class QueueSnapshotItem(
    var id: String,
    var status: String,
    var lastRunAt: String,
    var lastResult: String,
    var lastError: String
)

@json
class TrashedNoteItem(
    var id: String,
    var title: String,
    var category: String,
    var pinned: Bool,
    var content: String,
    var updatedAt: String,
    var deletedAt: String
)

@json
class ExecLogItem(
    var id: String,
    var scheduleId: String,
    var scheduleTitle: String,
    var actionType: String,
    var status: String,
    var detail: String,
    var at: String,
    var timestampMs: Int
)

@json
class LogResponseBody(
    val status: String,
    val httpCode: Int,
    val message: String,
    val timestamp: String
)

@json
class DescriptionEntry(
    val label: String,
    val value: String
)

@json
class NoteRefPayload(val noteId: String)

fun buildNoteRefJson(noteId: String): String {
    val json: Json = NoteRefPayload(noteId)
    return json.toString()
}

enum NoteTab {
    NOTES,
    SCHEDULE,
    AUTOMATION,
    LOGS,
    TRASH
}

fun tabToKey(tab: NoteTab): String {
    return when (tab) {
        NoteTab.SCHEDULE -> "tab.schedule"
        NoteTab.AUTOMATION -> "tab.automation"
        NoteTab.LOGS -> "tab.logs"
        NoteTab.TRASH -> "tab.trash"
        else -> "tab.notes"
    }
}

fun keyToTab(raw: String): NoteTab {
    return when (raw) {
        "tab.schedule" -> NoteTab.SCHEDULE
        "tab.calendar" -> NoteTab.SCHEDULE
        "tab.automation" -> NoteTab.AUTOMATION
        "tab.logs" -> NoteTab.LOGS
        "tab.trash" -> NoteTab.TRASH
        else -> NoteTab.NOTES
    }
}

fun extractDatePart(dateTime: String): String {
    val t = dateTime.trim()
    if (t.length() >= 10) {
        return t.substring(0, 10)
    }
    return OsTime.local().substring(0, 10)
}

fun extractTimePart(dateTime: String): String {
    val t = dateTime.trim()
    if (t.length() >= 16) {
        return t.substring(11, 16)
    }
    return "09:00"
}

fun extractMonthKey(dateTime: String): String {
    val d = extractDatePart(dateTime)
    if (d.length() >= 7) {
        return d.substring(0, 7)
    }
    return OsTime.local().substring(0, 7)
}

fun formatDisplayDate(dateKey: String): String {
    val d = extractDatePart(dateKey)
    if (d.length() < 10) { return d }
    return d.substring(8, 10) + "/" + d.substring(5, 7) + "/" + d.substring(0, 4)
}

fun formatDisplayDateTime(dateTime: String): String {
    val d = formatDisplayDate(dateTime)
    val tm = extractTimePart(dateTime)
    return d + " · " + tm
}

fun combineDateAndTime(datePart: String, timePart: String): String {
    val d = if (datePart.trim().length() >= 10) datePart.trim().substring(0, 10) else OsTime.local().substring(0, 10)
    val tm = if (timePart.trim().length() >= 5) timePart.trim().substring(0, 5) else "09:00"
    return d + " " + tm
}

fun parseSmallInt(raw: String, fallback: Int): Int {
    val t = raw.trim()
    if (t == "") { return fallback }
    var acc: Int = 0
    var i: Int = 0
    while (i < t.length()) {
        val ch: Char = t[i]
        if (ch >= '0' && ch <= '9') {
            acc = acc * 10 + (ch - '0')
        } else {
            return fallback
        }
        i = i + 1
    }
    return acc
}

fun padTwo(n: Int): String {
    if (n < 10) { return "0" + n.toString() }
    return n.toString()
}

fun daysInMonth(year: Int, month: Int): Int {
    if (month == 2) {
        val leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
        return if (leap) 29 else 28
    }
    return when (month) {
        4, 6, 9, 11 -> 30
        else -> 31
    }
}

fun makeDateKey(year: Int, month: Int, day: Int): String {
    return year.toString() + "-" + padTwo(month) + "-" + padTwo(day)
}

fun firstWeekdayOffsetMonday(year: Int, month: Int): Int {
    // Zeller's congruence returning 0 = Monday .. 6 = Sunday
    var y = year
    var m = month
    if (m < 3) {
        m = m + 12
        y = y - 1
    }
    val k = y % 100
    val j = y / 100
    val h = (1 + (13 * (m + 1)) / 5 + k + (k / 4) + (j / 4) + 5 * j) % 7
    // h: 0=Sat, 1=Sun, 2=Mon, 3=Tue, 4=Wed, 5=Thu, 6=Fri
    return (h + 5) % 7
}

fun previewText(content: String, maxChars: Int): String {
    val clean = content.replace("\\n", " ").replace("# ", "").replace("## ", "").replace("- [ ] ", "").replace("- [x] ", "").trim()
    if (clean == "") { return "Chưa có nội dung..." }
    return OsText.truncate(clean, maxChars, "...")
}

fun repeatOptionToMinutes(opt: String): Int {
    return when (opt) {
        "Hàng giờ" -> 60
        "Hàng ngày" -> 1440
        "Hàng tuần" -> 10080
        "Hàng tháng" -> 43200
        else -> 0
    }
}

fun minutesToRepeatOption(mins: Int): String {
    return when (mins) {
        60 -> "Hàng giờ"
        1440 -> "Hàng ngày"
        10080 -> "Hàng tuần"
        43200 -> "Hàng tháng"
        else -> "Một lần"
    }
}

fun actionOptionToType(opt: String): String {
    return when (opt) {
        "Gọi Webhook (Edge Function)" -> "webhook"
        "Gửi Telegram" -> "telegram"
        else -> "notify"
    }
}

fun actionTypeToOption(actionType: String): String {
    return when (actionType) {
        "webhook" -> "Gọi Webhook (Edge Function)"
        "telegram" -> "Gửi Telegram"
        else -> "Thông báo hệ thống"
    }
}

fun actionTypeToEnum(actionType: String): TaskAction {
    return when (actionType) {
        "webhook" -> TaskAction.WEBHOOK
        "telegram" -> TaskAction.TELEGRAM
        else -> TaskAction.NOTIFY
    }
}

fun actionTypeBadge(actionType: String): String {
    return when (actionType) {
        "webhook" -> "Webhook"
        "telegram" -> "Telegram"
        else -> "Thông báo"
    }
}

fun actionChannelTag(actionType: String): String {
    return when (actionType) {
        "webhook" -> "Edge Function / Webhook"
        "telegram" -> "Telegram / Webhook"
        else -> "Hệ thống / Thông báo"
    }
}

fun queueStatusLabel(status: String): String {
    return when (status) {
        "running" -> "Đang chạy"
        "succeeded" -> "Đã thực thi"
        "failed" -> "Lỗi thực thi"
        "cancelled" -> "Tạm dừng"
        else -> "Đang chờ"
    }
}

fun logHttpBadge(status: String): String {
    return when (status) {
        "succeeded" -> "200 OK"
        "failed" -> "500 Lỗi"
        "running" -> "Đang chạy"
        "cancelled" -> "Tạm dừng"
        else -> "Đang chờ"
    }
}

fun logMethodLabel(actionType: String): String {
    return when (actionType) {
        "webhook" -> "POST"
        "telegram" -> "POST"
        else -> "LOCAL"
    }
}

fun queueStatusTone(status: String): Tone {
    return when (status) {
        "failed" -> Tone.ERROR
        "running" -> Tone.WARN
        else -> Tone.INFO
    }
}

fun priorityTone(priority: String): Tone {
    return when (priority) {
        "Cao" -> Tone.ERROR
        "Trung bình" -> Tone.WARN
        else -> Tone.INFO
    }
}

fun isScheduleOverdue(item: ScheduleItem): Bool {
    if (item.done) { return false }
    val due = item.dueAt
    if (!OsTime.isValid(due)) { return false }
    return OsTime.diffMinutes(due) < 0
}

fun scheduleStatusLabel(item: ScheduleItem): String {
    if (item.done) { return "Hoàn thành" }
    val due = item.dueAt
    if (!OsTime.isValid(due)) { return "Chưa rõ giờ" }
    val diff = OsTime.diffMinutes(due)
    return when {
        diff <= -60 -> "Quá hạn " + ((0 - diff) / 60).toString() + " giờ"
        diff < 0 -> "Quá hạn " + (0 - diff).toString() + " phút"
        diff == 0 -> "Đến giờ"
        diff >= 1440 -> "Sắp tới"
        diff >= 60 -> "Còn " + (diff / 60).toString() + "g " + (diff - (diff / 60) * 60).toString() + "p"
        else -> "Còn " + diff.toString() + " phút"
    }
}

fun scheduleTone(item: ScheduleItem): Tone {
    val pri = item.priority
    val qStat = item.queueStatus
    return when {
        item.done -> Tone.INFO
        qStat == "failed" -> Tone.ERROR
        isScheduleOverdue(item) -> Tone.ERROR
        pri == "Cao" -> Tone.WARN
        else -> Tone.INFO
    }
}

fun validateJsonText(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed == "") { return "" }
    try {
        val ignored = OsFormat.json(trimmed, false)
        if (ignored == "") { return "" }
        return ""
    } catch (e) {
        return "JSON không hợp lệ. Vui lòng kiểm tra dấu ngoặc, dấu phẩy và dấu nháy kép."
    }
}

fun prettyJsonText(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed == "") { return "{}" }
    try {
        return OsFormat.json(trimmed, true)
    } catch (e) {
        return raw
    }
}

fun safeShortId(raw: String, maxLen: Int): String {
    if (raw.length() <= maxLen) { return raw }
    return raw.substring(0, maxLen)
}

fun buildLogResponseJson(status: String, detail: String, at: String): String {
    val code = when (status) {
        "succeeded" -> 200
        "failed" -> 500
        "running" -> 202
        else -> 102
    }
    val json: Json = LogResponseBody(status, code, detail, at)
    return prettyJsonText(json.toString())
}

fun noteTemplateTitle(templateKey: String): String {
    return when (templateKey) {
        "checklist" -> "Checklist công việc trong ngày"
        "webhook" -> "Cấu hình Webhook Edge Function"
        else -> "Ghi chú cuộc họp"
    }
}

fun noteTemplateCategory(templateKey: String): String {
    return when (templateKey) {
        "webhook" -> "Tự động hóa"
        else -> "Công việc"
    }
}

fun noteTemplateContent(templateKey: String): String {
    return when (templateKey) {
        "checklist" -> "## Mục tiêu chính\\n- [ ] Hoàn tất rà soát hàng đợi Edge Function\\n- [ ] Kiểm tra thông báo Telegram định kỳ\\n- [ ] Xuất bản sao lưu ra ~/Documents\\n\\n## Ghi chú bổ sung\\n"
        "webhook" -> "## Thông tin kết nối\\n- Đích gọi: https://hooks.example.com/edge\\n- Phương thức: POST\\n\\n## Payload mẫu\\n\`\`\`json\\n{\\n  \\"event\\": \\"task_due\\",\\n  \\"source\\": \\"workspace\\"\\n}\\n\`\`\`"
        else -> "## Thành phần & Thời gian\\n- Thời gian: " + OsTime.local() + "\\n- Chủ đề: \\n\\n## Nội dung trao đổi\\n- \\n\\n## Việc cần làm\\n- [ ] Giao đầu việc tiếp theo\\n"
    }
}
`;

const STORAGE_ATL = `@import("std/json")
@import("lib/models")
@import("os/db")
@import("os/schedule")
@import("os/fs")

val NOTES_FILE: String = "notes.json"
val LEGACY_SCHEDULES_FILE: String = "schedules.json"
val SCHEDULES_FILE: String = "schedules-v2.json"
val TRASH_FILE: String = "trash.json"
val LOGS_FILE: String = "exec-logs.json"
val DB_NOTES: String = "note_notes"
val DB_SCHEDULES: String = "note_schedules"
val DB_TRASH: String = "note_trash"
val DB_LOGS: String = "note_exec_logs"

// Bản trước chép mọi bản ghi sang OsDb rồi mới ghi tệp. App không bao giờ đọc
// bản chép đó, nhưng giới hạn của OsDb lại chặn luôn lần ghi tệp.
fun dropOldDbCopies() {
    try {
        if (OsDb.count(DB_NOTES) > 0) { OsDb.clear(DB_NOTES) }
        if (OsDb.count(DB_SCHEDULES) > 0) { OsDb.clear(DB_SCHEDULES) }
        if (OsDb.count(DB_TRASH) > 0) { OsDb.clear(DB_TRASH) }
        if (OsDb.count(DB_LOGS) > 0) { OsDb.clear(DB_LOGS) }
    } catch (e) {
        println("Không dọn được bản chép cũ trong OsDb")
    }
}

// Giữ lại tệp không đọc được, vì lần lưu kế tiếp sẽ ghi đè lên nó.
fun keepUnreadableFile(path: String) {
    try {
        OsData.writeText(path + ".bak", OsData.readText(path))
    } catch (e) {
        println("Không sao lưu được " + path)
    }
}

fun loadStoredNotes(): Array<NoteItem> {
    dropOldDbCopies()
    if (!OsData.exists(NOTES_FILE)) { return [] }
    try {
        return Json.decodeArrayFromString<NoteItem>(OsData.readText(NOTES_FILE))
    } catch (e) {
        keepUnreadableFile(NOTES_FILE)
        return []
    }
}

fun saveStoredNotes(notes: Array<NoteItem>) {
    val payload: String = Json.encodeToString(notes)
    OsData.writeText(NOTES_FILE, payload)
}

fun saveTrashedNotesList(items: Array<TrashedNoteItem>) {
    val payload: String = Json.encodeToString(items)
    OsData.writeText(TRASH_FILE, payload)
}

fun loadTrashedNotes(): Array<TrashedNoteItem> {
    if (!OsData.exists(TRASH_FILE)) { return [] }
    try {
        return Json.decodeArrayFromString<TrashedNoteItem>(OsData.readText(TRASH_FILE))
    } catch (e) {
        return []
    }
}

fun saveTrashedNote(item: TrashedNoteItem) {
    var next: Array<TrashedNoteItem> = [item]
    val existing = loadTrashedNotes()
    for (r in existing) {
        if (r.id != item.id) {
            next.add(r)
        }
    }
    val listPayload: String = Json.encodeToString(next)
    OsData.writeText(TRASH_FILE, listPayload)
}

fun removeTrashedNote(id: String) {
    val existing = loadTrashedNotes()
    var kept: Array<TrashedNoteItem> = []
    for (r in existing) {
        if (r.id != id) {
            kept.add(r)
        }
    }
    val listPayload: String = Json.encodeToString(kept)
    OsData.writeText(TRASH_FILE, listPayload)
}

fun clearTrashedNotes() {
    OsData.writeText(TRASH_FILE, "[]")
}

fun saveExecLogsList(items: Array<ExecLogItem>) {
    val payload: String = Json.encodeToString(items)
    OsData.writeText(LOGS_FILE, payload)
}

fun loadExecLogs(): Array<ExecLogItem> {
    if (!OsData.exists(LOGS_FILE)) { return [] }
    try {
        var out = Json.decodeArrayFromString<ExecLogItem>(OsData.readText(LOGS_FILE))
        var a: Int = 0
        while (a < out.size()) {
            var b: Int = a + 1
            while (b < out.size()) {
                if (out[b].timestampMs > out[a].timestampMs) {
                    val tmp = out[a]
                    out[a] = out[b]
                    out[b] = tmp
                }
                b = b + 1
            }
            a = a + 1
        }
        return out
    } catch (e) {
        return []
    }
}

fun appendExecLog(item: ExecLogItem) {
    var next: Array<ExecLogItem> = [item]
    val existing = loadExecLogs()
    var i: Int = 0
    while (i < existing.size() && i < 199) {
        next.add(existing[i])
        i = i + 1
    }
    saveExecLogsList(next)
}

fun clearExecLogs() {
    OsData.writeText(LOGS_FILE, "[]")
}

fun loadLegacySchedules(): Array<ScheduleItem> {
    if (!OsData.exists(LEGACY_SCHEDULES_FILE)) { return [] }
    try {
        val raw = Json.decodeArrayFromString<LegacyScheduleItem>(OsData.readText(LEGACY_SCHEDULES_FILE))
        var out: Array<ScheduleItem> = []
        for (r in raw) {
            val qStatus = if (r.done) "cancelled" else "queued"
            out.add(
                ScheduleItem(
                    r.id,
                    r.title,
                    r.dueAt,
                    r.repeatMinutes,
                    r.priority,
                    r.noteId,
                    r.done,
                    r.detail,
                    "notify",
                    "",
                    "{}",
                    qStatus,
                    "",
                    ""
                )
            )
        }
        return out
    } catch (e) {
        return []
    }
}

fun loadStoredSchedules(): Array<ScheduleItem> {
    if (OsData.exists(SCHEDULES_FILE)) {
        try {
            val raw = Json.decodeArrayFromString<ScheduleItem>(OsData.readText(SCHEDULES_FILE))
            var out: Array<ScheduleItem> = []
            for (r in raw) {
                val actType = if (r.actionType == "") "notify" else r.actionType
                val pJson = if (r.payloadJson == "") "{}" else r.payloadJson
                val qStat = if (r.queueStatus == "") (if (r.done) "cancelled" else "queued") else r.queueStatus
                out.add(
                    ScheduleItem(
                        r.id,
                        r.title,
                        r.dueAt,
                        r.repeatMinutes,
                        r.priority,
                        r.noteId,
                        r.done,
                        r.detail,
                        actType,
                        r.targetUrl,
                        pJson,
                        qStat,
                        r.lastRunAt,
                        r.lastRunResult
                    )
                )
            }
            return out
        } catch (e) {
            keepUnreadableFile(SCHEDULES_FILE)
            return []
        }
    }
    val migrated = loadLegacySchedules()
    if (migrated.size() > 0) {
        saveStoredSchedules(migrated)
    }
    return migrated
}

fun saveStoredSchedules(items: Array<ScheduleItem>) {
    val payload: String = Json.encodeToString(items)
    OsData.writeText(SCHEDULES_FILE, payload)
}

fun enqueueScheduleItem(item: ScheduleItem) {
    val sPayload = if (item.payloadJson == "") "{}" else item.payloadJson
    OsSchedule.enqueue(item.id, item.title, item.dueAt, item.repeatMinutes, item.detail, actionTypeToEnum(item.actionType), item.targetUrl, sPayload)
}

fun syncScheduleAlarms(items: Array<ScheduleItem>) {
    for (s in items) {
        if (s.done) {
            OsSchedule.cancel(s.id)
        } else {
            enqueueScheduleItem(s)
        }
    }
}

fun applyQueueSnapshot(items: Array<ScheduleItem>): Int {
    val rawJson = OsSchedule.listJson()
    if (rawJson == "" || rawJson == "[]") { return 0 }
    try {
        val snaps = Json.decodeArrayFromString<QueueSnapshotItem>(rawJson)
        var updatedCount: Int = 0
        for (sched in items) {
            for (snap in snaps) {
                if (snap.id == sched.id) {
                    if (snap.status != "") {
                        sched.queueStatus = snap.status
                    }
                    if (snap.lastRunAt != "") {
                        sched.lastRunAt = snap.lastRunAt
                    }
                    if (snap.lastError != "") {
                        sched.lastRunResult = snap.lastError
                    } else if (snap.lastResult != "") {
                        sched.lastRunResult = snap.lastResult
                    }
                    updatedCount = updatedCount + 1
                }
            }
        }
        return updatedCount
    } catch (e) {
        return 0
    }
}

fun exportWorkspaceMarkdown(notes: Array<NoteItem>, schedules: Array<ScheduleItem>): String {
    OsFs.mkdir("Documents")
    val nowStr = OsTime.local()
    var md: String = "# Lịch & Tự động hóa WebOS\\n\\n"
    md = md + "Cập nhật: " + nowStr + "\\n\\n## Danh sách ghi chú (" + notes.size().toString() + ")\\n\\n"
    for (n in notes) {
        val pinTag = if (n.pinned) " [Ghim]" else ""
        md = md + "### " + n.title + pinTag + "\\n"
        md = md + "- Phân loại: " + n.category + " | Cập nhật: " + n.updatedAt + "\\n\\n"
        md = md + n.content + "\\n\\n---\\n\\n"
    }
    md = md + "## Lịch hẹn & Tác vụ tự động (" + schedules.size().toString() + ")\\n\\n"
    for (s in schedules) {
        val mark = if (s.done) "[x]" else "[ ]"
        md = md + "- " + mark + " **" + s.title + "** — " + s.dueAt + " (" + minutesToRepeatOption(s.repeatMinutes) + ", " + actionTypeBadge(s.actionType) + ", " + queueStatusLabel(s.queueStatus) + ", Ưu tiên: " + s.priority + ")\\n"
        if (s.detail != "") {
            md = md + "  - " + s.detail + "\\n"
        }
    }
    val outPath = "Documents/ghi-chu-va-lich.md"
    OsFs.writeText(outPath, md)
    return outPath
}
`;

const STATE_ATL = `@import("lib/models")
@import("lib/storage")
@import("os/fs")
@import("os/editor")
@import("os/schedule")
@import("os/clipboard")

fun parsePositiveInt(raw: String, fallback: Int): Int {
    if (raw == "") { return fallback }
    var i: Int = 0
    var acc: Int = 0
    while (i < raw.length()) {
        val ch: Char = raw[i]
        if (ch >= '0' && ch <= '9') {
            acc = acc * 10 + (ch - '0')
        } else {
            return fallback
        }
        i = i + 1
    }
    return acc
}

class NoteWorkspace {
    var notes: Array<NoteItem> = []
    var trash: Array<TrashedNoteItem> = []
    var schedules: Array<ScheduleItem> = []
    var execLogs: Array<ExecLogItem> = []
    var activeTab: NoteTab = NoteTab.NOTES
    var selectedNoteId: String = ""
    var noteSearch: String = ""
    var noteCategory: String = "Tất cả"
    var notePage: Int = 1
    var notePreviewMode: Bool = false
    var noteEditorRev: Int = 0

    var scheduleFilter: String = "Tất cả"
    var scheduleChannelFilter: String = "Tất cả"
    var scheduleSearch: String = ""
    var schedulePage: Int = 1
    var scheduleViewMode: String = "Lịch"
    var calendarAnchorDate: String = ""
    var calendarMonth: String = ""

    var selectedScheduleId: String = ""
    var inspTitle: String = ""
    var inspDueAt: String = ""
    var inspRepeat: String = "Một lần"
    var inspPriority: String = "Trung bình"
    var inspNoteId: String = ""
    var inspDetail: String = ""
    var inspAction: String = "Thông báo hệ thống"
    var inspTargetUrl: String = ""
    var inspPayloadJson: String = "{}"
    var inspPayloadError: String = ""
    var inspJsonRev: Int = 0
    var inspPayloadExpanded: Bool = false

    var automationSearch: String = ""
    var webhookConfigOpen: Bool = false
    var settingsOpen: Bool = false
    var quickSearchOpen: Bool = false
    var quickSearchQuery: String = ""
    var defaultWebhookUrl: String = ""
    var defaultTelegramChatId: String = ""

    var logSearch: String = ""
    var logStatusFilter: String = "Tất cả"
    var logPage: Int = 1
    var selectedLogId: String = ""
    var pageSize: Int = 10
    var liveRefreshEnabled: Bool = true
    var clockTick: Int = 0
    var lastSyncAt: String = ""

    var confirmClearLogsOpen: Bool = false
    var confirmEmptyTrashOpen: Bool = false
    var confirmPurgeId: String = ""

    var snackbarOpen: Bool = false
    var snackbarMessage: String = ""
    var snackbarTone: Tone = Tone.INFO

    var taskModalOpen: Bool = false
    var editingScheduleId: String = ""
    var draftTitle: String = ""
    var draftDueAt: String = ""
    var draftRepeat: String = "Một lần"
    var draftPriority: String = "Trung bình"
    var draftNoteId: String = ""
    var draftDetail: String = ""
    var draftAction: String = "Thông báo hệ thống"
    var draftTargetUrl: String = ""
    var draftPayloadJson: String = "{}"
    var draftPayloadError: String = ""
    var inspDirty: Bool = false

    fun setInspectorDirty(dirty: Bool) {
        if (this.inspDirty != dirty) {
            this.inspDirty = dirty
            OsWindow.setDirty(dirty)
        }
    }

    var seq: Int = 10

    fun nextId(prefix: String): String {
        this.seq = this.seq + 1
        OsState.set("seq", this.seq.toString())
        return prefix + "_" + this.seq.toString()
    }

    fun showToast(message: String, tone: Tone = Tone.INFO) {
        this.snackbarMessage = message
        this.snackbarTone = tone
        this.snackbarOpen = true
        Os.notify(message, tone)
    }

    fun init() {
        this.seq = parsePositiveInt(OsState.get("seq"), 10)
        this.activeTab = keyToTab(OsState.get("ui.tab"))
        this.pageSize = OsPreferences.getInt("page_size", 10)
        if (this.pageSize < 4) { this.pageSize = 10 }
        this.liveRefreshEnabled = OsPreferences.getBool("live_refresh", true)
        this.scheduleViewMode = OsPreferences.getString("sched_view_mode", "Lịch")
        this.defaultWebhookUrl = OsPreferences.getString("default_webhook_url", "")
        this.defaultTelegramChatId = OsPreferences.getString("default_telegram_chat_id", "")
        val nowLocal = OsTime.local()
        this.calendarAnchorDate = extractDatePart(nowLocal)
        this.calendarMonth = extractMonthKey(nowLocal)
        this.lastSyncAt = extractTimePart(nowLocal)

        val savedSel = OsState.get("note.selected")
        if (savedSel != "") { this.selectedNoteId = savedSel }
        this.noteSearch = OsState.get("note.search")
        this.noteCategory = OsState.get("note.category", "Tất cả")
        this.scheduleFilter = OsState.get("sched.filter", "Tất cả")
        this.scheduleSearch = OsState.get("sched.search")

        this.editingScheduleId = OsState.get("sched.editId")
        this.draftTitle = OsState.get("sched.draftTitle")
        this.draftDueAt = OsState.get("sched.draftDueAt")
        this.draftRepeat = OsState.get("sched.draftRepeat", "Một lần")
        this.draftPriority = OsState.get("sched.draftPriority", "Trung bình")
        this.draftNoteId = OsState.get("sched.draftNoteId")
        this.draftDetail = OsState.get("sched.draftDetail")
        this.draftAction = OsState.get("sched.draftAction", "Thông báo hệ thống")
        this.draftTargetUrl = OsState.get("sched.draftTargetUrl")
        this.draftPayloadJson = OsState.get("sched.draftPayloadJson", "{}")
        this.draftPayloadError = validateJsonText(this.draftPayloadJson)

        // Cờ "seeded" nằm ở tệp khác với dữ liệu. Chỉ tạo mẫu khi thật sự chưa có gì.
        val hasSavedData = OsData.exists(NOTES_FILE) || OsData.exists(SCHEDULES_FILE) || OsData.exists(LEGACY_SCHEDULES_FILE)
        if (OsState.get("seeded") != "1" && !hasSavedData) {
            val now = OsTime.local()
            val sample1 = NoteItem(
                "n_1",
                "Kế hoạch triển khai Edge Function",
                "Công việc",
                true,
                "# 1. Mục tiêu & Phạm vi\\nTriển khai Edge Function để xử lý tức thời các tác vụ tự động, giảm tải và đảm bảo đồng bộ nhanh.\\n\\n# 2. Các bước triển khai\\n- Khởi tạo dự án Edge Function\\n- Thiết kế cấu trúc JSON đồng bộ\\n- Thiết lập cảnh báo qua Telegram Bot",
                now
            )
            val sample2 = NoteItem(
                "n_2",
                "Cấu trúc Payload Telegram Bot",
                "Ý tưởng",
                false,
                "Định nghĩa định dạng JSON gửi qua Telegram Bot API cho thông báo lỗi và báo cáo định kỳ.",
                now
            )
            val sample3 = NoteItem(
                "n_3",
                "Danh sách Webhook quan trọng",
                "Tự động hóa",
                false,
                "Tổng hợp các webhook URL cần dùng, cấu hình thử lại khi gặp lỗi và lịch chạy hàng ngày.",
                now
            )
            this.notes = [sample1, sample2, sample3]
            saveStoredNotes(this.notes)

            val later = OsTime.addMinutes(now, 30)
            val sched1 = ScheduleItem(
                "s_1",
                "Kiểm tra tiến độ công việc",
                later,
                0,
                "Cao",
                "n_1",
                false,
                "Tự động nhắc thông báo hoặc kích hoạt Edge Function khi đến giờ.",
                "notify",
                "",
                "{\\"noteId\\":\\"n_1\\"}",
                "queued",
                "",
                ""
            )
            this.schedules = [sched1]
            saveStoredSchedules(this.schedules)
            syncScheduleAlarms(this.schedules)

            this.selectedNoteId = "n_1"
            OsState.set("note.selected", this.selectedNoteId)
            OsState.set("seeded", "1")
        } else {
            this.notes = loadStoredNotes()
            val migrating = !OsData.exists("schedules-v2.json") && OsData.exists("schedules.json")
            this.schedules = loadStoredSchedules()
            if (migrating) {
                syncScheduleAlarms(this.schedules)
            }
            if (applyQueueSnapshot(this.schedules) > 0) {
                saveStoredSchedules(this.schedules)
            }
        }
        this.trash = loadTrashedNotes()
        this.execLogs = loadExecLogs()

        val launchFile = OsApp.launchFile()
        if (launchFile != "" && OsFs.exists(launchFile)) {
            val fileText = OsFs.readText(launchFile)
            val imported = NoteItem(this.nextId("n"), launchFile, "Công việc", false, fileText, OsTime.local())
            this.notes.add(imported)
            this.selectedNoteId = imported.id
            OsState.set("note.selected", this.selectedNoteId)
            saveStoredNotes(this.notes)
        }

        val noteList = this.notes
        if (this.selectedNoteIndex() < 0 && noteList.size() > 0) {
            this.selectedNoteId = noteList[0].id
            OsState.set("note.selected", this.selectedNoteId)
        }

        if (this.schedules.size() > 0) {
            this.selectScheduleForInspector(this.schedules[0].id)
        }

        if (this.execLogs.size() > 0) {
            this.selectedLogId = this.execLogs[0].id
        }

        if (this.draftDueAt == "") {
            this.draftDueAt = OsTime.addMinutes("", 15)
            OsState.set("sched.draftDueAt", this.draftDueAt)
        }
    }

    fun setNoteSearch(q: String) {
        this.noteSearch = q
        this.notePage = 1
        OsState.set("note.search", q)
    }

    fun setNoteCategory(cat: String) {
        this.noteCategory = cat
        this.notePage = 1
        OsState.set("note.category", cat)
    }

    fun setScheduleSearch(q: String) {
        this.scheduleSearch = q
        this.schedulePage = 1
        OsState.set("sched.search", q)
    }

    fun setScheduleFilter(flt: String) {
        this.scheduleFilter = flt
        this.schedulePage = 1
        OsState.set("sched.filter", flt)
    }

    fun setScheduleChannelFilter(ch: String) {
        this.scheduleChannelFilter = ch
        this.schedulePage = 1
    }

    fun setScheduleViewMode(mode: String) {
        this.scheduleViewMode = mode
        OsPreferences.setString("sched_view_mode", mode)
    }

    fun setPageSize(nextSize: Int) {
        this.pageSize = if (nextSize < 4) 10 else nextSize
        this.notePage = 1
        this.schedulePage = 1
        this.logPage = 1
        OsPreferences.setInt("page_size", this.pageSize)
    }

    fun setLiveRefresh(enabled: Bool) {
        this.liveRefreshEnabled = enabled
        OsPreferences.setBool("live_refresh", enabled)
        if (enabled) {
            OsTimer.setInterval("note.clock", 30000)
        } else {
            OsTimer.cancel("note.clock")
        }
    }

    fun saveWebhookDefaults(url: String, chatId: String) {
        this.defaultWebhookUrl = url.trim()
        this.defaultTelegramChatId = chatId.trim()
        OsPreferences.setString("default_webhook_url", this.defaultWebhookUrl)
        OsPreferences.setString("default_telegram_chat_id", this.defaultTelegramChatId)
        this.webhookConfigOpen = false
        this.showToast("Đã lưu cấu hình Webhook mặc định")
    }

    fun copyToClipboard(text: String, label: String) {
        OsClipboard.set(text)
        this.showToast("Đã sao chép " + label)
    }

    fun shiftCalendarMonth(deltaMonths: Int) {
        val anchor = this.calendarAnchorDate
        var year = parseSmallInt(anchor.substring(0, 4), 2026)
        var month = parseSmallInt(anchor.substring(5, 7), 1) + deltaMonths
        while (month < 1) {
            month = month + 12
            year = year - 1
        }
        while (month > 12) {
            month = month - 12
            year = year + 1
        }
        this.calendarAnchorDate = makeDateKey(year, month, 1)
        this.calendarMonth = year.toString() + "-" + padTwo(month)
    }

    fun setCalendarDate(dateKey: String) {
        if (dateKey.length() >= 10) {
            this.calendarAnchorDate = dateKey.substring(0, 10)
            this.calendarMonth = dateKey.substring(0, 7)
        }
    }

    fun setCalendarMonthValue(monthKey: String) {
        if (monthKey.length() >= 7) {
            this.calendarMonth = monthKey.substring(0, 7)
            this.calendarAnchorDate = monthKey.substring(0, 7) + "-01"
        }
    }

    fun recordLog(schedId: String, schedTitle: String, actionType: String, status: String, detail: String) {
        val nowMs = OsTime.now()
        val lid = "log-" + nowMs.toString() + "-" + this.execLogs.size().toString()
        val entry = ExecLogItem(lid, schedId, schedTitle, actionType, status, detail, OsTime.local(), nowMs)
        appendExecLog(entry)
        var next: Array<ExecLogItem> = [entry]
        var i: Int = 0
        while (i < this.execLogs.size() && i < 199) {
            next.add(this.execLogs[i])
            i = i + 1
        }
        this.execLogs = next
        this.selectedLogId = lid
    }

    fun findScheduleById(id: String): Int {
        var i: Int = 0
        while (i < this.schedules.size()) {
            if (this.schedules[i].id == id) { return i }
            i = i + 1
        }
        return -1
    }

    fun selectScheduleForInspector(id: String) {
        val idx = this.findScheduleById(id)
        if (idx < 0) {
            this.selectedScheduleId = ""
            this.setInspectorDirty(false)
            return
        }
        val s = this.schedules[idx]
        val sPayload = if (s.payloadJson == "") "{}" else s.payloadJson
        this.selectedScheduleId = s.id
        this.inspTitle = s.title
        this.inspDueAt = s.dueAt
        this.inspRepeat = minutesToRepeatOption(s.repeatMinutes)
        this.inspPriority = s.priority
        this.inspNoteId = s.noteId
        this.inspDetail = s.detail
        this.inspAction = actionTypeToOption(s.actionType)
        this.inspTargetUrl = s.targetUrl
        this.inspPayloadJson = prettyJsonText(sPayload)
        this.inspPayloadError = validateJsonText(this.inspPayloadJson)
        this.inspJsonRev = this.inspJsonRev + 1
        this.setInspectorDirty(false)
    }

    fun setInspPayloadJson(v: String) {
        this.inspPayloadJson = v
        this.inspPayloadError = validateJsonText(v)
        this.setInspectorDirty(true)
    }

    fun formatInspPayloadJson() {
        val err = validateJsonText(this.inspPayloadJson)
        if (err != "") {
            this.inspPayloadError = err
            this.showToast(err, Tone.ERROR)
            return
        }
        this.inspPayloadJson = prettyJsonText(this.inspPayloadJson)
        this.inspPayloadError = ""
        this.inspJsonRev = this.inspJsonRev + 1
        this.setInspectorDirty(true)
        this.showToast("Đã định dạng Payload JSON")
    }

    fun applyInspectorPresetMinutes(mins: Int) {
        this.inspDueAt = OsTime.addMinutes("", mins)
        this.setInspectorDirty(true)
    }

    fun saveInspectorChanges(): Bool {
        if (this.selectedScheduleId == "") { return false }
        val cleanTitle = this.inspTitle.trim()
        if (cleanTitle == "") {
            this.showToast("Vui lòng nhập tiêu đề tác vụ", Tone.WARN)
            return false
        }
        val cleanDue = this.inspDueAt.trim()
        if (!OsTime.isValid(cleanDue)) {
            this.showToast("Thời gian phải đúng định dạng YYYY-MM-DD HH:mm", Tone.ERROR)
            return false
        }
        val actType = actionOptionToType(this.inspAction)
        val cleanTarget = this.inspTargetUrl.trim()
        if (actType == "webhook" && cleanTarget == "") {
            this.showToast("Tác vụ Webhook cần nhập URL đích", Tone.WARN)
            return false
        }
        if (actType == "telegram" && cleanTarget == "") {
            this.showToast("Tác vụ Telegram cần nhập Chat ID", Tone.WARN)
            return false
        }
        val jsonErr = validateJsonText(this.inspPayloadJson)
        if (jsonErr != "") {
            this.inspPayloadError = jsonErr
            this.showToast(jsonErr, Tone.ERROR)
            return false
        }
        var cleanPayload = this.inspPayloadJson.trim()
        if (cleanPayload == "") {
            cleanPayload = if (this.inspNoteId != "") buildNoteRefJson(this.inspNoteId) else "{}"
        }
        val repMins = repeatOptionToMinutes(this.inspRepeat)
        val idx = this.findScheduleById(this.selectedScheduleId)
        if (idx < 0) { return false }
        val s = this.schedules[idx]
        s.title = cleanTitle
        s.dueAt = cleanDue
        s.repeatMinutes = repMins
        s.priority = this.inspPriority
        s.noteId = this.inspNoteId
        s.detail = this.inspDetail
        s.actionType = actType
        s.targetUrl = cleanTarget
        s.payloadJson = cleanPayload
        if (!s.done) {
            s.queueStatus = "queued"
            enqueueScheduleItem(s)
        }
        applyQueueSnapshot(this.schedules)
        saveStoredSchedules(this.schedules)
        this.setInspectorDirty(false)
        this.lastSyncAt = extractTimePart(OsTime.local())
        this.showToast("Đã lưu thay đổi tác vụ: " + cleanTitle)
        return true
    }

    fun runInspectorScheduleNow() {
        if (this.selectedScheduleId == "") { return }
        if (this.inspPayloadError != "") {
            this.showToast(this.inspPayloadError, Tone.ERROR)
            return
        }
        this.runScheduleNow(this.selectedScheduleId)
    }

    fun setDraftTitle(v: String) {
        this.draftTitle = v
        OsState.set("sched.draftTitle", v)
    }

    fun setDraftDueAt(v: String) {
        this.draftDueAt = v
        OsState.set("sched.draftDueAt", v)
    }

    fun setDraftRepeat(v: String) {
        this.draftRepeat = v
        OsState.set("sched.draftRepeat", v)
    }

    fun setDraftPriority(v: String) {
        this.draftPriority = v
        OsState.set("sched.draftPriority", v)
    }

    fun setDraftDetail(v: String) {
        this.draftDetail = v
        OsState.set("sched.draftDetail", v)
    }

    fun setDraftAction(v: String) {
        this.draftAction = v
        OsState.set("sched.draftAction", v)
    }

    fun setDraftTargetUrl(v: String) {
        this.draftTargetUrl = v
        OsState.set("sched.draftTargetUrl", v)
    }

    fun setDraftPayloadJson(v: String) {
        this.draftPayloadJson = v
        this.draftPayloadError = validateJsonText(v)
        OsState.set("sched.draftPayloadJson", v)
    }

    fun formatDraftPayloadJson() {
        val err = validateJsonText(this.draftPayloadJson)
        if (err != "") {
            this.draftPayloadError = err
            this.showToast(err, Tone.ERROR)
            return
        }
        this.setDraftPayloadJson(prettyJsonText(this.draftPayloadJson))
        this.showToast("Đã định dạng Payload JSON")
    }

    fun saveDraftState() {
        OsState.set("sched.editId", this.editingScheduleId)
        OsState.set("sched.draftTitle", this.draftTitle)
        OsState.set("sched.draftDueAt", this.draftDueAt)
        OsState.set("sched.draftRepeat", this.draftRepeat)
        OsState.set("sched.draftPriority", this.draftPriority)
        OsState.set("sched.draftNoteId", this.draftNoteId)
        OsState.set("sched.draftDetail", this.draftDetail)
        OsState.set("sched.draftAction", this.draftAction)
        OsState.set("sched.draftTargetUrl", this.draftTargetUrl)
        OsState.set("sched.draftPayloadJson", this.draftPayloadJson)
    }

    fun setTab(tabKey: String) {
        this.activeTab = keyToTab(tabKey)
        OsState.set("ui.tab", tabToKey(this.activeTab))
    }

    fun selectNote(id: String) {
        this.selectedNoteId = id
        this.notePreviewMode = false
        this.noteEditorRev = this.noteEditorRev + 1
        OsState.set("note.selected", id)
    }

    fun selectedNoteIndex(): Int {
        val list = this.notes
        var i: Int = 0
        while (i < list.size()) {
            if (list[i].id == this.selectedNoteId) {
                return i
            }
            i = i + 1
        }
        return -1
    }

    fun createNewNote() {
        val id = this.nextId("n")
        val cat = if (this.noteCategory == "Tất cả") "Công việc" else this.noteCategory
        val item = NoteItem(id, "Ghi chú mới " + this.seq.toString(), cat, false, "", OsTime.local())
        this.notes.add(item)
        this.selectedNoteId = id
        this.notePreviewMode = false
        this.noteEditorRev = this.noteEditorRev + 1
        OsState.set("note.selected", id)
        saveStoredNotes(this.notes)
        this.showToast("Đã tạo ghi chú mới")
    }

    fun createNoteFromTemplate(templateKey: String) {
        val id = this.nextId("n")
        val tTitle = noteTemplateTitle(templateKey)
        val tCat = noteTemplateCategory(templateKey)
        val tBody = noteTemplateContent(templateKey)
        val item = NoteItem(id, tTitle, tCat, false, tBody, OsTime.local())
        this.notes.add(item)
        this.selectedNoteId = id
        this.notePreviewMode = false
        this.noteEditorRev = this.noteEditorRev + 1
        OsState.set("note.selected", id)
        saveStoredNotes(this.notes)
        this.showToast("Đã tạo từ mẫu: " + tTitle)
    }

    fun insertNoteSnippet(snippetKind: String) {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val snippet = when (snippetKind) {
            "bold" -> "**chữ đậm**"
            "italic" -> "*chữ nghiêng*"
            "h2" -> "\\n## Tiêu đề mục"
            "checklist" -> "\\n- [ ] Mục cần thực hiện"
            "code" -> "\\n\`\`\`json\\n{\\n  \\"key\\": \\"value\\"\\n}\\n\`\`\`"
            "quote" -> "\\n> Trích dẫn hoặc lưu ý quan trọng"
            "table" -> "\\n| Hạng mục | Trạng thái | Ghi chú |\\n| --- | --- | --- |\\n| Mục 1 | Đang xử lý | |"
            "link" -> " [Tên liên kết](https://example.com)"
            "ol" -> "\\n1. Bước thứ nhất\\n2. Bước thứ hai"
            else -> "\\n- Mục mới"
        }
        val target = this.notes[idx]
        target.content = target.content + snippet
        target.updatedAt = OsTime.local()
        this.noteEditorRev = this.noteEditorRev + 1
        saveStoredNotes(this.notes)
    }

    fun duplicateSelectedNote() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val src = this.notes[idx]
        val copyId = this.nextId("n")
        val copyItem = NoteItem(copyId, src.title + " (bản sao)", src.category, false, src.content, OsTime.local())
        this.notes.add(copyItem)
        this.selectedNoteId = copyId
        this.noteEditorRev = this.noteEditorRev + 1
        OsState.set("note.selected", copyId)
        saveStoredNotes(this.notes)
        this.showToast("Đã nhân bản ghi chú")
    }

    fun updateSelectedTitle(nextTitle: String) {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val target = list[idx]
        target.title = nextTitle
        target.updatedAt = OsTime.local()
        saveStoredNotes(this.notes)
    }

    fun updateSelectedCategory(nextCat: String) {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val target = list[idx]
        target.category = nextCat
        target.updatedAt = OsTime.local()
        saveStoredNotes(this.notes)
    }

    fun updateSelectedContent(nextBody: String) {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val target = list[idx]
        target.content = nextBody
        target.updatedAt = OsTime.local()
        saveStoredNotes(this.notes)
    }

    fun togglePinSelected() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val target = list[idx]
        target.pinned = !target.pinned
        target.updatedAt = OsTime.local()
        saveStoredNotes(this.notes)
    }

    fun formatSelectedMarkdown() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val target = list[idx]
        val curCont = target.content
        target.content = OsFormat.code(curCont, "md")
        target.updatedAt = OsTime.local()
        this.noteEditorRev = this.noteEditorRev + 1
        saveStoredNotes(this.notes)
        this.showToast("Đã định dạng nội dung ghi chú")
    }

    fun deleteSelectedNote() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val victim = this.notes[idx]
        val targetId = victim.id
        val trashed = TrashedNoteItem(
            targetId,
            victim.title,
            victim.category,
            victim.pinned,
            victim.content,
            victim.updatedAt,
            OsTime.local()
        )
        saveTrashedNote(trashed)
        var nextTrash: Array<TrashedNoteItem> = [trashed]
        for (oldT in this.trash) {
            if (oldT.id != targetId) {
                nextTrash.add(oldT)
            }
        }
        this.trash = nextTrash

        var kept: Array<NoteItem> = []
        for (candidate in this.notes) {
            if (candidate.id != targetId) {
                kept.add(candidate)
            }
        }
        this.notes = kept
        this.selectedNoteId = if (kept.size() > 0) kept[0].id else ""
        this.noteEditorRev = this.noteEditorRev + 1
        OsState.set("note.selected", this.selectedNoteId)
        saveStoredNotes(this.notes)
        this.showToast("Đã chuyển ghi chú vào thùng rác", Tone.WARN)
    }

    fun restoreTrashedNote(id: String) {
        var remaining: Array<TrashedNoteItem> = []
        for (t in this.trash) {
            if (t.id == id) {
                val restored = NoteItem(t.id, t.title, t.category, t.pinned, t.content, OsTime.local())
                this.notes.add(restored)
                this.selectedNoteId = t.id
                this.noteEditorRev = this.noteEditorRev + 1
                OsState.set("note.selected", t.id)
                removeTrashedNote(t.id)
                saveStoredNotes(this.notes)
                this.showToast("Đã khôi phục ghi chú: " + t.title, Tone.INFO)
            } else {
                remaining.add(t)
            }
        }
        this.trash = remaining
    }

    fun purgeTrashedNote(id: String) {
        removeTrashedNote(id)
        var remaining: Array<TrashedNoteItem> = []
        for (t in this.trash) {
            if (t.id != id) {
                remaining.add(t)
            }
        }
        this.trash = remaining
        this.confirmPurgeId = ""
        this.showToast("Đã xóa vĩnh viễn ghi chú", Tone.WARN)
    }

    fun emptyTrash() {
        clearTrashedNotes()
        this.trash = []
        this.confirmEmptyTrashOpen = false
        this.showToast("Đã dọn sạch thùng rác", Tone.INFO)
    }

    fun openNewTaskModal(dateKey: String) {
        this.editingScheduleId = ""
        this.draftTitle = ""
        this.draftNoteId = ""
        this.draftRepeat = "Một lần"
        this.draftPriority = "Trung bình"
        this.draftDetail = ""
        this.draftAction = "Thông báo hệ thống"
        this.draftTargetUrl = ""
        this.draftPayloadJson = "{}"
        this.draftPayloadError = ""
        if (dateKey != "") {
            this.draftDueAt = combineDateAndTime(dateKey, "09:00")
        } else {
            this.draftDueAt = OsTime.addMinutes("", 15)
        }
        this.saveDraftState()
        this.taskModalOpen = true
    }

    fun applyAutomationTemplate(templateKey: String) {
        if (templateKey == "export_docs") {
            this.exportAll()
            return
        }
        this.editingScheduleId = ""
        this.draftNoteId = ""
        this.draftPriority = "Cao"
        this.draftDueAt = OsTime.addMinutes("", 30)
        if (templateKey == "telegram_due") {
            this.draftTitle = "Gửi tin Telegram khi đến hạn"
            this.draftRepeat = "Hàng ngày"
            this.draftAction = "Gửi Telegram"
            this.draftTargetUrl = this.defaultTelegramChatId
            this.draftDetail = "Thông báo tự động qua nhóm Telegram khi tác vụ đến hạn xử lý."
            this.draftPayloadJson = "{\\"source\\":\\"telegram_template\\"}"
        } else {
            this.draftTitle = "Gọi Webhook kèm Payload JSON"
            this.draftRepeat = "Hàng giờ"
            this.draftAction = "Gọi Webhook (Edge Function)"
            this.draftTargetUrl = this.defaultWebhookUrl
            this.draftDetail = "Gửi thông tin định dạng JSON đến địa chỉ Webhook tùy chỉnh."
            this.draftPayloadJson = "{\\"event\\":\\"scheduled_sync\\"}"
        }
        this.draftPayloadError = validateJsonText(this.draftPayloadJson)
        this.saveDraftState()
        this.taskModalOpen = true
    }

    fun scheduleFromSelectedNote() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val note = this.notes[idx]
        val prefillDetail = if (note.content.trim() == "") ("Nhắc từ ghi chú: " + note.title) else OsText.truncate(note.content.trim(), 500, "...")
        this.editingScheduleId = ""
        this.draftTitle = note.title
        this.draftNoteId = note.id
        this.draftDueAt = OsTime.addMinutes("", 15)
        this.draftPriority = "Cao"
        this.draftDetail = prefillDetail
        this.draftAction = "Thông báo hệ thống"
        this.draftTargetUrl = ""
        this.draftPayloadJson = buildNoteRefJson(note.id)
        this.draftPayloadError = ""
        this.saveDraftState()
        this.activeTab = NoteTab.SCHEDULE
        OsState.set("ui.tab", tabToKey(this.activeTab))
        this.taskModalOpen = true
    }

    fun applyPresetMinutes(mins: Int) {
        this.draftDueAt = OsTime.addMinutes("", mins)
        OsState.set("sched.draftDueAt", this.draftDueAt)
    }

    fun resetScheduleDraft() {
        this.editingScheduleId = ""
        this.draftTitle = ""
        this.draftDueAt = OsTime.addMinutes("", 15)
        this.draftRepeat = "Một lần"
        this.draftPriority = "Trung bình"
        this.draftNoteId = ""
        this.draftDetail = ""
        this.draftAction = "Thông báo hệ thống"
        this.draftTargetUrl = ""
        this.draftPayloadJson = "{}"
        this.draftPayloadError = ""
        this.saveDraftState()
    }

    fun editSchedule(id: String) {
        val idx = this.findScheduleById(id)
        if (idx < 0) { return }
        val s = this.schedules[idx]
        val sPayload = if (s.payloadJson == "") "{}" else s.payloadJson
        this.editingScheduleId = s.id
        this.draftTitle = s.title
        this.draftDueAt = s.dueAt
        this.draftRepeat = minutesToRepeatOption(s.repeatMinutes)
        this.draftPriority = s.priority
        this.draftNoteId = s.noteId
        this.draftDetail = s.detail
        this.draftAction = actionTypeToOption(s.actionType)
        this.draftTargetUrl = s.targetUrl
        this.draftPayloadJson = sPayload
        this.draftPayloadError = validateJsonText(sPayload)
        this.saveDraftState()
        this.selectScheduleForInspector(s.id)
        this.taskModalOpen = true
    }

    fun saveScheduleDraft() {
        val cleanTitle = this.draftTitle.trim()
        if (cleanTitle == "") {
            this.showToast("Vui lòng nhập tiêu đề tác vụ", Tone.WARN)
            return
        }
        val cleanDue = this.draftDueAt.trim()
        if (!OsTime.isValid(cleanDue)) {
            this.showToast("Thời gian phải đúng định dạng YYYY-MM-DD HH:mm", Tone.ERROR)
            return
        }
        val actType = actionOptionToType(this.draftAction)
        val cleanTarget = this.draftTargetUrl.trim()
        if (actType == "webhook" && cleanTarget == "") {
            this.showToast("Tác vụ Webhook cần nhập URL đích", Tone.WARN)
            return
        }
        if (actType == "telegram" && cleanTarget == "") {
            this.showToast("Tác vụ Telegram cần nhập Chat ID", Tone.WARN)
            return
        }
        val jsonErr = validateJsonText(this.draftPayloadJson)
        if (jsonErr != "") {
            this.draftPayloadError = jsonErr
            this.showToast(jsonErr, Tone.ERROR)
            return
        }
        var cleanPayload = this.draftPayloadJson.trim()
        if (cleanPayload == "") {
            cleanPayload = if (this.draftNoteId != "") buildNoteRefJson(this.draftNoteId) else "{}"
        }
        val repMins = repeatOptionToMinutes(this.draftRepeat)
        var savedId = this.editingScheduleId

        if (this.editingScheduleId != "") {
            for (s in this.schedules) {
                if (s.id == this.editingScheduleId) {
                    s.title = cleanTitle
                    s.dueAt = cleanDue
                    s.repeatMinutes = repMins
                    s.priority = this.draftPriority
                    s.noteId = this.draftNoteId
                    s.detail = this.draftDetail
                    s.done = false
                    s.actionType = actType
                    s.targetUrl = cleanTarget
                    s.payloadJson = cleanPayload
                    s.queueStatus = "queued"
                    enqueueScheduleItem(s)
                }
            }
            this.showToast("Đã cập nhật tác vụ hẹn giờ: " + cleanTitle)
        } else {
            val newId = this.nextId("s")
            savedId = newId
            val created = ScheduleItem(
                newId,
                cleanTitle,
                cleanDue,
                repMins,
                this.draftPriority,
                this.draftNoteId,
                false,
                this.draftDetail,
                actType,
                cleanTarget,
                cleanPayload,
                "queued",
                "",
                ""
            )
            this.schedules.add(created)
            enqueueScheduleItem(created)
            this.showToast("Đã thêm vào hàng đợi lúc " + cleanDue)
        }

        applyQueueSnapshot(this.schedules)
        saveStoredSchedules(this.schedules)
        this.lastSyncAt = extractTimePart(OsTime.local())
        if (savedId != "") {
            this.selectScheduleForInspector(savedId)
        }
        this.resetScheduleDraft()
        this.taskModalOpen = false
    }

    fun toggleScheduleDone(id: String) {
        for (s in this.schedules) {
            if (s.id == id) {
                s.done = !s.done
                if (s.done) {
                    s.queueStatus = "cancelled"
                    OsSchedule.cancel(id)
                } else {
                    s.queueStatus = "queued"
                    enqueueScheduleItem(s)
                }
                saveStoredSchedules(this.schedules)
                return
            }
        }
    }

    fun setScheduleActive(id: String, active: Bool) {
        for (s in this.schedules) {
            if (s.id == id) {
                s.done = !active
                if (active) {
                    s.queueStatus = "queued"
                    enqueueScheduleItem(s)
                } else {
                    s.queueStatus = "cancelled"
                    OsSchedule.cancel(id)
                }
                saveStoredSchedules(this.schedules)
                return
            }
        }
    }

    fun snoozeSchedule(id: String, mins: Int) {
        for (s in this.schedules) {
            if (s.id == id) {
                val nextDue = OsTime.addMinutes("", mins)
                s.dueAt = nextDue
                s.done = false
                s.queueStatus = "queued"
                enqueueScheduleItem(s)
                saveStoredSchedules(this.schedules)
                if (this.selectedScheduleId == id) {
                    this.inspDueAt = nextDue
                }
                this.showToast("Đã hoãn lịch tới " + nextDue)
                return
            }
        }
    }

    fun runDraftTest() {
        val jsonErr = validateJsonText(this.draftPayloadJson)
        if (jsonErr != "") {
            this.draftPayloadError = jsonErr
            this.showToast(jsonErr, Tone.ERROR)
            return
        }
        if (this.editingScheduleId != "") {
            this.runScheduleNow(this.editingScheduleId)
            return
        }
        val cleanTitle = this.draftTitle.trim()
        if (cleanTitle == "") {
            this.showToast("Vui lòng nhập tiêu đề tác vụ trước khi chạy thử", Tone.WARN)
            return
        }
        val actType = actionOptionToType(this.draftAction)
        val cleanTarget = this.draftTargetUrl.trim()
        if (actType == "webhook" && cleanTarget == "") {
            this.showToast("Tác vụ Webhook cần nhập URL đích", Tone.WARN)
            return
        }
        if (actType == "telegram" && cleanTarget == "") {
            this.showToast("Tác vụ Telegram cần nhập Chat ID", Tone.WARN)
            return
        }
        this.showToast("Dữ liệu hợp lệ. Hãy lưu tác vụ để chạy thử ngay.")
    }

    fun runScheduleNow(id: String) {
        val ok = OsSchedule.runNow(id)
        var targetTitle: String = id
        var targetAction: String = "notify"
        for (s in this.schedules) {
            if (s.id == id) {
                targetTitle = s.title
                targetAction = s.actionType
                if (ok) {
                    s.queueStatus = "running"
                } else {
                    s.queueStatus = "failed"
                    s.lastRunResult = "Không thể kích hoạt tác vụ"
                }
            }
        }
        if (!ok) {
            this.recordLog(id, targetTitle, targetAction, "failed", "Không kích hoạt được tác vụ ngay lúc này")
            saveStoredSchedules(this.schedules)
            this.showToast("Không kích hoạt được tác vụ ngay lúc này", Tone.ERROR)
            return
        }
        applyQueueSnapshot(this.schedules)
        this.recordLog(id, targetTitle, targetAction, "running", "Đã kích hoạt chạy thủ công")
        saveStoredSchedules(this.schedules)
        this.lastSyncAt = extractTimePart(OsTime.local())
        this.showToast("Đã gửi yêu cầu chạy Edge Function cho tác vụ")
    }

    fun syncQueueStatuses() {
        val updated = applyQueueSnapshot(this.schedules)
        for (s in this.schedules) {
            if (s.queueStatus == "failed" || s.queueStatus == "succeeded") {
                this.recordLog(s.id, s.title, s.actionType, s.queueStatus, s.lastRunResult)
            }
        }
        saveStoredSchedules(this.schedules)
        this.lastSyncAt = extractTimePart(OsTime.local())
        this.showToast("Đã đồng bộ trạng thái hàng đợi (" + updated.toString() + " tác vụ)")
    }

    fun deleteSchedule(id: String) {
        var kept: Array<ScheduleItem> = []
        for (s in this.schedules) {
            if (s.id != id) {
                kept.add(s)
            }
        }
        this.schedules = kept
        OsSchedule.cancel(id)
        if (this.editingScheduleId == id) {
            this.resetScheduleDraft()
        }
        if (this.selectedScheduleId == id) {
            if (kept.size() > 0) {
                this.selectScheduleForInspector(kept[0].id)
            } else {
                this.selectedScheduleId = ""
            }
        }
        saveStoredSchedules(this.schedules)
        this.showToast("Đã xóa lịch hẹn", Tone.WARN)
    }

    fun openLinkedNote(noteId: String) {
        if (noteId == "") { return }
        this.selectNote(noteId)
        this.activeTab = NoteTab.NOTES
        OsState.set("ui.tab", tabToKey(this.activeTab))
    }

    fun exportAll() {
        val outPath = exportWorkspaceMarkdown(this.notes, this.schedules)
        this.showToast("Đã xuất ra ~/" + outPath)
    }
}
`;

const MAIN_ATL = `// Lịch & Tự động hóa — viết 100% bằng Autolang Design System kèm hàng đợi Edge Function
@import("std/json")
@import("lib/models")
@import("lib/storage")
@import("lib/state")
@import("os/keyboard")
@import("os/editor")
@import("ui/navigation")
@import("ui/forms")
@import("ui/data")
@import("ui/overlay")
@import("ui/editor")
@import("ui/calendar")

class NoteScheduleApp extends Application {
    var ws: NoteWorkspace = NoteWorkspace()

    constructor() {
        super()
        this.ws.init()
    }

    @override
    fun onCreate() {
        Os.log("Khởi chạy Lịch & Tự động hóa (Autolang)")
        OsKeyboard.register("note.new", "Ctrl+N")
        OsKeyboard.register("note.quick", "Ctrl+K")
        OsKeyboard.register("note.export", "Ctrl+Shift+E")
        OsKeyboard.register("note.tab.notes", "Alt+1")
        OsKeyboard.register("note.tab.sched", "Alt+2")
        OsKeyboard.register("note.tab.auto", "Alt+3")
        OsKeyboard.register("note.tab.logs", "Alt+4")
        OsKeyboard.register("note.tab.trash", "Alt+5")
        if (this.ws.liveRefreshEnabled) {
            OsTimer.setInterval("note.clock", 30000)
        }
    }

    @override
    fun onTimer(id: String) {
        if (id == "note.clock") {
            this.ws.clockTick = this.ws.clockTick + 1
            if (applyQueueSnapshot(this.ws.schedules) > 0) {
                saveStoredSchedules(this.ws.schedules)
                this.ws.lastSyncAt = extractTimePart(OsTime.local())
            }
        }
    }

    @override
    fun onShortcut(id: String) {
        when (id) {
            "note.new" -> {
                this.ws.setTab("tab.notes")
                this.ws.createNewNote()
            }
            "note.quick" -> {
                this.ws.quickSearchOpen = !this.ws.quickSearchOpen
            }
            "note.export" -> this.ws.exportAll()
            "note.tab.notes" -> this.ws.setTab("tab.notes")
            "note.tab.sched" -> this.ws.setTab("tab.schedule")
            "note.tab.auto" -> this.ws.setTab("tab.automation")
            "note.tab.logs" -> this.ws.setTab("tab.logs")
            "note.tab.trash" -> this.ws.setTab("tab.trash")
            else -> {}
        }
    }

    fun filteredNotes(): Array<NoteItem> {
        val needle = this.ws.noteSearch.trim().toLowerCase()
        var pinnedList: Array<NoteItem> = []
        var normalList: Array<NoteItem> = []
        for (n in this.ws.notes) {
            val catOk = this.ws.noteCategory == "Tất cả" || n.category == this.ws.noteCategory
            val textOk = needle == "" || n.title.toLowerCase().contains(needle) || n.content.toLowerCase().contains(needle)
            if (catOk && textOk) {
                if (n.pinned) {
                    pinnedList.add(n)
                } else {
                    normalList.add(n)
                }
            }
        }
        var out: Array<NoteItem> = []
        for (p in pinnedList) {
            out.add(p)
        }
        for (k in normalList) {
            out.add(k)
        }
        return out
    }

    fun buildNoteCard(item: NoteItem): Widget {
        val isSel = item.id == this.ws.selectedNoteId
        val borderCol = if (isSel) Theme.ACCENT else Theme.BORDER
        val titlePrefix = if (item.pinned) "Ghim · " else ""
        val excerpt = previewText(item.content, 110)

        return Column([
            Text(titlePrefix + item.title, Modifier(fontWeight = "600", fontSize = 13, color = Theme.TEXT)),
            Row([
                Tag(label = item.category, tone = if (item.category == "Ý tưởng") Tone.WARN else Tone.INFO),
                Spacer(Modifier(fill = 1)),
                Muted(formatDisplayDateTime(item.updatedAt))
            ], gap = 6),
            Muted(excerpt)
        ], gap = 6, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = borderCol, rounded = 12, padding = 12), onClick = { this.ws.selectNote(item.id) }, id = "note.card." + item.id)
    }

    fun renderNoteCategoryChip(label: String): Widget {
        val isAct = this.ws.noteCategory == label
        return Chip(
            label = label,
            selected = isAct,
            onClick = { this.ws.setNoteCategory(label) }
        )
    }

    fun buildNotesTopBar(): Widget {
        return Toolbar([
            Breadcrumb(
                items = [
                    BreadcrumbItem("bc.notes.root", "Ghi chú"),
                    BreadcrumbItem("bc.notes.cur", "Tất cả ghi chú")
                ],
                onSelect = { id -> if (id == "bc.notes.root") { this.ws.setNoteCategory("Tất cả") } }
            ),
            SearchBar(
                value = this.ws.noteSearch,
                placeholder = "Tìm ghi chú...",
                modifier = Modifier(fill = 1),
                id = "note.search.bar",
                shortcut = "Ctrl+K",
                onShortcut = { this.ws.quickSearchOpen = true },
                onChange = { next -> this.ws.setNoteSearch(next) }
            ),
            Button(label = "Xuất ra ~/Documents", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, icon = "download", onClick = { this.ws.exportAll() }),
            Button(label = "+ Tạo ghi chú mới", tone = ButtonTone.PRIMARY, size = ButtonSize.SM, onClick = { this.ws.createNewNote() })
        ], gap = 8)
    }

    fun buildNotesPane(): Widget {
        val list = this.filteredNotes()
        val pSize = if (this.ws.pageSize < 4) 10 else this.ws.pageSize
        val totalNotes = list.size()
        var totalPages = (totalNotes + pSize - 1) / pSize
        if (totalPages < 1) { totalPages = 1 }
        if (this.ws.notePage > totalPages) { this.ws.notePage = totalPages }
        if (this.ws.notePage < 1) { this.ws.notePage = 1 }
        val startIdx = (this.ws.notePage - 1) * pSize
        var endIdx = startIdx + pSize
        if (endIdx > totalNotes) { endIdx = totalNotes }

        var cardWidgets: Widget[] = []
        var i: Int = startIdx
        while (i < endIdx) {
            cardWidgets.add(this.buildNoteCard(list[i]))
            i = i + 1
        }
        if (cardWidgets.size() == 0) {
            cardWidgets.add(EmptyState(
                title = "Không có ghi chú phù hợp",
                description = "Thử đổi từ khóa tìm kiếm hoặc tạo ghi chú mới.",
                actionLabel = "+ Tạo ghi chú mới",
                onAction = { this.ws.createNewNote() }
            ))
        }

        val listCol = Column([
            Wrap([
                this.renderNoteCategoryChip("Tất cả"),
                this.renderNoteCategoryChip("Công việc"),
                this.renderNoteCategoryChip("Ý tưởng"),
                this.renderNoteCategoryChip("Tự động hóa")
            ], gap = 6),
            Scroll(height = 430, children = cardWidgets),
            Pagination(
                page = this.ws.notePage,
                totalPages = totalPages,
                totalItems = totalNotes,
                id = "note.list.pager",
                onChange = { next -> this.ws.notePage = parseSmallInt(next, 1) }
            )
        ], gap = 10, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 12))

        val idx = this.ws.selectedNoteIndex()
        var editorCol: Widget = Column([
            EmptyState(
                title = "Chưa có ghi chú nào được chọn",
                description = "Chọn một ghi chú ở danh sách bên trái hoặc bắt đầu nhanh từ các mẫu có sẵn.",
                actionLabel = "+ Tạo ghi chú đầu tiên",
                onAction = { this.ws.createNewNote() }
            ),
            Wrap([
                Button(label = "Ghi chú họp", tone = ButtonTone.SECONDARY, size = ButtonSize.SM, onClick = { this.ws.createNoteFromTemplate("meeting") }),
                Button(label = "Checklist", tone = ButtonTone.SECONDARY, size = ButtonSize.SM, onClick = { this.ws.createNoteFromTemplate("checklist") }),
                Button(label = "Cấu hình Webhook", tone = ButtonTone.SECONDARY, size = ButtonSize.SM, onClick = { this.ws.createNoteFromTemplate("webhook") })
            ], gap = 8)
        ], gap = 12, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 20))

        if (idx >= 0) {
            val active = this.ws.notes[idx]
            val actId = safeShortId(active.id, 16)
            val stats = OsText.stats(active.content)

            val contentWidget: Widget = if (this.ws.notePreviewMode) {
                Column([
                    Row([
                        Muted("Chế độ xem trước Markdown"),
                        Spacer(Modifier(fill = 1)),
                        Button(
                            label = "Soạn thảo",
                            tone = ButtonTone.PRIMARY,
                            size = ButtonSize.SM,
                            onClick = { this.ws.notePreviewMode = false }
                        )
                    ], gap = 6, noWrap = true),
                    Scroll(height = 330, children = [
                        if (active.content.trim() == "") Muted("Chưa có nội dung để xem trước.") else Markdown(active.content)
                    ])
                ], gap = 8)
            } else {
                RichTextEditor(
                    label = "",
                    value = active.content,
                    placeholder = "Viết nội dung ghi chú tại đây (hỗ trợ Markdown)...",
                    height = 340,
                    id = "note.rt." + actId + "." + this.ws.noteEditorRev.toString(),
                    extraActions = [
                        EditorAction("Mã nguồn", "\\n\`\`\`json\\n{\\n  \\"key\\": \\"value\\"\\n}\\n\`\`\`", "code", "Chèn khối mã nguồn"),
                        EditorAction("Checklist", "\\n- [ ] Mục cần thực hiện", "list-checks", "Chèn danh sách công việc"),
                        EditorAction("Trích dẫn", "\\n> Trích dẫn hoặc lưu ý quan trọng", "quote", "Chèn trích dẫn"),
                        EditorAction("Bảng", "\\n| Hạng mục | Trạng thái | Ghi chú |\\n| --- | --- | --- |\\n| Mục 1 | Đang xử lý | |", "table", "Chèn bảng"),
                        EditorAction("Liên kết", " [Tên liên kết](https://example.com)", "link", "Chèn liên kết")
                    ],
                    trailingActions = [
                        Button(label = "Định dạng", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.formatSelectedMarkdown() }),
                        Button(
                            label = "Xem trước",
                            tone = ButtonTone.OUTLINE,
                            size = ButtonSize.SM,
                            onClick = { this.ws.notePreviewMode = true }
                        )
                    ],
                    onChange = { next -> this.ws.updateSelectedContent(next) }
                )
            }

            editorCol = Column([
                Row([
                    Input(
                        label = "",
                        value = active.title,
                        placeholder = "Nhập tiêu đề ghi chú...",
                        modifier = Modifier(fill = 1, fontSize = 18, fontWeight = "600"),
                        id = "note.title." + actId,
                        onChange = { next -> this.ws.updateSelectedTitle(next) }
                    ),
                    Button(
                        label = "Đặt lịch",
                        tone = ButtonTone.OUTLINE,
                        size = ButtonSize.SM,
                        icon = "calendar",
                        onClick = { this.ws.scheduleFromSelectedNote() }
                    ),
                    IconButton(
                        icon = if (active.pinned) "pin-off" else "pin",
                        label = if (active.pinned) "Bỏ ghim" else "Ghim",
                        tone = if (active.pinned) ButtonTone.PRIMARY else ButtonTone.GHOST,
                        size = ButtonSize.SM,
                        onClick = { this.ws.togglePinSelected() }
                    ),
                    IconButton(
                        icon = "copy",
                        label = "Nhân bản",
                        tone = ButtonTone.GHOST,
                        size = ButtonSize.SM,
                        onClick = { this.ws.duplicateSelectedNote() }
                    ),
                    IconButton(
                        icon = "trash",
                        label = "Xóa",
                        tone = ButtonTone.GHOST,
                        size = ButtonSize.SM,
                        modifier = Modifier(color = Theme.DANGER),
                        onClick = { this.ws.deleteSelectedNote() }
                    )
                ], gap = 6),
                Row([
                    Muted("Cập nhật lúc: " + formatDisplayDateTime(active.updatedAt)),
                    Tag(label = active.category, tone = if (active.category == "Ý tưởng") Tone.WARN else Tone.INFO)
                ], gap = 8),
                contentWidget,
                Row([
                    Muted(stats.lines.toString() + " dòng  ·  " + stats.words.toString() + " từ  ·  " + stats.chars.toString() + " ký tự"),
                    Spacer(Modifier(fill = 1)),
                    Muted("Tự động lưu")
                ], gap = 8)
            ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 16))
        }

        return Split(first = listCol, second = editorCol, ratio = 32, direction = SplitDirection.HORIZONTAL, height = 540, gap = 12, minFirstWidth = 280, maxFirstWidth = 340)
    }

    fun countSchedulesUpcoming(): Int {
        var total: Int = 0
        for (s in this.ws.schedules) {
            if (!s.done && !isScheduleOverdue(s)) { total = total + 1 }
        }
        return total
    }

    fun countSchedulesOverdue(): Int {
        var total: Int = 0
        for (s in this.ws.schedules) {
            if (!s.done && isScheduleOverdue(s)) { total = total + 1 }
        }
        return total
    }

    fun countSchedulesDone(): Int {
        var total: Int = 0
        for (s in this.ws.schedules) {
            if (s.done) { total = total + 1 }
        }
        return total
    }

    fun filteredSchedules(): Array<ScheduleItem> {
        val needle = this.ws.scheduleSearch.trim().toLowerCase()
        val chFilter = this.ws.scheduleChannelFilter
        var out: Array<ScheduleItem> = []
        for (s in this.ws.schedules) {
            val overdue = isScheduleOverdue(s)
            val filterOk = when (this.ws.scheduleFilter) {
                "Sắp tới" -> (!s.done && !overdue)
                "Quá hạn" -> (!s.done && overdue)
                "Đã xong" -> s.done
                else -> true
            }
            val channelOk = when (chFilter) {
                "Thông báo" -> s.actionType == "notify"
                "Webhook" -> s.actionType == "webhook"
                "Telegram" -> s.actionType == "telegram"
                else -> true
            }
            val searchOk = needle == "" || s.title.toLowerCase().contains(needle) || s.detail.toLowerCase().contains(needle) || s.targetUrl.toLowerCase().contains(needle)
            if (filterOk && channelOk && searchOk) {
                out.add(s)
            }
        }
        return out
    }

    fun tasksForDate(dateKey: String): Array<ScheduleItem> {
        var out: Array<ScheduleItem> = []
        for (s in this.ws.schedules) {
            if (extractDatePart(s.dueAt) == dateKey) {
                out.add(s)
            }
        }
        return out
    }

    fun buildKpiCard(label: String, count: Int, hint: String, tone: Tone, filterKey: String): Widget {
        val isActive = this.ws.scheduleFilter == filterKey
        val borderCol = if (isActive) Theme.ACCENT else Theme.BORDER
        return Column([
            Stat(label = label, value = count.toString(), hint = hint, tone = tone),
            Button(
                label = if (isActive) "Đang lọc" else "Xem danh sách",
                tone = if (isActive) ButtonTone.PRIMARY else ButtonTone.GHOST,
                size = ButtonSize.SM,
                modifier = Modifier(fillMaxWidth = true),
                onClick = { this.ws.setScheduleFilter(filterKey) }
            )
        ], gap = 6, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = borderCol, rounded = 12, padding = 10))
    }

    fun renderScheduleRow(item: ScheduleItem): Widget {
        val isSel = item.id == this.ws.selectedScheduleId

        val statusText = scheduleStatusLabel(item)
        val repText = minutesToRepeatOption(item.repeatMinutes)
        val actBadge = actionTypeBadge(item.actionType)
        val qLabel = queueStatusLabel(item.queueStatus)
        val qTone = queueStatusTone(item.queueStatus)

        var actionButtons: Widget[] = [
            Button(label = "Chạy thử ngay", tone = ButtonTone.PRIMARY, size = ButtonSize.SM, icon = "play", onClick = { this.ws.runScheduleNow(item.id) }),
            Button(
                label = "Cài đặt",
                tone = if (isSel) ButtonTone.SECONDARY else ButtonTone.OUTLINE,
                size = ButtonSize.SM,
                onClick = { this.ws.selectScheduleForInspector(item.id) }
            ),
            Button(
                label = if (item.done) "Mở lại" else "Hoàn thành",
                tone = ButtonTone.GHOST,
                size = ButtonSize.SM,
                onClick = { this.ws.toggleScheduleDone(item.id) }
            ),
            Button(label = "Hoãn +15p", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.snoozeSchedule(item.id, 15) })
        ]
        if (item.noteId != "") {
            actionButtons.add(Button(label = "Ghi chú", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.openLinkedNote(item.noteId) }))
        }
        actionButtons.add(Button(label = "Xóa", tone = ButtonTone.GHOST, size = ButtonSize.SM, modifier = Modifier(color = Theme.DANGER), onClick = { this.ws.deleteSchedule(item.id) }))

        var cardChildren: Widget[] = [
            Wrap([
                Badge(label = actBadge, tone = if (item.actionType == "notify") Tone.INFO else Tone.WARN),
                Badge(label = qLabel, tone = qTone),
                Badge(label = item.priority, tone = priorityTone(item.priority))
            ], gap = 6),
            Text(formatDisplayDateTime(item.dueAt) + "  ·  " + statusText + "  ·  " + repText),
            if (item.detail != "") Muted(OsText.truncate(item.detail, 140, "...")) else Muted("Tự động chạy qua hàng đợi Edge Function khi đến giờ hẹn")
        ]
        if (item.targetUrl != "") {
            cardChildren.add(Muted("Đích: " + item.targetUrl))
        }
        if (item.lastRunResult != "") {
            cardChildren.add(Muted("Kết quả gần nhất: " + item.lastRunResult))
        }
        cardChildren.add(Wrap(actionButtons, gap = 6))

        return Card(
            title = item.title,
            children = cardChildren,
            modifier = Modifier(
                background = Theme.SURFACE,
                border = 1,
                borderColor = if (isSel) Theme.ACCENT else Theme.BORDER,
                rounded = 12
            )
        )
    }

    fun buildScheduleInspector(): Widget {
        if (this.ws.selectedScheduleId == "") {
            return Column([
                EmptyState(
                    title = "Chọn một tác vụ để xem chi tiết",
                    description = "Nhấn nút Cài đặt trên thẻ tác vụ bên trái để chỉnh thời gian, kênh gửi và Payload JSON.",
                    actionLabel = "+ Tạo tác vụ mới",
                    onAction = { this.ws.openNewTaskModal("") }
                )
            ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 16))
        }

        val selId = safeShortId(this.ws.selectedScheduleId, 16)
        val curDatePart = extractDatePart(this.ws.inspDueAt)
        val curTimePart = extractTimePart(this.ws.inspDueAt)
        val jsonInvalid = this.ws.inspPayloadError != ""
        val editorHeight = if (this.ws.inspPayloadExpanded) 240 else 135

        var bodyItems: Widget[] = [
            Input(
                label = "Tiêu đề tác vụ",
                value = this.ws.inspTitle,
                placeholder = "Tên tác vụ...",
                id = "insp.title." + selId,
                onChange = { v ->
                    this.ws.inspTitle = v
                    this.ws.setInspectorDirty(true)
                }
            ),
            Row([
                DatePicker(
                    label = "Ngày",
                    value = curDatePart,
                    modifier = Modifier(fill = 1),
                    id = "insp.date." + selId,
                    onChange = { d ->
                        this.ws.inspDueAt = combineDateAndTime(d, curTimePart)
                        this.ws.setInspectorDirty(true)
                    }
                ),
                TimePicker(
                    label = "Giờ",
                    value = curTimePart,
                    modifier = Modifier(fill = 1),
                    id = "insp.time." + selId,
                    onChange = { tm ->
                        this.ws.inspDueAt = combineDateAndTime(curDatePart, tm)
                        this.ws.setInspectorDirty(true)
                    }
                )
            ], gap = 6),
            Input(
                label = "Thời điểm thực hiện (YYYY-MM-DD HH:mm)",
                value = this.ws.inspDueAt,
                placeholder = "2026-12-19 18:00",
                id = "insp.due." + selId,
                onChange = { v ->
                    this.ws.inspDueAt = v
                    this.ws.setInspectorDirty(true)
                }
            ),
            Wrap([
                Chip(label = "+5p", onClick = { this.ws.applyInspectorPresetMinutes(5) }),
                Chip(label = "+15p", onClick = { this.ws.applyInspectorPresetMinutes(15) }),
                Chip(label = "+1 giờ", onClick = { this.ws.applyInspectorPresetMinutes(60) }),
                Chip(label = "+1 ngày", onClick = { this.ws.applyInspectorPresetMinutes(1440) })
            ], gap = 6),
            Row([
                Select(
                    label = "Lặp lại",
                    value = this.ws.inspRepeat,
                    options = ["Một lần", "Hàng giờ", "Hàng ngày", "Hàng tuần", "Hàng tháng"],
                    modifier = Modifier(fill = 1),
                    id = "insp.rep." + selId,
                    onChange = { v ->
                        this.ws.inspRepeat = v
                        this.ws.setInspectorDirty(true)
                    }
                ),
                Select(
                    label = "Ưu tiên",
                    value = this.ws.inspPriority,
                    options = ["Thấp", "Trung bình", "Cao"],
                    modifier = Modifier(fill = 1),
                    id = "insp.pri." + selId,
                    onChange = { v ->
                        this.ws.inspPriority = v
                        this.ws.setInspectorDirty(true)
                    }
                )
            ], gap = 8),
            Select(
                label = "Hành động khi đến giờ",
                value = this.ws.inspAction,
                options = ["Thông báo hệ thống", "Gọi Webhook (Edge Function)", "Gửi Telegram"],
                id = "insp.act." + selId,
                onChange = { v ->
                    this.ws.inspAction = v
                    this.ws.setInspectorDirty(true)
                }
            ),
            Input(
                label = "Đích gọi / Chat ID",
                value = this.ws.inspTargetUrl,
                placeholder = "https://... hoặc Telegram Chat ID",
                id = "insp.url." + selId,
                onChange = { v ->
                    this.ws.inspTargetUrl = v
                    this.ws.setInspectorDirty(true)
                }
            ),
            Row([
                Text("Payload JSON", Modifier(fontWeight = "600", fill = 1)),
                Button(
                    label = if (this.ws.inspPayloadExpanded) "Thu gọn" else "Mở rộng",
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    onClick = { this.ws.inspPayloadExpanded = !this.ws.inspPayloadExpanded }
                ),
                Button(
                    label = "Format JSON",
                    tone = ButtonTone.SECONDARY,
                    size = ButtonSize.SM,
                    onClick = { this.ws.formatInspPayloadJson() }
                )
            ], gap = 6),
            CodeEditor(
                value = this.ws.inspPayloadJson,
                language = "json",
                height = editorHeight,
                wrap = true,
                fontSize = 12,
                id = "insp.json." + selId + "." + this.ws.inspJsonRev.toString(),
                onChange = { v -> this.ws.setInspPayloadJson(v) }
            )
        ]

        if (jsonInvalid) {
            bodyItems.add(Banner(
                tone = Tone.ERROR,
                title = "Lỗi cú pháp JSON",
                message = this.ws.inspPayloadError
            ))
        }

        bodyItems.add(TextArea(
            label = "Ghi chú kèm theo",
            value = this.ws.inspDetail,
            rows = 3,
            placeholder = "Nội dung gửi đi khi đến giờ hẹn...",
            id = "insp.det." + selId,
            onChange = { v ->
                this.ws.inspDetail = v
                this.ws.setInspectorDirty(true)
            }
        ))

        return Column([
            Section(
                title = "Chi tiết & Cài đặt tác vụ",
                subtitle = this.ws.inspTitle,
                children = []
            ),
            Scroll(height = 370, children = bodyItems),
            Divider(),
            Row([
                Button(
                    label = "Chạy thử",
                    tone = ButtonTone.OUTLINE,
                    size = ButtonSize.SM,
                    icon = "play",
                    disabled = jsonInvalid,
                    onClick = { this.ws.runInspectorScheduleNow() }
                ),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "Hủy",
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    onClick = { this.ws.selectScheduleForInspector(this.ws.selectedScheduleId) }
                ),
                Button(
                    label = "Lưu thay đổi",
                    tone = ButtonTone.PRIMARY,
                    size = ButtonSize.SM,
                    icon = "save",
                    disabled = jsonInvalid,
                    onClick = { this.ws.saveInspectorChanges() }
                )
            ], gap = 6)
        ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 14))
    }

    fun renderDayDetailCard(item: ScheduleItem): Widget {
        val repText = minutesToRepeatOption(item.repeatMinutes)
        val statusText = if (item.done) "Hoàn thành" else scheduleStatusLabel(item)

        return Column([
            Row([
                Text(item.title, Modifier(fontWeight = "600", fill = 1)),
                Badge(label = actionTypeBadge(item.actionType), tone = Tone.INFO)
            ], gap = 6),
            Muted(repText + ", " + extractTimePart(item.dueAt)),
            Row([
                Badge(label = statusText, tone = if (item.done) Tone.INFO else scheduleTone(item)),
                Badge(label = item.priority, tone = priorityTone(item.priority)),
                Spacer(Modifier(fill = 1)),
                Button(label = "Chạy", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, onClick = { this.ws.runScheduleNow(item.id) }),
                Button(label = "Sửa", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.editSchedule(item.id) })
            ], gap = 4)
        ], gap = 6, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 10, padding = 10))
    }

    fun buildScheduleTopBar(): Widget {
        val subLabel = if (this.ws.scheduleViewMode == "Danh sách") "Chế độ Danh sách" else "Chế độ Lịch"
        return Toolbar([
            Breadcrumb(
                items = [
                    BreadcrumbItem("bc.sched.root", "Lịch & Tác vụ"),
                    BreadcrumbItem("bc.sched.cur", subLabel)
                ]
            ),
            Spacer(Modifier(fill = 1)),
            Button(label = "Xuất ra ~/Documents", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, icon = "download", onClick = { this.ws.exportAll() }),
            Button(label = "+ Tạo tác vụ mới", tone = ButtonTone.PRIMARY, size = ButtonSize.SM, onClick = { this.ws.openNewTaskModal("") })
        ], gap = 8)
    }

    fun buildSchedulePane(): Widget {
        val viewMode = this.ws.scheduleViewMode
        val todayKey = extractDatePart(OsTime.local())
        val totalAll = this.ws.schedules.size()
        val totalUpcoming = this.countSchedulesUpcoming()
        val totalOverdue = this.countSchedulesOverdue()
        val totalDone = this.countSchedulesDone()

        val modeSwitch = Row([
            SegmentedControl(
                options = ["Danh sách", "Lịch"],
                value = viewMode,
                id = "sched.view.mode",
                onChange = { next -> this.ws.setScheduleViewMode(next) }
            ),
            Spacer(Modifier(fill = 1)),
            Button(label = "<", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, onClick = { this.ws.shiftCalendarMonth(-1) }),
            Button(label = "Hôm nay", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, onClick = { this.ws.setCalendarDate(todayKey) }),
            Button(label = ">", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, onClick = { this.ws.shiftCalendarMonth(1) }),
            Muted(this.ws.calendarMonth)
        ], gap = 6)

        if (viewMode == "Danh sách") {
            val kpiRow = Grid(4, [
                this.buildKpiCard("Tổng tác vụ", totalAll, "Tất cả mục", Tone.INFO, "Tất cả"),
                this.buildKpiCard("Sắp tới", totalUpcoming, "Đang chờ chạy", Tone.INFO, "Sắp tới"),
                this.buildKpiCard("Quá hạn", totalOverdue, "Cần xử lý", Tone.ERROR, "Quá hạn"),
                this.buildKpiCard("Hoàn thành", totalDone, "Đã xong", Tone.INFO, "Đã xong")
            ], gap = 10)

            val list = this.filteredSchedules()
            val pSize = if (this.ws.pageSize < 4) 10 else this.ws.pageSize
            val totalFiltered = list.size()
            var totalPages = (totalFiltered + pSize - 1) / pSize
            if (totalPages < 1) { totalPages = 1 }
            if (this.ws.schedulePage > totalPages) { this.ws.schedulePage = totalPages }
            if (this.ws.schedulePage < 1) { this.ws.schedulePage = 1 }
            val startIdx = (this.ws.schedulePage - 1) * pSize
            var endIdx = startIdx + pSize
            if (endIdx > totalFiltered) { endIdx = totalFiltered }

            var schedWidgets: Widget[] = []
            var i: Int = startIdx
            while (i < endIdx) {
                schedWidgets.add(this.renderScheduleRow(list[i]))
                i = i + 1
            }
            if (schedWidgets.size() == 0) {
                schedWidgets.add(EmptyState(
                    title = "Không có tác vụ trong mục này",
                    description = "Tạo tác vụ mới hoặc đổi bộ lọc để xem các lịch hẹn khác.",
                    actionLabel = "+ Tạo tác vụ mới",
                    onAction = { this.ws.openNewTaskModal("") }
                ))
            }

            val leftList = Column([
                Wrap([
                    Chip(label = "Tất cả (" + totalAll.toString() + ")", selected = this.ws.scheduleFilter == "Tất cả", onClick = { this.ws.setScheduleFilter("Tất cả") }),
                    Chip(label = "Sắp tới (" + totalUpcoming.toString() + ")", selected = this.ws.scheduleFilter == "Sắp tới", onClick = { this.ws.setScheduleFilter("Sắp tới") }),
                    Chip(label = "Quá hạn (" + totalOverdue.toString() + ")", selected = this.ws.scheduleFilter == "Quá hạn", onClick = { this.ws.setScheduleFilter("Quá hạn") }),
                    Chip(label = "Đã xong (" + totalDone.toString() + ")", selected = this.ws.scheduleFilter == "Đã xong", onClick = { this.ws.setScheduleFilter("Đã xong") })
                ], gap = 6),
                Row([
                    SearchBar(
                        value = this.ws.scheduleSearch,
                        placeholder = "Tìm lịch hẹn...",
                        modifier = Modifier(fill = 2),
                        id = "sched.search.bar",
                        onChange = { next -> this.ws.setScheduleSearch(next) }
                    ),
                    Select(
                        label = "",
                        value = this.ws.scheduleChannelFilter,
                        options = ["Tất cả", "Thông báo", "Webhook", "Telegram"],
                        modifier = Modifier(fill = 1),
                        onChange = { next -> this.ws.setScheduleChannelFilter(next) }
                    ),
                    Button(
                        label = "Đồng bộ hàng đợi",
                        tone = ButtonTone.OUTLINE,
                        size = ButtonSize.SM,
                        icon = "refresh",
                        onClick = { this.ws.syncQueueStatuses() }
                    )
                ], gap = 8),
                Scroll(height = 340, children = schedWidgets),
                Pagination(
                    page = this.ws.schedulePage,
                    totalPages = totalPages,
                    totalItems = totalFiltered,
                    id = "sched.list.pager",
                    onChange = { next -> this.ws.schedulePage = parseSmallInt(next, 1) }
                )
            ], gap = 8)

            val splitPanel = Split(
                first = leftList,
                second = this.buildScheduleInspector(),
                ratio = 55,
                direction = SplitDirection.HORIZONTAL,
                height = 460,
                gap = 12,
                minFirstWidth = 300,
                maxFirstWidth = 720
            )

            return Column([
                modeSwitch,
                kpiRow,
                splitPanel
            ], gap = 10)
        }

        val anchor = this.ws.calendarAnchorDate
        val calMonth = if (this.ws.calendarMonth != "") this.ws.calendarMonth else extractMonthKey(anchor)
        var calEvents: String[] = []
        for (s in this.ws.schedules) {
            calEvents.add(CalendarEvent(
                id = s.id,
                title = s.title,
                date = extractDatePart(s.dueAt),
                time = extractTimePart(s.dueAt),
                tone = scheduleTone(s),
                description = s.detail
            ))
        }

        val calendarPane = Column([
            modeSwitch,
            Calendar(
                month = calMonth,
                selectedDate = anchor,
                events = calEvents,
                id = "sched.cal",
                showNavigation = false,
                onSelectDate = { d -> this.ws.setCalendarDate(d) },
                onMonthChange = { m -> this.ws.setCalendarMonthValue(m) }
            )
        ], gap = 10)

        val selectedTasks = this.tasksForDate(anchor)
        var detailCards: Widget[] = []
        for (task in selectedTasks) {
            detailCards.add(this.renderDayDetailCard(task))
        }
        if (detailCards.size() == 0) {
            detailCards.add(EmptyState(
                title = "Chưa có tác vụ nào",
                description = "Chưa có lịch nào vào ngày " + formatDisplayDate(anchor) + "."
            ))
        }

        val rightDetail = Column([
            Section(
                title = formatDisplayDate(anchor),
                subtitle = selectedTasks.size().toString() + " tác vụ đã lên lịch",
                children = []
            ),
            Button(
                label = "+ Thêm lịch ngày này",
                tone = ButtonTone.OUTLINE,
                size = ButtonSize.SM,
                modifier = Modifier(fillMaxWidth = true),
                onClick = { this.ws.openNewTaskModal(anchor) }
            ),
            Scroll(height = 300, children = detailCards),
            Button(
                label = "Đồng bộ hàng đợi",
                tone = ButtonTone.SECONDARY,
                size = ButtonSize.SM,
                icon = "refresh",
                modifier = Modifier(fillMaxWidth = true),
                onClick = { this.ws.syncQueueStatuses() }
            )
        ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 14))

        return Split(first = calendarPane, second = rightDetail, ratio = 68, direction = SplitDirection.HORIZONTAL, height = 460, gap = 12, minFirstWidth = 360, maxFirstWidth = 820)
    }

    fun buildAutomationTopBar(): Widget {
        return Toolbar([
            Breadcrumb(
                items = [
                    BreadcrumbItem("bc.auto.root", "Tự động hóa"),
                    BreadcrumbItem("bc.auto.cur", "Quy trình & Mẫu")
                ]
            ),
            SearchBar(
                value = this.ws.automationSearch,
                placeholder = "Tìm quy trình...",
                modifier = Modifier(fill = 1),
                id = "auto.search.bar",
                shortcut = "Ctrl+K",
                onShortcut = { this.ws.quickSearchOpen = true },
                onChange = { next -> this.ws.automationSearch = next }
            ),
            Button(label = "Cấu hình Webhook", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, icon = "settings", onClick = { this.ws.webhookConfigOpen = true }),
            Button(label = "+ Tạo quy trình mới", tone = ButtonTone.PRIMARY, size = ButtonSize.SM, onClick = { this.ws.openNewTaskModal("") })
        ], gap = 8)
    }

    fun buildAutomationPane(): Widget {
        val needle = this.ws.automationSearch.trim().toLowerCase()
        var activeCards: Widget[] = []
        for (s in this.ws.schedules) {
            val sActive = !s.done
            val matchText = needle == "" || s.title.toLowerCase().contains(needle) || actionChannelTag(s.actionType).toLowerCase().contains(needle)
            if (matchText) {
                val freqBadge = minutesToRepeatOption(s.repeatMinutes) + " · " + extractTimePart(s.dueAt)
                val statusLine = if (sActive) ("Hoạt động" + (if (s.lastRunAt != "") " · Đã chạy " + s.lastRunAt else " · Chờ kích hoạt")) else "Tạm dừng"
                activeCards.add(Column([
                    Row([
                        Text(s.title, Modifier(fontWeight = "600", fontSize = 14, fill = 1)),
                        Switch(
                            label = "",
                            checked = sActive,
                            id = "auto.toggle." + s.id,
                            onChange = { checked -> this.ws.setScheduleActive(s.id, checked) }
                        )
                    ], gap = 8),
                    Row([
                        Badge(label = freqBadge, tone = if (s.actionType == "notify") Tone.INFO else Tone.WARN)
                    ], gap = 4),
                    Muted(statusLine),
                    Divider(),
                    Row([
                        Tag(label = actionChannelTag(s.actionType), tone = Tone.INFO),
                        Spacer(Modifier(fill = 1)),
                        Button(label = "Sửa", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.editSchedule(s.id) }),
                        Button(label = "Chạy thử", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, icon = "play", onClick = { this.ws.runScheduleNow(s.id) })
                    ], gap = 6)
                ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 14)))
            }
        }
        val activeSectionContent: Widget = if (activeCards.size() == 0) {
            EmptyState(
                title = "Chưa có quy trình phù hợp",
                description = "Tạo quy trình mới hoặc chọn nhanh từ 3 mẫu tự động hóa bên dưới.",
                actionLabel = "+ Tạo quy trình mới",
                onAction = { this.ws.openNewTaskModal("") }
            )
        } else {
            Grid(2, activeCards, gap = 12)
        }

        val templatesGrid = Grid(3, [
            Column([
                Center([
                    Icon(name = "send", size = 18, color = "#0284C7")
                ], modifier = Modifier(background = "#E0F2FE", rounded = 10, width = 36, height = 36)),
                Text("Gửi tin Telegram khi đến hạn", Modifier(fontWeight = "600", fontSize = 14)),
                Muted("Thông báo tự động qua nhóm Telegram khi tác vụ đến hạn xử lý"),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "+ Dùng mẫu",
                    tone = ButtonTone.SECONDARY,
                    size = ButtonSize.SM,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = { this.ws.applyAutomationTemplate("telegram_due") }
                )
            ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 14)),
            Column([
                Center([
                    Icon(name = "workflow", size = 18, color = "#4F46E5")
                ], modifier = Modifier(background = "#EEF2FF", rounded = 10, width = 36, height = 36)),
                Text("Gọi Webhook kèm Payload JSON", Modifier(fontWeight = "600", fontSize = 14)),
                Muted("Gửi nội dung JSON đến địa chỉ Webhook tùy chỉnh khi sự kiện kích hoạt"),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "+ Dùng mẫu",
                    tone = ButtonTone.SECONDARY,
                    size = ButtonSize.SM,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = { this.ws.applyAutomationTemplate("webhook_json") }
                )
            ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 14)),
            Column([
                Center([
                    Icon(name = "download", size = 18, color = "#059669")
                ], modifier = Modifier(background = "#ECFDF5", rounded = 10, width = 36, height = 36)),
                Text("Xuất ghi chú ra ~/Documents", Modifier(fontWeight = "600", fontSize = 14)),
                Muted("Tự động sao lưu và xuất toàn bộ ghi chú cùng lịch hẹn ra thư mục cá nhân"),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "+ Dùng mẫu",
                    tone = ButtonTone.SECONDARY,
                    size = ButtonSize.SM,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = { this.ws.applyAutomationTemplate("export_docs") }
                )
            ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 14))
        ], gap = 12)

        return Scroll(height = 550, children = [
            Column([
                Section(
                    title = "Quy trình đang hoạt động",
                    subtitle = this.ws.schedules.size().toString() + " quy trình trong hệ thống",
                    children = [activeSectionContent]
                ),
                Section(
                    title = "Mẫu tự động hóa nhanh",
                    subtitle = "Khởi tạo nhanh quy trình chuẩn chỉ với một bước",
                    children = [templatesGrid]
                )
            ], gap = 16)
        ])
    }

    fun buildLogsTopBar(): Widget {
        return Toolbar([
            Breadcrumb(
                items = [
                    BreadcrumbItem("bc.logs.root", "Nhật ký Edge"),
                    BreadcrumbItem("bc.logs.cur", "Lịch sử thực thi")
                ]
            ),
            SearchBar(
                value = this.ws.logSearch,
                placeholder = "Tìm mã lỗi, tác vụ...",
                modifier = Modifier(fill = 1),
                id = "logs.search.bar",
                shortcut = "Ctrl+K",
                onShortcut = { this.ws.quickSearchOpen = true },
                onChange = { v ->
                    this.ws.logSearch = v
                    this.ws.logPage = 1
                }
            ),
            Button(label = "Làm mới", tone = ButtonTone.OUTLINE, size = ButtonSize.SM, icon = "refresh", onClick = { this.ws.syncQueueStatuses() }),
            Button(
                label = "Xóa lịch sử",
                tone = ButtonTone.GHOST,
                size = ButtonSize.SM,
                icon = "trash",
                onClick = { this.ws.confirmClearLogsOpen = true }
            )
        ], gap = 8)
    }

    fun countLogsByStatus(targetStatus: String): Int {
        var total: Int = 0
        for (lg in this.ws.execLogs) {
            if (lg.status == targetStatus) { total = total + 1 }
        }
        return total
    }

    fun buildLogInspector(logList: Array<ExecLogItem>): Widget {
        var foundIdx: Int = -1
        var i: Int = 0
        while (i < logList.size()) {
            if (logList[i].id == this.ws.selectedLogId) {
                foundIdx = i
            }
            i = i + 1
        }
        if (foundIdx < 0 && logList.size() > 0) {
            foundIdx = 0
        }
        if (foundIdx < 0) {
            return Column([
                EmptyState(
                    title = "Chưa chọn lượt thực thi",
                    description = "Chọn một dòng nhật ký bên trái để xem chi tiết yêu cầu và phản hồi."
                )
            ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 16))
        }

        val lg = logList[foundIdx]
        val lId = safeShortId(lg.id, 16)

        var reqUrl = "Nội bộ hệ thống"
        var reqPayload = "{}"
        val sIdx = this.ws.findScheduleById(lg.scheduleId)
        if (sIdx >= 0) {
            val s = this.ws.schedules[sIdx]
            if (s.targetUrl != "") { reqUrl = s.targetUrl }
            if (s.payloadJson != "") { reqPayload = prettyJsonText(s.payloadJson) }
        }
        val respBody = buildLogResponseJson(lg.status, lg.detail, lg.at)
        val descEntries: Array<DescriptionEntry> = [
            DescriptionEntry("Phương thức", logMethodLabel(lg.actionType)),
            DescriptionEntry("Mã trạng thái", logHttpBadge(lg.status)),
            DescriptionEntry("Loại tác vụ", actionTypeBadge(lg.actionType)),
            DescriptionEntry("Thời điểm", lg.at)
        ]
        val descJson: String = Json.encodeToString(descEntries)

        return Column([
            Row([
                Text(lg.scheduleTitle, Modifier(fontWeight = "600", fontSize = 15, fill = 1)),
                Badge(label = logHttpBadge(lg.status), tone = queueStatusTone(lg.status))
            ], gap = 8),
            Muted("Thực thi lúc: " + lg.at),
            KeyValue(label = "Đích gọi URL", value = reqUrl, mono = true, copyable = true),
            DescriptionList(itemsJson = descJson, columns = 2),
            Row([
                Text("Request Payload", Modifier(fontWeight = "600", fill = 1)),
                Button(
                    label = "Sao chép",
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    onClick = { this.ws.copyToClipboard(reqPayload, "Request Payload") }
                )
            ], gap = 6),
            CodeEditor(
                value = reqPayload,
                language = "json",
                height = 125,
                wrap = true,
                fontSize = 12,
                readOnly = true,
                id = "log.req." + lId
            ),
            Row([
                Text("Response Body", Modifier(fontWeight = "600", fill = 1)),
                Button(
                    label = "Sao chép",
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    onClick = { this.ws.copyToClipboard(respBody, "Response Body") }
                )
            ], gap = 6),
            CodeEditor(
                value = respBody,
                language = "json",
                height = 125,
                wrap = true,
                fontSize = 12,
                readOnly = true,
                id = "log.res." + lId
            ),
            Divider(),
            Row([
                Button(
                    label = "Sao chép JSON",
                    tone = ButtonTone.OUTLINE,
                    size = ButtonSize.SM,
                    icon = "copy",
                    onClick = { this.ws.copyToClipboard(respBody, "JSON phản hồi") }
                ),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "Chạy lại tác vụ",
                    tone = ButtonTone.PRIMARY,
                    size = ButtonSize.SM,
                    icon = "play",
                    disabled = lg.scheduleId == "",
                    onClick = { this.ws.runScheduleNow(lg.scheduleId) }
                )
            ], gap = 8)
        ], gap = 8, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = Theme.BORDER, rounded = 12, padding = 14))
    }

    fun buildLogsPane(): Widget {
        val q = this.ws.logSearch.trim().toLowerCase()
        val sFilter = this.ws.logStatusFilter
        var filtered: Array<ExecLogItem> = []
        for (lg in this.ws.execLogs) {
            val matchText = q == "" || lg.scheduleTitle.toLowerCase().contains(q) || lg.detail.toLowerCase().contains(q) || logHttpBadge(lg.status).toLowerCase().contains(q)
            val matchStat = sFilter == "Tất cả" || lg.status == sFilter
            if (matchText && matchStat) {
                filtered.add(lg)
            }
        }

        val totalAll = this.ws.execLogs.size()
        val totalOk = this.countLogsByStatus("succeeded")
        val totalErr = this.countLogsByStatus("failed")
        val totalRun = this.countLogsByStatus("running")

        val filterBar = Wrap([
            Chip(label = "Tất cả (" + totalAll.toString() + ")", selected = sFilter == "Tất cả", onClick = { this.ws.logStatusFilter = "Tất cả"; this.ws.logPage = 1 }),
            Chip(label = "Thành công (" + totalOk.toString() + ")", selected = sFilter == "succeeded", onClick = { this.ws.logStatusFilter = "succeeded"; this.ws.logPage = 1 }),
            Chip(label = "Thất bại (" + totalErr.toString() + ")", selected = sFilter == "failed", onClick = { this.ws.logStatusFilter = "failed"; this.ws.logPage = 1 }),
            Chip(label = "Đang chạy (" + totalRun.toString() + ")", selected = sFilter == "running", onClick = { this.ws.logStatusFilter = "running"; this.ws.logPage = 1 })
        ], gap = 6)

        val pSize = if (this.ws.pageSize < 4) 10 else this.ws.pageSize
        val totalFiltered = filtered.size()
        var totalPages = (totalFiltered + pSize - 1) / pSize
        if (totalPages < 1) { totalPages = 1 }
        if (this.ws.logPage > totalPages) { this.ws.logPage = totalPages }
        if (this.ws.logPage < 1) { this.ws.logPage = 1 }
        val startIdx = (this.ws.logPage - 1) * pSize
        var endIdx = startIdx + pSize
        if (endIdx > totalFiltered) { endIdx = totalFiltered }

        var logCards: Widget[] = []
        var j: Int = startIdx
        while (j < endIdx) {
            val lg = filtered[j]
            val isSel = lg.id == this.ws.selectedLogId || (this.ws.selectedLogId == "" && j == 0)
            logCards.add(Column([
                Row([
                    Badge(label = logHttpBadge(lg.status), tone = queueStatusTone(lg.status)),
                    Text(lg.scheduleTitle, Modifier(fontWeight = "600", fill = 1)),
                    Button(
                        label = "Chi tiết",
                        tone = if (isSel) ButtonTone.PRIMARY else ButtonTone.GHOST,
                        size = ButtonSize.SM,
                        onClick = { this.ws.selectedLogId = lg.id }
                    )
                ], gap = 8),
                Muted(logMethodLabel(lg.actionType) + " · " + extractTimePart(lg.at) + " · " + actionTypeBadge(lg.actionType) + " · " + queueStatusLabel(lg.status))
            ], gap = 4, modifier = Modifier(background = Theme.SURFACE, border = 1, borderColor = if (isSel) Theme.ACCENT else Theme.BORDER, rounded = 10, padding = 10), onClick = { this.ws.selectedLogId = lg.id }, id = "log.card." + lg.id))
            j = j + 1
        }
        if (logCards.size() == 0) {
            logCards.add(EmptyState(
                title = "Chưa có lịch sử thực thi",
                description = "Chạy thử một tác vụ hoặc bấm Làm mới để đồng bộ kết quả từ Edge Function."
            ))
        }

        val leftCol = Column([
            filterBar,
            Scroll(height = 410, children = logCards),
            Pagination(
                page = this.ws.logPage,
                totalPages = totalPages,
                totalItems = totalFiltered,
                id = "logs.list.pager",
                onChange = { next -> this.ws.logPage = parseSmallInt(next, 1) }
            )
        ], gap = 8)

        return Split(
            first = leftCol,
            second = this.buildLogInspector(filtered),
            ratio = 55,
            direction = SplitDirection.HORIZONTAL,
            height = 540,
            gap = 12,
            minFirstWidth = 300,
            maxFirstWidth = 720
        )
    }

    fun buildTrashTopBar(): Widget {
        return Toolbar([
            Breadcrumb(
                items = [
                    BreadcrumbItem("bc.trash.root", "Thùng rác"),
                    BreadcrumbItem("bc.trash.cur", "Ghi chú đã xóa")
                ]
            ),
            Spacer(Modifier(fill = 1)),
            Button(
                label = "Dọn sạch thùng rác",
                tone = ButtonTone.OUTLINE,
                size = ButtonSize.SM,
                icon = "trash",
                disabled = this.ws.trash.size() == 0,
                onClick = { this.ws.confirmEmptyTrashOpen = true }
            )
        ], gap = 8)
    }

    fun buildTrashPane(): Widget {
        var cards: Widget[] = []
        for (t in this.ws.trash) {
            cards.add(Card(t.title, [
                Row([
                    Tag(t.category, Tone.INFO),
                    Muted("Xóa lúc: " + t.deletedAt),
                    Spacer(Modifier(fill = 1)),
                    Button(
                        label = "Khôi phục",
                        tone = ButtonTone.PRIMARY,
                        size = ButtonSize.SM,
                        onClick = { this.ws.restoreTrashedNote(t.id) }
                    ),
                    Button(
                        label = "Xóa vĩnh viễn",
                        tone = ButtonTone.GHOST,
                        size = ButtonSize.SM,
                        modifier = Modifier(color = Theme.DANGER),
                        onClick = { this.ws.confirmPurgeId = t.id }
                    )
                ], gap = 6)
            ]))
        }
        if (cards.size() == 0) {
            return EmptyState(
                title = "Thùng rác trống",
                description = "Các ghi chú đã xóa sẽ tạm lưu tại đây để bạn khôi phục khi cần."
            )
        }

        return Card("Khôi phục ghi chú đã xóa", [
            Muted("Các ghi chú đã xóa được lưu an toàn để bạn khôi phục khi cần."),
            Scroll(height = 420, children = cards)
        ])
    }

    fun buildTaskModal(): Widget {
        val curDatePart = extractDatePart(this.ws.draftDueAt)
        val curTimePart = extractTimePart(this.ws.draftDueAt)
        val modalTitle = if (this.ws.editingScheduleId != "") "Cập nhật tác vụ" else "Tạo tác vụ mới"
        val jsonInvalid = this.ws.draftPayloadError != ""

        val modalBody = Column([
            Input(
                label = "Tiêu đề nhắc việc",
                value = this.ws.draftTitle,
                placeholder = "Ví dụ: Gửi báo cáo ngày, Đồng bộ dữ liệu...",
                onChange = { next -> this.ws.setDraftTitle(next) }
            ),
            Column([
                Row([
                    DatePicker(
                        label = "Ngày",
                        value = curDatePart,
                        modifier = Modifier(fill = 1),
                        id = "sched.date",
                        onChange = { d -> this.ws.setDraftDueAt(combineDateAndTime(d, curTimePart)) }
                    ),
                    TimePicker(
                        label = "Giờ",
                        value = curTimePart,
                        modifier = Modifier(fill = 1),
                        id = "sched.time",
                        onChange = { tm -> this.ws.setDraftDueAt(combineDateAndTime(curDatePart, tm)) }
                    )
                ], gap = 8),
                Wrap([
                    Button(label = "+5p", tone = ButtonTone.SECONDARY, size = ButtonSize.SM, onClick = { this.ws.applyPresetMinutes(5) }),
                    Button(label = "+15p", tone = ButtonTone.SECONDARY, size = ButtonSize.SM, onClick = { this.ws.applyPresetMinutes(15) }),
                    Button(label = "+1 giờ", tone = ButtonTone.SECONDARY, size = ButtonSize.SM, onClick = { this.ws.applyPresetMinutes(60) }),
                    Button(label = "+1 ngày", tone = ButtonTone.SECONDARY, size = ButtonSize.SM, onClick = { this.ws.applyPresetMinutes(1440) })
                ], gap = 6)
            ], gap = 6),
            Row([
                Select(
                    label = "Lặp lại",
                    value = this.ws.draftRepeat,
                    options = ["Một lần", "Hàng giờ", "Hàng ngày", "Hàng tuần", "Hàng tháng"],
                    modifier = Modifier(fill = 1),
                    onChange = { next -> this.ws.setDraftRepeat(next) }
                ),
                Select(
                    label = "Ưu tiên",
                    value = this.ws.draftPriority,
                    options = ["Cao", "Trung bình", "Thấp"],
                    modifier = Modifier(fill = 1),
                    onChange = { next -> this.ws.setDraftPriority(next) }
                )
            ], gap = 8),
            Select(
                label = "Hành động khi đến giờ",
                value = this.ws.draftAction,
                options = ["Thông báo hệ thống", "Gọi Webhook (Edge Function)", "Gửi Telegram"],
                onChange = { next -> this.ws.setDraftAction(next) }
            ),
            Input(
                label = "Đích gọi / Chat ID",
                value = this.ws.draftTargetUrl,
                placeholder = "https://... hoặc Telegram Chat ID",
                onChange = { next -> this.ws.setDraftTargetUrl(next) }
            ),
            Column([
                Row([
                    Text("Payload JSON", Modifier(fontWeight = "600", fontSize = 12, fill = 1)),
                    Button(label = "Format JSON", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.formatDraftPayloadJson() })
                ], gap = 6),
                TextArea(
                    label = "",
                    value = this.ws.draftPayloadJson,
                    rows = 4,
                    placeholder = "{\\"source\\":\\"note\\"}",
                    id = "task.payload.json",
                    error = this.ws.draftPayloadError,
                    monospace = true,
                    dark = true,
                    onChange = { next -> this.ws.setDraftPayloadJson(next) }
                )
            ], gap = 4),
            Input(
                label = "Ghi chú kèm theo",
                value = this.ws.draftDetail,
                placeholder = "Nội dung gửi đi khi đến giờ hẹn...",
                onChange = { next -> this.ws.setDraftDetail(next) }
            )
        ], gap = 10)

        return Modal(
            title = modalTitle,
            open = this.ws.taskModalOpen,
            onClose = { this.ws.taskModalOpen = false },
            closeId = "task.modal.close",
            maxWidth = 580,
            maxHeight = "85vh",
            scrollable = true,
            children = [modalBody],
            footer = [
                Button(
                    label = "Chạy thử",
                    tone = ButtonTone.OUTLINE,
                    size = ButtonSize.SM,
                    icon = "play",
                    disabled = jsonInvalid,
                    onClick = { this.ws.runDraftTest() }
                ),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "Hủy",
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    onClick = { this.ws.taskModalOpen = false }
                ),
                Button(
                    label = "Lưu tác vụ",
                    tone = ButtonTone.PRIMARY,
                    size = ButtonSize.SM,
                    disabled = jsonInvalid,
                    onClick = { this.ws.saveScheduleDraft() }
                )
            ]
        )
    }

    fun buildWebhookModal(): Widget {
        return Modal(
            title = "Cấu hình Webhook & Telegram mặc định",
            open = this.ws.webhookConfigOpen,
            onClose = { this.ws.webhookConfigOpen = false },
            closeId = "webhook.modal.close",
            maxWidth = 520,
            children = [
                Column([
                    Input(
                        label = "Webhook URL mặc định",
                        value = this.ws.defaultWebhookUrl,
                        placeholder = "https://hooks.example.com/edge",
                        onChange = { next -> this.ws.defaultWebhookUrl = next }
                    ),
                    Input(
                        label = "Telegram Chat ID mặc định",
                        value = this.ws.defaultTelegramChatId,
                        placeholder = "-1001234567890",
                        onChange = { next -> this.ws.defaultTelegramChatId = next }
                    )
                ], gap = 10)
            ],
            footer = [
                Button(label = "Đóng", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.webhookConfigOpen = false }),
                Button(
                    label = "Lưu cấu hình",
                    tone = ButtonTone.PRIMARY,
                    size = ButtonSize.SM,
                    onClick = { this.ws.saveWebhookDefaults(this.ws.defaultWebhookUrl, this.ws.defaultTelegramChatId) }
                )
            ]
        )
    }

    fun buildSettingsModal(): Widget {
        return Modal(
            title = "Cài đặt Lịch & Tự động hóa",
            open = this.ws.settingsOpen,
            onClose = { this.ws.settingsOpen = false },
            closeId = "settings.modal.close",
            maxWidth = 520,
            children = [
                Column([
                    Switch(
                        label = "Tự động đồng bộ hàng đợi mỗi 30 giây",
                        checked = this.ws.liveRefreshEnabled,
                        id = "settings.live",
                        onChange = { enabled -> this.ws.setLiveRefresh(enabled) }
                    ),
                    Select(
                        label = "Số mục mỗi trang",
                        value = this.ws.pageSize.toString(),
                        options = ["6", "10", "20", "40"],
                        id = "settings.pagesize",
                        onChange = { v -> this.ws.setPageSize(parseSmallInt(v, 10)) }
                    ),
                    KeyValue(label = "Phiên bản nút xử lý", value = "Edge Node · v1.4.2", mono = true)
                ], gap = 10)
            ],
            footer = [
                Button(
                    label = "Cấu hình Webhook",
                    tone = ButtonTone.OUTLINE,
                    size = ButtonSize.SM,
                    onClick = {
                        this.ws.settingsOpen = false
                        this.ws.webhookConfigOpen = true
                    }
                ),
                Spacer(Modifier(fill = 1)),
                Button(label = "Đóng", tone = ButtonTone.PRIMARY, size = ButtonSize.SM, onClick = { this.ws.settingsOpen = false })
            ]
        )
    }

    fun buildQuickSearchModal(): Widget {
        val q = this.ws.quickSearchQuery.trim().toLowerCase()
        var results: Widget[] = []
        var nIdx: Int = 0
        while (nIdx < this.ws.notes.size() && results.size() < 5) {
            val n = this.ws.notes[nIdx]
            if (q == "" || n.title.toLowerCase().contains(q)) {
                results.add(Button(
                    label = "Ghi chú: " + n.title,
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = {
                        this.ws.selectNote(n.id)
                        this.ws.setTab("tab.notes")
                        this.ws.quickSearchOpen = false
                    }
                ))
            }
            nIdx = nIdx + 1
        }
        var sIdx: Int = 0
        while (sIdx < this.ws.schedules.size() && results.size() < 10) {
            val s = this.ws.schedules[sIdx]
            if (q == "" || s.title.toLowerCase().contains(q)) {
                results.add(Button(
                    label = "Tác vụ: " + s.title,
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = {
                        this.ws.selectScheduleForInspector(s.id)
                        this.ws.setScheduleViewMode("Danh sách")
                        this.ws.setTab("tab.schedule")
                        this.ws.quickSearchOpen = false
                    }
                ))
            }
            sIdx = sIdx + 1
        }
        if (results.size() == 0) {
            results.add(Muted("Không tìm thấy ghi chú hoặc tác vụ phù hợp."))
        }

        return Modal(
            title = "Tìm kiếm nhanh (Ctrl+K)",
            open = this.ws.quickSearchOpen,
            onClose = { this.ws.quickSearchOpen = false },
            closeId = "quick.modal.close",
            maxWidth = 540,
            children = [
                Column([
                    SearchBar(
                        value = this.ws.quickSearchQuery,
                        placeholder = "Gõ tên ghi chú, tác vụ hoặc quy trình...",
                        id = "quick.search.input",
                        onChange = { next -> this.ws.quickSearchQuery = next }
                    ),
                    Scroll(height = 240, children = results)
                ], gap = 8)
            ],
            footer = [
                Button(label = "Đóng", tone = ButtonTone.GHOST, size = ButtonSize.SM, onClick = { this.ws.quickSearchOpen = false })
            ]
        )
    }

    fun buildConfirmDialogs(): Widget {
        return Column([
            ConfirmDialog(
                title = "Xóa toàn bộ lịch sử thực thi?",
                message = "Thao tác này không thể hoàn tác. Bạn có chắc muốn xóa tất cả bản ghi nhật ký Edge?",
                open = this.ws.confirmClearLogsOpen,
                confirmLabel = "Xóa lịch sử",
                cancelLabel = "Hủy",
                danger = true,
                confirmId = "logs.clear.confirm",
                cancelId = "logs.clear.cancel",
                onConfirm = {
                    clearExecLogs()
                    this.ws.execLogs = []
                    this.ws.selectedLogId = ""
                    this.ws.confirmClearLogsOpen = false
                    this.ws.showToast("Đã xóa lịch sử thực thi tác vụ")
                },
                onCancel = { this.ws.confirmClearLogsOpen = false }
            ),
            ConfirmDialog(
                title = "Dọn sạch thùng rác?",
                message = "Tất cả ghi chú trong thùng rác sẽ bị xóa vĩnh viễn.",
                open = this.ws.confirmEmptyTrashOpen,
                confirmLabel = "Dọn sạch",
                cancelLabel = "Hủy",
                danger = true,
                confirmId = "trash.empty.confirm",
                cancelId = "trash.empty.cancel",
                onConfirm = { this.ws.emptyTrash() },
                onCancel = { this.ws.confirmEmptyTrashOpen = false }
            ),
            ConfirmDialog(
                title = "Xóa vĩnh viễn ghi chú?",
                message = "Ghi chú này sẽ không thể khôi phục sau khi xóa vĩnh viễn.",
                open = this.ws.confirmPurgeId != "",
                confirmLabel = "Xóa vĩnh viễn",
                cancelLabel = "Hủy",
                danger = true,
                confirmId = "trash.purge.confirm",
                cancelId = "trash.purge.cancel",
                onConfirm = { this.ws.purgeTrashedNote(this.ws.confirmPurgeId) },
                onCancel = { this.ws.confirmPurgeId = "" }
            )
        ], gap = 0)
    }

    fun buildNavigationItems(): String[] {
        val tab = this.ws.activeTab
        val schedCount = this.ws.schedules.size().toString()
        val trashCount = this.ws.trash.size()

        var navItems: String[] = [
            NavigationItem(id = "tab.notes", label = "Ghi chú", icon = "notebook"),
            NavigationItem(id = "tab.schedule", label = "Lịch & Tác vụ", icon = "calendar", badge = schedCount),
            NavigationItem(id = "tab.automation", label = "Tự động hóa", icon = "workflow"),
            NavigationItem(id = "tab.logs", label = "Nhật ký Edge", icon = "history")
        ]
        if (trashCount > 0 || tab == NoteTab.TRASH) {
            navItems.add(NavigationItem(id = "tab.trash", label = "Thùng rác", icon = "trash", badge = trashCount.toString()))
        }
        return navItems
    }

    @override
    fun onBuild(): Widget {
        val activeTopBar: Widget = when (this.ws.activeTab) {
            NoteTab.SCHEDULE -> this.buildScheduleTopBar()
            NoteTab.AUTOMATION -> this.buildAutomationTopBar()
            NoteTab.LOGS -> this.buildLogsTopBar()
            NoteTab.TRASH -> this.buildTrashTopBar()
            else -> this.buildNotesTopBar()
        }

        val activeContent: Widget = when (this.ws.activeTab) {
            NoteTab.SCHEDULE -> this.buildSchedulePane()
            NoteTab.AUTOMATION -> this.buildAutomationPane()
            NoteTab.LOGS -> this.buildLogsPane()
            NoteTab.TRASH -> this.buildTrashPane()
            else -> this.buildNotesPane()
        }

        val mainPanel = Column([
            activeTopBar,
            activeContent,
            this.buildTaskModal(),
            this.buildWebhookModal(),
            this.buildSettingsModal(),
            this.buildQuickSearchModal(),
            this.buildConfirmDialogs(),
            Snackbar(
                open = this.ws.snackbarOpen,
                message = this.ws.snackbarMessage,
                tone = this.ws.snackbarTone,
                id = "note.snackbar",
                onDismiss = { this.ws.snackbarOpen = false }
            )
        ], gap = 10)

        val syncClock = if (this.ws.lastSyncAt != "") this.ws.lastSyncAt else extractTimePart(OsTime.local())
        val bottomBar = StatusBar(
            items = ["Edge Function sẵn sàng"],
            right = [
                this.ws.notes.size().toString() + " ghi chú  ·  " + this.ws.schedules.size().toString() + " tác vụ",
                "Đồng bộ lúc " + syncClock
            ],
            dotColor = "#10B981"
        )

        return AdaptiveScaffold(
            id = "note.nav",
            title = "Lịch & Tự động hóa",
            subtitle = "Workspace",
            navigation = this.buildNavigationItems(),
            selected = tabToKey(this.ws.activeTab),
            activeBar = true,
            sidebarFooter = [
                Button(
                    label = "Cài đặt",
                    icon = "settings",
                    tone = ButtonTone.GHOST,
                    size = ButtonSize.SM,
                    id = "note.sidebar.settings",
                    modifier = Modifier(fillMaxWidth = true, textAlign = "left"),
                    onClick = { this.ws.settingsOpen = true }
                )
            ],
            onSelect = { id -> this.ws.setTab(id) },
            body = mainPanel,
            bottomBar = bottomBar
        )
    }
}
`;

export const NOTE_STUDIO_TEMPLATE: ProjectTemplate = {
  id: "note",
  name: "Lịch & Tự động hóa",
  author: "WebOS Admin",
  version: "2.0.1",
  engine: "autolang",
  entry: "main.atl",
  description: "Ứng dụng Lịch & Tự động hóa kèm ghi chú nhiều mục và hàng đợi tác vụ Edge Function (Thông báo, Webhook, Telegram), viết 100% bằng Autolang Design System.",
  fsPaths: ["Documents/**"],
  multiInstance: true,
  supportsMobile: true,
  ui: {
    width: 1180,
    height: 760,
    minWidth: 680,
    minHeight: 500,
  },
  fileAssociations: [
    {
      extensions: ["txt", "md"],
      label: "Mở trong Lịch & Tự động hóa",
      role: "editor",
    },
  ],
  files: {
    "main.atl": MAIN_ATL,
    "lib/models.atl": MODELS_ATL,
    "lib/storage.atl": STORAGE_ATL,
    "lib/state.atl": STATE_ATL,
  },
};
