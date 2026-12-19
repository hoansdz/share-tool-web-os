import type { ProjectTemplate } from "./templates";

const MODELS_ATL = `@import("os/editor")

class NoteItem(
    var id: String,
    var title: String,
    var category: String,
    var pinned: Bool,
    var content: String,
    var updatedAt: String
)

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

class QueueSnapshotItem(
    var id: String,
    var status: String,
    var lastRunAt: String,
    var lastResult: String,
    var lastError: String
)

class TrashedNoteItem(
    var id: String,
    var title: String,
    var category: String,
    var pinned: Bool,
    var content: String,
    var updatedAt: String,
    var deletedAt: String
)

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
    val clean = content.replace("\\n", " ").replace("# ", "").replace("## ", "").trim()
    if (clean == "") { return "Chưa có nội dung..." }
    return OsText.truncate(clean, maxChars, "...")
}

fun repeatOptionToMinutes(opt: String): Int {
    return when (opt) {
        "Hàng giờ" -> 60
        "Hàng ngày" -> 1440
        "Hàng tuần" -> 10080
        else -> 0
    }
}

fun minutesToRepeatOption(mins: Int): String {
    return when (mins) {
        60 -> "Hàng giờ"
        1440 -> "Hàng ngày"
        10080 -> "Hàng tuần"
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

fun queueStatusTone(status: String): Tone {
    return when (status) {
        "failed" -> Tone.ERROR
        "running" -> Tone.WARN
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
`;

const STORAGE_ATL = `@import("std/json")
@import("lib/models")
@import("os/db")
@import("os/schedule")
@import("os/fs")

val NOTES_FILE: String = "notes.json"
val LEGACY_SCHEDULES_FILE: String = "schedules.json"
val SCHEDULES_FILE: String = "schedules-v2.json"
val DB_NOTES: String = "note_notes"
val DB_SCHEDULES: String = "note_schedules"
val DB_TRASH: String = "note_trash"
val DB_LOGS: String = "note_exec_logs"

fun syncNotesToDb(notes: Array<NoteItem>) {
    OsDb.clear(DB_NOTES)
    var i: Int = 0
    while (i < notes.size()) {
        val n = notes[i]
        val nid = n.id + ""
        val payload: String = Json.encodeToString(NoteItem(nid, n.title + "", n.category + "", n.pinned, n.content + "", n.updatedAt + ""))
        OsDb.put(DB_NOTES, nid, payload)
        i = i + 1
    }
}

fun syncSchedulesToDb(items: Array<ScheduleItem>) {
    OsDb.clear(DB_SCHEDULES)
    var i: Int = 0
    while (i < items.size()) {
        val r = items[i]
        val sid = r.id + ""
        val payload: String = Json.encodeToString(ScheduleItem(
            sid, r.title + "", r.dueAt + "", r.repeatMinutes, r.priority + "", r.noteId + "", r.done,
            r.detail + "", r.actionType + "", r.targetUrl + "", r.payloadJson + "", r.queueStatus + "",
            r.lastRunAt + "", r.lastRunResult + ""
        ))
        OsDb.put(DB_SCHEDULES, sid, payload)
        i = i + 1
    }
}

fun loadStoredNotes(): Array<NoteItem> {
    try {
        if (OsDb.count(DB_NOTES) > 0) {
            val rawDb = Json.decodeArrayFromString<NoteItem>(OsDb.list(DB_NOTES))
            var outDb: Array<NoteItem> = []
            var d: Int = 0
            while (d < rawDb.size()) {
                val r = rawDb[d]
                outDb.add(NoteItem(r.id + "", r.title + "", r.category + "", r.pinned, r.content + "", r.updatedAt + ""))
                d = d + 1
            }
            return outDb
        }
    } catch (e) {
    }
    if (!OsData.exists(NOTES_FILE)) { return [] }
    try {
        val raw = Json.decodeArrayFromString<NoteItem>(OsData.readText(NOTES_FILE))
        var out: Array<NoteItem> = []
        var i: Int = 0
        while (i < raw.size()) {
            val r = raw[i]
            out.add(NoteItem(r.id + "", r.title + "", r.category + "", r.pinned, r.content + "", r.updatedAt + ""))
            i = i + 1
        }
        if (out.size() > 0) {
            syncNotesToDb(out)
        }
        return out
    } catch (e) {
        return []
    }
}

fun saveStoredNotes(notes: Array<NoteItem>) {
    syncNotesToDb(notes)
    val payload: String = Json.encodeToString(notes)
    OsData.writeText(NOTES_FILE, payload)
}

fun loadTrashedNotes(): Array<TrashedNoteItem> {
    try {
        val rawJson = OsDb.list(DB_TRASH)
        if (rawJson == "" || rawJson == "[]") { return [] }
        val raw = Json.decodeArrayFromString<TrashedNoteItem>(rawJson)
        var out: Array<TrashedNoteItem> = []
        var i: Int = 0
        while (i < raw.size()) {
            val r = raw[i]
            out.add(TrashedNoteItem(r.id + "", r.title + "", r.category + "", r.pinned, r.content + "", r.updatedAt + "", r.deletedAt + ""))
            i = i + 1
        }
        return out
    } catch (e) {
        return []
    }
}

fun saveTrashedNote(item: TrashedNoteItem) {
    val tid = item.id + ""
    val payload: String = Json.encodeToString(item)
    OsDb.put(DB_TRASH, tid, payload)
}

fun removeTrashedNote(id: String) {
    OsDb.remove(DB_TRASH, id)
}

fun clearTrashedNotes() {
    OsDb.clear(DB_TRASH)
}

fun loadExecLogs(): Array<ExecLogItem> {
    try {
        val rawJson = OsDb.list(DB_LOGS)
        if (rawJson == "" || rawJson == "[]") { return [] }
        val raw = Json.decodeArrayFromString<ExecLogItem>(rawJson)
        var out: Array<ExecLogItem> = []
        var i: Int = 0
        while (i < raw.size()) {
            val r = raw[i]
            out.add(ExecLogItem(r.id + "", r.scheduleId + "", r.scheduleTitle + "", r.actionType + "", r.status + "", r.detail + "", r.at + "", r.timestampMs))
            i = i + 1
        }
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
    val lid = item.id + ""
    val payload: String = Json.encodeToString(item)
    OsDb.put(DB_LOGS, lid, payload)
}

fun clearExecLogs() {
    OsDb.clear(DB_LOGS)
}

fun loadLegacySchedules(): Array<ScheduleItem> {
    if (!OsData.exists(LEGACY_SCHEDULES_FILE)) { return [] }
    try {
        val raw = Json.decodeArrayFromString<LegacyScheduleItem>(OsData.readText(LEGACY_SCHEDULES_FILE))
        var out: Array<ScheduleItem> = []
        var i: Int = 0
        while (i < raw.size()) {
            val r = raw[i]
            val qStatus = if (r.done) "cancelled" else "queued"
            out.add(
                ScheduleItem(
                    r.id + "",
                    r.title + "",
                    r.dueAt + "",
                    r.repeatMinutes,
                    r.priority + "",
                    r.noteId + "",
                    r.done,
                    r.detail + "",
                    "notify",
                    "",
                    "{}",
                    qStatus,
                    "",
                    ""
                )
            )
            i = i + 1
        }
        return out
    } catch (e) {
        return []
    }
}

fun loadStoredSchedules(): Array<ScheduleItem> {
    try {
        if (OsDb.count(DB_SCHEDULES) > 0) {
            val rawDb = Json.decodeArrayFromString<ScheduleItem>(OsDb.list(DB_SCHEDULES))
            var outDb: Array<ScheduleItem> = []
            var d: Int = 0
            while (d < rawDb.size()) {
                val r = rawDb[d]
                val actType = if ((r.actionType + "") == "") "notify" else (r.actionType + "")
                val pJson = if ((r.payloadJson + "") == "") "{}" else (r.payloadJson + "")
                val qStat = if ((r.queueStatus + "") == "") (if (r.done) "cancelled" else "queued") else (r.queueStatus + "")
                outDb.add(
                    ScheduleItem(
                        r.id + "", r.title + "", r.dueAt + "", r.repeatMinutes, r.priority + "", r.noteId + "",
                        r.done, r.detail + "", actType, r.targetUrl + "", pJson, qStat,
                        r.lastRunAt + "", r.lastRunResult + ""
                    )
                )
                d = d + 1
            }
            return outDb
        }
    } catch (e) {
    }
    if (OsData.exists(SCHEDULES_FILE)) {
        try {
            val raw = Json.decodeArrayFromString<ScheduleItem>(OsData.readText(SCHEDULES_FILE))
            var out: Array<ScheduleItem> = []
            var i: Int = 0
            while (i < raw.size()) {
                val r = raw[i]
                val actType = if ((r.actionType + "") == "") "notify" else (r.actionType + "")
                val pJson = if ((r.payloadJson + "") == "") "{}" else (r.payloadJson + "")
                val qStat = if ((r.queueStatus + "") == "") (if (r.done) "cancelled" else "queued") else (r.queueStatus + "")
                out.add(
                    ScheduleItem(
                        r.id + "",
                        r.title + "",
                        r.dueAt + "",
                        r.repeatMinutes,
                        r.priority + "",
                        r.noteId + "",
                        r.done,
                        r.detail + "",
                        actType,
                        r.targetUrl + "",
                        pJson,
                        qStat,
                        r.lastRunAt + "",
                        r.lastRunResult + ""
                    )
                )
                i = i + 1
            }
            if (out.size() > 0) {
                syncSchedulesToDb(out)
            }
            return out
        } catch (e) {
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
    syncSchedulesToDb(items)
    val payload: String = Json.encodeToString(items)
    OsData.writeText(SCHEDULES_FILE, payload)
}

fun enqueueScheduleItem(item: ScheduleItem) {
    val sid = item.id + ""
    val sTitle = item.title + ""
    val sDue = item.dueAt + ""
    val sRep = item.repeatMinutes
    val sDet = item.detail + ""
    val sAct = item.actionType + ""
    val sUrl = item.targetUrl + ""
    val sPayload = if ((item.payloadJson + "") == "") "{}" else (item.payloadJson + "")
    val actEnum = actionTypeToEnum(sAct)
    OsSchedule.enqueue(sid, sTitle, sDue, sRep, sDet, actEnum, sUrl, sPayload)
}

fun syncScheduleAlarms(items: Array<ScheduleItem>) {
    var i: Int = 0
    while (i < items.size()) {
        val s = items[i]
        val sid = s.id
        if (s.done) {
            OsSchedule.cancel(sid)
        } else {
            enqueueScheduleItem(s)
        }
        i = i + 1
    }
}

fun applyQueueSnapshot(items: Array<ScheduleItem>): Int {
    val rawJson = OsSchedule.listJson()
    if (rawJson == "" || rawJson == "[]") { return 0 }
    try {
        val rawSnaps = Json.decodeArrayFromString<QueueSnapshotItem>(rawJson)
        var snaps: Array<QueueSnapshotItem> = []
        var k: Int = 0
        while (k < rawSnaps.size()) {
            val q = rawSnaps[k]
            snaps.add(
                QueueSnapshotItem(
                    q.id + "",
                    q.status + "",
                    q.lastRunAt + "",
                    q.lastResult + "",
                    q.lastError + ""
                )
            )
            k = k + 1
        }
        var updatedCount: Int = 0
        var i: Int = 0
        while (i < items.size()) {
            val sched = items[i]
            val sid = sched.id
            var j: Int = 0
            while (j < snaps.size()) {
                val snap = snaps[j]
                val snapId = snap.id
                if (snapId == sid) {
                    val qStat = snap.status
                    val qRunAt = snap.lastRunAt
                    val qRes = snap.lastResult
                    val qErr = snap.lastError
                    if (qStat != "") {
                        sched.queueStatus = qStat
                    }
                    if (qRunAt != "") {
                        sched.lastRunAt = qRunAt
                    }
                    if (qErr != "") {
                        sched.lastRunResult = qErr
                    } else if (qRes != "") {
                        sched.lastRunResult = qRes
                    }
                    updatedCount = updatedCount + 1
                }
                j = j + 1
            }
            i = i + 1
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
    var i: Int = 0
    while (i < notes.size()) {
        val n = notes[i]
        val nTitle = n.title
        val nCat = n.category
        val nUpd = n.updatedAt
        val nCont = n.content
        val pinTag = if (n.pinned) " [Ghim]" else ""
        md = md + "### " + nTitle + pinTag + "\\n"
        md = md + "- Phân loại: " + nCat + " | Cập nhật: " + nUpd + "\\n\\n"
        md = md + nCont + "\\n\\n---\\n\\n"
        i = i + 1
    }
    md = md + "## Lịch hẹn & Tác vụ tự động (" + schedules.size().toString() + ")\\n\\n"
    var j: Int = 0
    while (j < schedules.size()) {
        val s = schedules[j]
        val sTitle = s.title
        val sDue = s.dueAt
        val sRep = minutesToRepeatOption(s.repeatMinutes)
        val sPri = s.priority
        val sDet = s.detail
        val sActBadge = actionTypeBadge(s.actionType)
        val sQueue = queueStatusLabel(s.queueStatus)
        val mark = if (s.done) "[x]" else "[ ]"
        md = md + "- " + mark + " **" + sTitle + "** — " + sDue + " (" + sRep + ", " + sActBadge + ", " + sQueue + ", Ưu tiên: " + sPri + ")\\n"
        if (sDet != "") {
            md = md + "  - " + sDet + "\\n"
        }
        j = j + 1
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

    var scheduleFilter: String = "Tất cả"
    var scheduleSearch: String = ""
    var schedulePage: Int = 1
    var scheduleViewMode: String = "Lịch"
    var calendarAnchorDate: String = ""

    var automationSearch: String = ""
    var webhookConfigOpen: Bool = false
    var defaultWebhookUrl: String = ""
    var defaultTelegramChatId: String = ""

    var logSearch: String = ""
    var logStatusFilter: String = "Tất cả"
    var pageSize: Int = 10
    var liveRefreshEnabled: Bool = true
    var clockTick: Int = 0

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

    var seq: Int = 10

    fun nextId(prefix: String): String {
        this.seq = this.seq + 1
        OsState.set("seq", this.seq.toString())
        return prefix + "_" + this.seq.toString()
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
        this.calendarAnchorDate = extractDatePart(OsTime.local())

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

        if (OsState.get("seeded") != "1") {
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

    fun setScheduleViewMode(mode: String) {
        this.scheduleViewMode = mode
        OsPreferences.setString("sched_view_mode", mode)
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
        Os.notify("Đã lưu cấu hình Webhook mặc định")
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
    }

    fun recordLog(schedId: String, schedTitle: String, actionType: String, status: String, detail: String) {
        val nowMs = OsTime.now()
        val lid = "log-" + nowMs.toString() + "-" + this.execLogs.size().toString()
        val entry = ExecLogItem(lid, schedId, schedTitle, actionType, status, detail, OsTime.local(), nowMs)
        appendExecLog(entry)
        var next: Array<ExecLogItem> = [entry]
        var i: Int = 0
        while (i < this.execLogs.size() && i < 199) {
            val prev = this.execLogs[i]
            next.add(ExecLogItem(prev.id + "", prev.scheduleId + "", prev.scheduleTitle + "", prev.actionType + "", prev.status + "", prev.detail + "", prev.at + "", prev.timestampMs))
            i = i + 1
        }
        this.execLogs = next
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
        OsState.set("sched.draftPayloadJson", v)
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
        OsState.set("note.selected", id)
        saveStoredNotes(this.notes)
        Os.notify("Đã tạo ghi chú mới")
    }

    fun duplicateSelectedNote() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val src = list[idx]
        val srcTitle = src.title
        val srcCat = src.category
        val srcCont = src.content
        val copyId = this.nextId("n")
        val nowLocal = OsTime.local()
        val copyItem = NoteItem(copyId, srcTitle + " (bản sao)", srcCat, false, srcCont, nowLocal)
        this.notes.add(copyItem)
        this.selectedNoteId = copyId
        OsState.set("note.selected", copyId)
        saveStoredNotes(this.notes)
        Os.notify("Đã nhân bản ghi chú")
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
        saveStoredNotes(this.notes)
        Os.notify("Đã định dạng nội dung ghi chú")
    }

    fun deleteSelectedNote() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val victim = list[idx]
        val targetId = victim.id + ""
        val trashed = TrashedNoteItem(
            targetId,
            victim.title + "",
            victim.category + "",
            victim.pinned,
            victim.content + "",
            victim.updatedAt + "",
            OsTime.local()
        )
        saveTrashedNote(trashed)
        var nextTrash: Array<TrashedNoteItem> = [trashed]
        var t: Int = 0
        while (t < this.trash.size()) {
            val oldT = this.trash[t]
            if ((oldT.id + "") != targetId) {
                nextTrash.add(TrashedNoteItem(oldT.id + "", oldT.title + "", oldT.category + "", oldT.pinned, oldT.content + "", oldT.updatedAt + "", oldT.deletedAt + ""))
            }
            t = t + 1
        }
        this.trash = nextTrash

        var kept: Array<NoteItem> = []
        var i: Int = 0
        while (i < list.size()) {
            val candidate = list[i]
            if (candidate.id != targetId) {
                kept.add(candidate)
            }
            i = i + 1
        }
        this.notes = kept
        this.selectedNoteId = if (kept.size() > 0) kept[0].id else ""
        OsState.set("note.selected", this.selectedNoteId)
        saveStoredNotes(this.notes)
        Os.notify("Đã chuyển ghi chú vào thùng rác", Tone.WARN)
    }

    fun restoreTrashedNote(id: String) {
        var remaining: Array<TrashedNoteItem> = []
        var i: Int = 0
        while (i < this.trash.size()) {
            val t = this.trash[i]
            val tid = t.id + ""
            if (tid == id) {
                val restored = NoteItem(tid, t.title + "", t.category + "", t.pinned, t.content + "", OsTime.local())
                this.notes.add(restored)
                this.selectedNoteId = tid
                OsState.set("note.selected", tid)
                removeTrashedNote(tid)
                saveStoredNotes(this.notes)
                Os.notify("Đã khôi phục ghi chú: " + (t.title + ""), Tone.INFO)
            } else {
                remaining.add(TrashedNoteItem(tid, t.title + "", t.category + "", t.pinned, t.content + "", t.updatedAt + "", t.deletedAt + ""))
            }
            i = i + 1
        }
        this.trash = remaining
    }

    fun purgeTrashedNote(id: String) {
        removeTrashedNote(id)
        var remaining: Array<TrashedNoteItem> = []
        var i: Int = 0
        while (i < this.trash.size()) {
            val t = this.trash[i]
            val tid = t.id + ""
            if (tid != id) {
                remaining.add(TrashedNoteItem(tid, t.title + "", t.category + "", t.pinned, t.content + "", t.updatedAt + "", t.deletedAt + ""))
            }
            i = i + 1
        }
        this.trash = remaining
        Os.notify("Đã xóa vĩnh viễn ghi chú", Tone.WARN)
    }

    fun emptyTrash() {
        clearTrashedNotes()
        this.trash = []
        Os.notify("Đã dọn sạch thùng rác", Tone.INFO)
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
        this.saveDraftState()
        this.taskModalOpen = true
    }

    fun scheduleFromSelectedNote() {
        val idx = this.selectedNoteIndex()
        if (idx < 0) { return }
        val list = this.notes
        val note = list[idx]
        val nTitle = note.title
        val nId = note.id
        this.editingScheduleId = ""
        this.draftTitle = nTitle
        this.draftNoteId = nId
        this.draftDueAt = OsTime.addMinutes("", 15)
        this.draftPriority = "Cao"
        this.draftDetail = "Nhắc từ ghi chú: " + nTitle
        this.draftAction = "Thông báo hệ thống"
        this.draftTargetUrl = ""
        this.draftPayloadJson = "{\\"noteId\\":\\"" + nId + "\\"}"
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
        this.saveDraftState()
    }

    fun editSchedule(id: String) {
        val list = this.schedules
        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            val sid = s.id
            if (sid == id) {
                val sTitle = s.title
                val sDue = s.dueAt
                val sRep = s.repeatMinutes
                val sPri = s.priority
                val sNote = s.noteId
                val sDet = s.detail
                val sAct = s.actionType
                val sUrl = s.targetUrl
                val sPayload = s.payloadJson
                this.editingScheduleId = sid
                this.draftTitle = sTitle
                this.draftDueAt = sDue
                this.draftRepeat = minutesToRepeatOption(sRep)
                this.draftPriority = sPri
                this.draftNoteId = sNote
                this.draftDetail = sDet
                this.draftAction = actionTypeToOption(sAct)
                this.draftTargetUrl = sUrl
                this.draftPayloadJson = if (sPayload == "") "{}" else sPayload
                this.saveDraftState()
                this.taskModalOpen = true
                return
            }
            i = i + 1
        }
    }

    fun saveScheduleDraft() {
        val cleanTitle = this.draftTitle.trim()
        if (cleanTitle == "") {
            Os.notify("Vui lòng nhập tiêu đề tác vụ", Tone.WARN)
            return
        }
        val cleanDue = this.draftDueAt.trim()
        if (!OsTime.isValid(cleanDue)) {
            Os.notify("Thời gian phải đúng định dạng YYYY-MM-DD HH:mm", Tone.ERROR)
            return
        }
        val actType = actionOptionToType(this.draftAction)
        val cleanTarget = this.draftTargetUrl.trim()
        if (actType == "webhook" && cleanTarget == "") {
            Os.notify("Tác vụ Webhook cần nhập URL đích", Tone.WARN)
            return
        }
        if (actType == "telegram" && cleanTarget == "") {
            Os.notify("Tác vụ Telegram cần nhập Chat ID", Tone.WARN)
            return
        }
        var cleanPayload = this.draftPayloadJson.trim()
        if (cleanPayload == "") {
            cleanPayload = if (this.draftNoteId != "") "{\\"noteId\\":\\"" + this.draftNoteId + "\\"}" else "{}"
        }
        val repMins = repeatOptionToMinutes(this.draftRepeat)

        if (this.editingScheduleId != "") {
            val list = this.schedules
            var i: Int = 0
            while (i < list.size()) {
                val s = list[i]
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
                i = i + 1
            }
            Os.notify("Đã cập nhật tác vụ hẹn giờ: " + cleanTitle)
        } else {
            val newId = this.nextId("s")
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
            Os.notify("Đã thêm vào hàng đợi lúc " + cleanDue)
        }

        applyQueueSnapshot(this.schedules)
        saveStoredSchedules(this.schedules)
        this.resetScheduleDraft()
        this.taskModalOpen = false
    }

    fun toggleScheduleDone(id: String) {
        val list = this.schedules
        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            val sid = s.id
            if (sid == id) {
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
            i = i + 1
        }
    }

    fun setScheduleActive(id: String, active: Bool) {
        val list = this.schedules
        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            val sid = s.id
            if (sid == id) {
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
            i = i + 1
        }
    }

    fun snoozeSchedule(id: String, mins: Int) {
        val list = this.schedules
        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            val sid = s.id
            if (sid == id) {
                val nextDue = OsTime.addMinutes("", mins)
                s.dueAt = nextDue
                s.done = false
                s.queueStatus = "queued"
                enqueueScheduleItem(s)
                saveStoredSchedules(this.schedules)
                Os.notify("Đã hoãn lịch tới " + nextDue)
                return
            }
            i = i + 1
        }
    }

    fun runScheduleNow(id: String) {
        val ok = OsSchedule.runNow(id)
        val list = this.schedules
        var targetTitle: String = id
        var targetAction: String = "notify"
        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            val sid = s.id
            if (sid == id) {
                targetTitle = s.title + ""
                targetAction = s.actionType + ""
                if (ok) {
                    s.queueStatus = "running"
                } else {
                    s.queueStatus = "failed"
                    s.lastRunResult = "Không thể kích hoạt tác vụ"
                }
            }
            i = i + 1
        }
        if (!ok) {
            this.recordLog(id, targetTitle, targetAction, "failed", "Không kích hoạt được tác vụ ngay lúc này")
            saveStoredSchedules(this.schedules)
            Os.notify("Không kích hoạt được tác vụ ngay lúc này", Tone.ERROR)
            return
        }
        applyQueueSnapshot(this.schedules)
        this.recordLog(id, targetTitle, targetAction, "running", "Đã kích hoạt chạy thủ công")
        saveStoredSchedules(this.schedules)
        Os.notify("Đã gửi yêu cầu chạy Edge Function cho tác vụ")
    }

    fun syncQueueStatuses() {
        val updated = applyQueueSnapshot(this.schedules)
        var i: Int = 0
        while (i < this.schedules.size()) {
            val s = this.schedules[i]
            val qs = s.queueStatus + ""
            if (qs == "failed" || qs == "succeeded") {
                this.recordLog(s.id + "", s.title + "", s.actionType + "", qs, s.lastRunResult + "")
            }
            i = i + 1
        }
        saveStoredSchedules(this.schedules)
        Os.notify("Đã đồng bộ trạng thái hàng đợi (" + updated.toString() + " tác vụ)")
    }

    fun deleteSchedule(id: String) {
        val list = this.schedules
        var kept: Array<ScheduleItem> = []
        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            if (s.id != id) {
                kept.add(s)
            }
            i = i + 1
        }
        this.schedules = kept
        OsSchedule.cancel(id)
        if (this.editingScheduleId == id) {
            this.resetScheduleDraft()
        }
        saveStoredSchedules(this.schedules)
        Os.notify("Đã xóa lịch hẹn", Tone.WARN)
    }

    fun openLinkedNote(noteId: String) {
        if (noteId == "") { return }
        this.selectNote(noteId)
        this.activeTab = NoteTab.NOTES
        OsState.set("ui.tab", tabToKey(this.activeTab))
    }

    fun exportAll() {
        val outPath = exportWorkspaceMarkdown(this.notes, this.schedules)
        Os.notify("Đã xuất ra ~/" + outPath)
    }
}
`;

const MAIN_ATL = `// Lịch & Tự động hóa — viết 100% bằng Autolang chuẩn hóa kèm hàng đợi Edge Function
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
        val notesArr = this.ws.notes
        var pinnedList: Array<NoteItem> = []
        var normalList: Array<NoteItem> = []
        var i: Int = 0
        while (i < notesArr.size()) {
            val n = notesArr[i]
            val nCat = n.category
            val nTitle = n.title
            val nCont = n.content
            val catOk = this.ws.noteCategory == "Tất cả" || nCat == this.ws.noteCategory
            val textOk = needle == "" || nTitle.toLowerCase().contains(needle) || nCont.toLowerCase().contains(needle)
            if (catOk && textOk) {
                if (n.pinned) {
                    pinnedList.add(n)
                } else {
                    normalList.add(n)
                }
            }
            i = i + 1
        }
        var out: Array<NoteItem> = []
        var p: Int = 0
        while (p < pinnedList.size()) {
            out.add(pinnedList[p])
            p = p + 1
        }
        var k: Int = 0
        while (k < normalList.size()) {
            out.add(normalList[k])
            k = k + 1
        }
        return out
    }

    fun renderNoteCard(item: NoteItem): Widget {
        val nId = item.id + ""
        val nTitle = item.title + ""
        val nCat = item.category + ""
        val nUpd = item.updatedAt + ""
        val nCont = item.content + ""
        val nPin = item.pinned
        val isSel = nId == this.ws.selectedNoteId
        val borderCol = if (isSel) "#4f46e5" else "#e2e8f0"
        val bgCol = if (isSel) "#f5f6ff" else "#ffffff"
        val titlePrefix = if (nPin) "Ghim · " else ""
        val excerpt = previewText(nCont, 92)

        return Column([
            Row([
                Button(
                    label = titlePrefix + nTitle,
                    tone = if (isSel) ButtonTone.PRIMARY else ButtonTone.GHOST,
                    modifier = Modifier(fill = 1),
                    onClick = { this.ws.selectNote(nId) }
                )
            ], gap = 4),
            Muted(formatDisplayDateTime(nUpd)),
            Row([
                Badge(label = nCat, tone = if (nCat == "Ý tưởng") Tone.WARN else Tone.INFO)
            ], gap = 4),
            Muted(excerpt)
        ], gap = 4, modifier = Modifier(background = bgCol, border = 1, borderColor = borderCol, rounded = 10, padding = 10))
    }

    fun renderCategoryPill(label: String): Widget {
        val isAct = this.ws.noteCategory == label
        return Button(
            label = label,
            tone = if (isAct) ButtonTone.PRIMARY else ButtonTone.GHOST,
            onClick = { this.ws.setNoteCategory(label) }
        )
    }

    fun buildNotesTopBar(): Widget {
        return Toolbar([
            Row([
                Muted("Ghi chú  /"),
                Heading("Tất cả ghi chú")
            ], gap = 6),
            Input(
                label = "",
                value = this.ws.noteSearch,
                placeholder = "Tìm ghi chú...",
                modifier = Modifier(fill = 1),
                onChange = { next -> this.ws.setNoteSearch(next) }
            ),
            Button(label = "Xuất ra ~/Documents", tone = ButtonTone.GHOST, onClick = { this.ws.exportAll() }),
            Button(label = "+ Tạo ghi chú mới", tone = ButtonTone.PRIMARY, onClick = { this.ws.createNewNote() })
        ], gap = 10)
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
            cardWidgets.add(this.renderNoteCard(list[i]))
            i = i + 1
        }
        if (cardWidgets.size() == 0) {
            cardWidgets.add(Muted("Không tìm thấy ghi chú phù hợp."))
        }

        val listCol = Column([
            Row([
                this.renderCategoryPill("Tất cả"),
                this.renderCategoryPill("Công việc"),
                this.renderCategoryPill("Ý tưởng"),
                this.renderCategoryPill("Tự động hóa")
            ], gap = 6),
            Scroll(height = 430, children = cardWidgets),
            Row([
                Button(
                    label = "Trước",
                    tone = ButtonTone.GHOST,
                    onClick = { if (this.ws.notePage > 1) { this.ws.notePage = this.ws.notePage - 1 } }
                ),
                Spacer(Modifier(fill = 1)),
                Muted("Trang " + this.ws.notePage.toString() + "/" + totalPages.toString() + " (" + totalNotes.toString() + ")"),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "Sau",
                    tone = ButtonTone.GHOST,
                    onClick = { if (this.ws.notePage < totalPages) { this.ws.notePage = this.ws.notePage + 1 } }
                )
            ], gap = 6)
        ], gap = 10, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 12))

        val idx = this.ws.selectedNoteIndex()
        var editorCol: Widget = Card("Chưa chọn ghi chú", [
            Muted("Chọn một ghi chú bên trái hoặc bấm + Tạo ghi chú mới để bắt đầu."),
            Button(label = "Tạo ghi chú đầu tiên", onClick = { this.ws.createNewNote() })
        ])

        if (idx >= 0) {
            val notesArr = this.ws.notes
            val active = notesArr[idx]
            val actTitle = active.title + ""
            val actCat = active.category + ""
            val actCont = active.content + ""
            val actUpd = active.updatedAt + ""
            val actPin = active.pinned
            val stats = OsText.stats(actCont)

            val contentWidget: Widget = if (this.ws.notePreviewMode) {
                Scroll(height = 340, children = [
                    if (actCont.trim() == "") Muted("Chưa có nội dung để xem trước.") else Markdown(actCont)
                ])
            } else {
                TextArea(
                    label = "",
                    value = actCont,
                    rows = 15,
                    placeholder = "Viết nội dung ghi chú tại đây...",
                    onChange = { next -> this.ws.updateSelectedContent(next) }
                )
            }

            editorCol = Column([
                Row([
                    Input(
                        label = "",
                        value = actTitle,
                        placeholder = "Nhập tiêu đề ghi chú...",
                        modifier = Modifier(fill = 1, fontSize = 18, fontWeight = "700"),
                        onChange = { next -> this.ws.updateSelectedTitle(next) }
                    ),
                    Button(
                        label = "Đặt lịch từ ghi chú này",
                        tone = ButtonTone.GHOST,
                        onClick = { this.ws.scheduleFromSelectedNote() }
                    )
                ], gap = 8),
                Row([
                    Muted("Cập nhật lúc: " + formatDisplayDateTime(actUpd)),
                    Badge(label = actCat, tone = if (actCat == "Ý tưởng") Tone.WARN else Tone.INFO),
                    Spacer(Modifier(fill = 1)),
                    Select(
                        label = "",
                        value = actCat,
                        options = ["Công việc", "Ý tưởng", "Tự động hóa", "Học tập", "Cá nhân"],
                        onChange = { next -> this.ws.updateSelectedCategory(next) }
                    )
                ], gap = 8),
                Row([
                    Button(
                        label = if (actPin) "Bỏ ghim" else "Ghim",
                        tone = if (actPin) ButtonTone.PRIMARY else ButtonTone.GHOST,
                        onClick = { this.ws.togglePinSelected() }
                    ),
                    Button(label = "Định dạng", tone = ButtonTone.GHOST, onClick = { this.ws.formatSelectedMarkdown() }),
                    Button(
                        label = if (this.ws.notePreviewMode) "Soạn thảo" else "Xem trước",
                        tone = if (this.ws.notePreviewMode) ButtonTone.PRIMARY else ButtonTone.GHOST,
                        onClick = { this.ws.notePreviewMode = !this.ws.notePreviewMode }
                    ),
                    Button(label = "Nhân bản", tone = ButtonTone.GHOST, onClick = { this.ws.duplicateSelectedNote() }),
                    Spacer(Modifier(fill = 1)),
                    Button(label = "Xóa", tone = ButtonTone.GHOST, modifier = Modifier(color = "#be123c"), onClick = { this.ws.deleteSelectedNote() })
                ], gap = 6),
                Divider(),
                contentWidget,
                Muted(stats.lines.toString() + " dòng  ·  " + stats.chars.toString() + " ký tự  ·  Tự động lưu")
            ], gap = 8, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 16))
        }

        return Split(first = listCol, second = editorCol, ratio = 35, direction = SplitDirection.HORIZONTAL, height = 540, gap = 12)
    }

    fun filteredSchedules(): Array<ScheduleItem> {
        val needle = this.ws.scheduleSearch.trim().toLowerCase()
        val schedArr = this.ws.schedules
        var out: Array<ScheduleItem> = []
        var i: Int = 0
        while (i < schedArr.size()) {
            val s = schedArr[i]
            val sTitle = s.title + ""
            val sDet = s.detail + ""
            val sTarget = s.targetUrl + ""
            val overdue = isScheduleOverdue(s)
            val filterOk = when (this.ws.scheduleFilter) {
                "Sắp tới" -> (!s.done && !overdue)
                "Quá hạn" -> (!s.done && overdue)
                "Đã xong" -> s.done
                else -> true
            }
            val searchOk = needle == "" || sTitle.toLowerCase().contains(needle) || sDet.toLowerCase().contains(needle) || sTarget.toLowerCase().contains(needle)
            if (filterOk && searchOk) {
                out.add(s)
            }
            i = i + 1
        }
        return out
    }

    fun tasksForDate(dateKey: String): Array<ScheduleItem> {
        var out: Array<ScheduleItem> = []
        var i: Int = 0
        while (i < this.ws.schedules.size()) {
            val s = this.ws.schedules[i]
            if (extractDatePart(s.dueAt + "") == dateKey) {
                out.add(s)
            }
            i = i + 1
        }
        return out
    }

    fun renderScheduleRow(item: ScheduleItem): Widget {
        val sid = item.id + ""
        val sTitle = item.title + ""
        val sDue = item.dueAt + ""
        val sRep = item.repeatMinutes
        val sPri = item.priority + ""
        val sNoteId = item.noteId + ""
        val sDone = item.done
        val sDet = item.detail + ""
        val sAct = item.actionType + ""
        val sTarget = item.targetUrl + ""
        val sQStat = item.queueStatus + ""
        val sLastRes = item.lastRunResult + ""

        val statusText = scheduleStatusLabel(item)
        val repText = minutesToRepeatOption(sRep)
        val actBadge = actionTypeBadge(sAct)
        val qLabel = queueStatusLabel(sQStat)
        val qTone = queueStatusTone(sQStat)

        var actionButtons: Widget[] = [
            Button(label = "Chạy thử ngay", tone = ButtonTone.PRIMARY, onClick = { this.ws.runScheduleNow(sid) }),
            Button(
                label = if (sDone) "Mở lại" else "Hoàn thành",
                tone = ButtonTone.GHOST,
                onClick = { this.ws.toggleScheduleDone(sid) }
            ),
            Button(label = "Hoãn +15p", tone = ButtonTone.GHOST, onClick = { this.ws.snoozeSchedule(sid, 15) }),
            Button(label = "Sửa", tone = ButtonTone.GHOST, onClick = { this.ws.editSchedule(sid) })
        ]
        if (sNoteId != "") {
            actionButtons.add(Button(label = "Mở ghi chú", tone = ButtonTone.GHOST, onClick = { this.ws.openLinkedNote(sNoteId) }))
        }
        actionButtons.add(Button(label = "Xóa", tone = ButtonTone.GHOST, modifier = Modifier(color = "#be123c"), onClick = { this.ws.deleteSchedule(sid) }))

        var cardChildren: Widget[] = [
            Row([
                Badge(label = actBadge, tone = if (sAct == "notify") Tone.INFO else Tone.WARN),
                Badge(label = qLabel, tone = qTone),
                Badge(label = sPri, tone = if (sPri == "Cao") Tone.ERROR else Tone.INFO)
            ], gap = 6),
            Text(formatDisplayDateTime(sDue) + "  ·  " + statusText + "  ·  " + repText),
            if (sDet != "") Muted(sDet) else Muted("Tự động chạy qua hàng đợi Edge Function khi đến giờ hẹn")
        ]
        if (sTarget != "") {
            cardChildren.add(Muted("Đích: " + sTarget))
        }
        if (sLastRes != "") {
            cardChildren.add(Muted("Kết quả gần nhất: " + sLastRes))
        }
        cardChildren.add(Row(actionButtons, gap = 6))

        return Card(title = sTitle, children = cardChildren)
    }

    fun renderDayDetailCard(item: ScheduleItem): Widget {
        val sid = item.id + ""
        val sTitle = item.title + ""
        val sDue = item.dueAt + ""
        val sRep = item.repeatMinutes
        val sPri = item.priority + ""
        val sDone = item.done
        val sAct = item.actionType + ""
        val repText = minutesToRepeatOption(sRep)
        val statusText = if (sDone) "Hoàn thành" else scheduleStatusLabel(item)
        val priTone = if (sPri == "Cao") Tone.ERROR else (if (sPri == "Trung bình") Tone.WARN else Tone.INFO)

        return Column([
            Row([
                Text(sTitle, Modifier(fontWeight = "650", fill = 1)),
                Badge(label = actionTypeBadge(sAct), tone = Tone.INFO)
            ], gap = 6),
            Muted(repText + ", " + extractTimePart(sDue)),
            Row([
                Badge(label = statusText, tone = if (sDone) Tone.INFO else scheduleTone(item)),
                Badge(label = sPri, tone = priTone),
                Spacer(Modifier(fill = 1)),
                Button(label = "Chạy", tone = ButtonTone.GHOST, onClick = { this.ws.runScheduleNow(sid) }),
                Button(label = "Sửa", tone = ButtonTone.GHOST, onClick = { this.ws.editSchedule(sid) })
            ], gap = 4)
        ], gap = 6, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 10, padding = 10))
    }

    fun buildScheduleTopBar(): Widget {
        val subLabel = if (this.ws.scheduleViewMode == "Danh sách") "Chế độ Danh sách" else "Chế độ Lịch"
        return Toolbar([
            Row([
                Muted("Lịch & Tác vụ  /"),
                Heading(subLabel)
            ], gap = 6),
            Spacer(Modifier(fill = 1)),
            Button(label = "+ Tạo tác vụ mới", tone = ButtonTone.PRIMARY, onClick = { this.ws.openNewTaskModal("") })
        ], gap = 10)
    }

    fun buildSchedulePane(): Widget {
        val viewMode = this.ws.scheduleViewMode
        val todayKey = extractDatePart(OsTime.local())
        val anchor = this.ws.calendarAnchorDate
        val year = parseSmallInt(anchor.substring(0, 4), 2026)
        val month = parseSmallInt(anchor.substring(5, 7), 1)

        val modeSwitch = Row([
            Button(
                label = "Danh sách",
                tone = if (viewMode == "Danh sách") ButtonTone.PRIMARY else ButtonTone.GHOST,
                onClick = { this.ws.setScheduleViewMode("Danh sách") }
            ),
            Button(
                label = "Lịch",
                tone = if (viewMode == "Lịch") ButtonTone.PRIMARY else ButtonTone.GHOST,
                onClick = { this.ws.setScheduleViewMode("Lịch") }
            ),
            Spacer(Modifier(fill = 1)),
            Button(label = "<", tone = ButtonTone.GHOST, onClick = { this.ws.shiftCalendarMonth(-1) }),
            Button(label = "Hôm nay", tone = ButtonTone.GHOST, onClick = { this.ws.calendarAnchorDate = todayKey }),
            Button(label = ">", tone = ButtonTone.GHOST, onClick = { this.ws.shiftCalendarMonth(1) }),
            Heading("Tháng " + padTwo(month) + ", " + year.toString())
        ], gap = 6)

        if (viewMode == "Danh sách") {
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
                schedWidgets.add(Muted("Chưa có lịch hoặc tác vụ tự động nào trong mục này."))
            }

            return Column([
                modeSwitch,
                Row([
                    Input(
                        label = "",
                        value = this.ws.scheduleSearch,
                        placeholder = "Tìm lịch hẹn...",
                        modifier = Modifier(fill = 2),
                        onChange = { next -> this.ws.setScheduleSearch(next) }
                    ),
                    Select(
                        label = "",
                        value = this.ws.scheduleFilter,
                        options = ["Tất cả", "Sắp tới", "Quá hạn", "Đã xong"],
                        modifier = Modifier(fill = 1),
                        onChange = { next -> this.ws.setScheduleFilter(next) }
                    ),
                    Button(
                        label = "Đồng bộ hàng đợi",
                        tone = ButtonTone.GHOST,
                        onClick = { this.ws.syncQueueStatuses() }
                    )
                ], gap = 8),
                Scroll(height = 420, children = schedWidgets),
                Row([
                    Button(
                        label = "Trang trước",
                        tone = ButtonTone.GHOST,
                        onClick = { if (this.ws.schedulePage > 1) { this.ws.schedulePage = this.ws.schedulePage - 1 } }
                    ),
                    Spacer(Modifier(fill = 1)),
                    Muted("Trang " + this.ws.schedulePage.toString() + "/" + totalPages.toString() + " (" + totalFiltered.toString() + " tác vụ)"),
                    Spacer(Modifier(fill = 1)),
                    Button(
                        label = "Trang sau",
                        tone = ButtonTone.GHOST,
                        onClick = { if (this.ws.schedulePage < totalPages) { this.ws.schedulePage = this.ws.schedulePage + 1 } }
                    )
                ], gap = 6)
            ], gap = 10)
        }

        val weekdayHeaders: Widget[] = [
            Text("T2", Modifier(textAlign = "center", fontWeight = "650", color = "#475569")),
            Text("T3", Modifier(textAlign = "center", fontWeight = "650", color = "#475569")),
            Text("T4", Modifier(textAlign = "center", fontWeight = "650", color = "#475569")),
            Text("T5", Modifier(textAlign = "center", fontWeight = "650", color = "#475569")),
            Text("T6", Modifier(textAlign = "center", fontWeight = "650", color = "#475569")),
            Text("T7", Modifier(textAlign = "center", fontWeight = "650", color = "#475569")),
            Text("CN", Modifier(textAlign = "center", fontWeight = "650", color = "#475569"))
        ]

        val leadBlanks = firstWeekdayOffsetMonday(year, month)
        val totalDays = daysInMonth(year, month)
        var cells: Widget[] = []
        var b: Int = 0
        while (b < leadBlanks) {
            cells.add(Column([Muted("")], gap = 2, modifier = Modifier(background = "#f8fafc", border = 1, borderColor = "#eef2f6", rounded = 8, padding = 6, height = 74)))
            b = b + 1
        }
        var dayNum: Int = 1
        while (dayNum <= totalDays) {
            val dKey = makeDateKey(year, month, dayNum)
            val dayTasks = this.tasksForDate(dKey)
            val cnt = dayTasks.size()
            val isSelected = dKey == anchor
            val isToday = dKey == todayKey
            val borderCol = if (isSelected) "#4f46e5" else "#e2e8f0"
            val bgCol = if (isSelected) "#eef2ff" else (if (isToday) "#f8fafc" else "#ffffff")

            var cellChildren: Widget[] = [
                Button(
                    label = dayNum.toString(),
                    tone = if (isSelected || isToday) ButtonTone.PRIMARY else ButtonTone.GHOST,
                    onClick = { this.ws.calendarAnchorDate = dKey }
                )
            ]
            var tIdx: Int = 0
            while (tIdx < cnt && tIdx < 1) {
                val tItem = dayTasks[tIdx]
                val shortLabel = extractTimePart(tItem.dueAt + "") + " " + OsText.truncate(tItem.title + "", 10, "..")
                cellChildren.add(Badge(shortLabel, scheduleTone(tItem)))
                tIdx = tIdx + 1
            }
            if (cnt > 1) {
                cellChildren.add(Muted("+" + (cnt - 1).toString() + " việc"))
            }
            cells.add(Column(cellChildren, gap = 3, modifier = Modifier(background = bgCol, border = 1, borderColor = borderCol, rounded = 8, padding = 5, height = 74)))
            dayNum = dayNum + 1
        }

        val calendarPane = Column([
            modeSwitch,
            Grid(7, weekdayHeaders, gap = 4),
            Scroll(height = 420, children = [
                Grid(7, cells, gap = 4)
            ])
        ], gap = 8, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 12))

        val selectedTasks = this.tasksForDate(anchor)
        var detailCards: Widget[] = []
        var dIdx: Int = 0
        while (dIdx < selectedTasks.size()) {
            detailCards.add(this.renderDayDetailCard(selectedTasks[dIdx]))
            dIdx = dIdx + 1
        }
        if (detailCards.size() == 0) {
            detailCards.add(Muted("Chưa có tác vụ nào trong ngày " + formatDisplayDate(anchor) + "."))
        }

        val rightDetail = Column([
            Heading(formatDisplayDate(anchor)),
            Muted(selectedTasks.size().toString() + " tác vụ đã lên lịch"),
            Button(
                label = "+ Thêm lịch ngày này",
                tone = ButtonTone.GHOST,
                modifier = Modifier(fillMaxWidth = true),
                onClick = { this.ws.openNewTaskModal(anchor) }
            ),
            Scroll(height = 370, children = detailCards),
            Button(
                label = "Đồng bộ hàng đợi",
                tone = ButtonTone.GHOST,
                modifier = Modifier(fillMaxWidth = true),
                onClick = { this.ws.syncQueueStatuses() }
            )
        ], gap = 8, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 12))

        return Split(first = calendarPane, second = rightDetail, ratio = 68, direction = SplitDirection.HORIZONTAL, height = 540, gap = 12)
    }

    fun buildAutomationTopBar(): Widget {
        return Toolbar([
            Row([
                Muted("Tự động hóa  /"),
                Heading("Quy trình & Mẫu")
            ], gap = 6),
            Input(
                label = "",
                value = this.ws.automationSearch,
                placeholder = "Tìm quy trình...",
                modifier = Modifier(fill = 1),
                onChange = { next -> this.ws.automationSearch = next }
            ),
            Button(label = "Cấu hình Webhook", tone = ButtonTone.GHOST, onClick = { this.ws.webhookConfigOpen = true }),
            Button(label = "+ Tạo quy trình mới", tone = ButtonTone.PRIMARY, onClick = { this.ws.openNewTaskModal("") })
        ], gap = 10)
    }

    fun buildAutomationPane(): Widget {
        val needle = this.ws.automationSearch.trim().toLowerCase()
        var activeCards: Widget[] = []
        var i: Int = 0
        while (i < this.ws.schedules.size()) {
            val s = this.ws.schedules[i]
            val sid = s.id + ""
            val sTitle = s.title + ""
            val sAct = s.actionType + ""
            val sRep = s.repeatMinutes
            val sDue = s.dueAt + ""
            val sActive = !s.done
            val sLastRun = s.lastRunAt + ""
            val matchText = needle == "" || sTitle.toLowerCase().contains(needle) || actionChannelTag(sAct).toLowerCase().contains(needle)
            if (matchText) {
                val freqBadge = minutesToRepeatOption(sRep) + " · " + extractTimePart(sDue)
                val statusLine = if (sActive) ("Hoạt động" + (if (sLastRun != "") " · Đã chạy " + sLastRun else " · Chờ kích hoạt")) else "Tạm dừng"
                activeCards.add(Column([
                    Row([
                        Text(sTitle, Modifier(fontWeight = "650", fontSize = 14, fill = 1)),
                        Switch(
                            label = "",
                            checked = sActive,
                            id = "auto.toggle." + sid,
                            onChange = { checked -> this.ws.setScheduleActive(sid, checked) }
                        )
                    ], gap = 8),
                    Row([
                        Badge(label = freqBadge, tone = if (sAct == "notify") Tone.INFO else Tone.WARN)
                    ], gap = 4),
                    Muted(statusLine),
                    Divider(),
                    Row([
                        Badge(label = actionChannelTag(sAct), tone = Tone.INFO),
                        Spacer(Modifier(fill = 1)),
                        Button(label = "Chạy thử", tone = ButtonTone.GHOST, onClick = { this.ws.runScheduleNow(sid) })
                    ], gap = 6)
                ], gap = 8, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 14)))
            }
            i = i + 1
        }
        if (activeCards.size() == 0) {
            activeCards.add(Card("Chưa có quy trình", [
                Muted("Bấm + Tạo quy trình mới hoặc chọn một mẫu tự động hóa nhanh bên dưới.")
            ]))
        }

        val templatesGrid = Grid(3, [
            Column([
                Text("Gửi tin Telegram khi đến hạn", Modifier(fontWeight = "650", fontSize = 14)),
                Muted("Thông báo tự động qua nhóm Telegram khi tác vụ đến hạn xử lý"),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "+ Dùng mẫu",
                    tone = ButtonTone.GHOST,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = { this.ws.applyAutomationTemplate("telegram_due") }
                )
            ], gap = 8, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 14)),
            Column([
                Text("Gọi Webhook kèm Payload JSON", Modifier(fontWeight = "650", fontSize = 14)),
                Muted("Gửi nội dung JSON đến địa chỉ Webhook tùy chỉnh khi sự kiện kích hoạt"),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "+ Dùng mẫu",
                    tone = ButtonTone.GHOST,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = { this.ws.applyAutomationTemplate("webhook_json") }
                )
            ], gap = 8, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 14)),
            Column([
                Text("Xuất ghi chú ra ~/Documents", Modifier(fontWeight = "650", fontSize = 14)),
                Muted("Tự động sao lưu và xuất toàn bộ ghi chú cùng lịch hẹn ra thư mục cá nhân"),
                Spacer(Modifier(fill = 1)),
                Button(
                    label = "+ Dùng mẫu",
                    tone = ButtonTone.GHOST,
                    modifier = Modifier(fillMaxWidth = true),
                    onClick = { this.ws.applyAutomationTemplate("export_docs") }
                )
            ], gap = 8, modifier = Modifier(background = "#ffffff", border = 1, borderColor = "#e2e8f0", rounded = 12, padding = 14))
        ], gap = 12)

        return Scroll(height = 540, children = [
            Column([
                Heading("Quy trình đang hoạt động"),
                Grid(2, activeCards, gap = 12),
                Heading("Mẫu tự động hóa nhanh"),
                templatesGrid
            ], gap = 14)
        ])
    }

    fun buildLogsTopBar(): Widget {
        return Toolbar([
            Row([
                Muted("Nhật ký Edge  /"),
                Heading("Lịch sử thực thi")
            ], gap = 6),
            Spacer(Modifier(fill = 1)),
            Button(label = "Đồng bộ hàng đợi", tone = ButtonTone.GHOST, onClick = { this.ws.syncQueueStatuses() }),
            Button(
                label = "Xóa lịch sử",
                tone = ButtonTone.GHOST,
                onClick = {
                    clearExecLogs()
                    this.ws.execLogs = []
                    Os.notify("Đã xóa lịch sử thực thi tác vụ")
                }
            )
        ], gap = 8)
    }

    fun buildLogsPane(): Widget {
        val q = this.ws.logSearch.trim().toLowerCase()
        val sFilter = this.ws.logStatusFilter
        var rows: String[] = []
        var i: Int = 0
        while (i < this.ws.execLogs.size()) {
            val lg = this.ws.execLogs[i]
            val lTitle = lg.scheduleTitle + ""
            val lAct = lg.actionType + ""
            val lStat = lg.status + ""
            val lDet = lg.detail + ""
            val lAt = lg.at + ""
            val matchText = q == "" || lTitle.toLowerCase().contains(q) || lDet.toLowerCase().contains(q)
            val matchStat = sFilter == "Tất cả" || lStat == sFilter
            if (matchText && matchStat) {
                rows.add(Cells([lTitle, actionTypeBadge(lAct), queueStatusLabel(lStat), lDet, lAt]))
            }
            i = i + 1
        }
        val tableWidget: Widget = if (rows.size() > 0) {
            LazyTable(
                caption = "Tổng cộng " + rows.size().toString() + " bản ghi thực thi",
                columns = ["Tác vụ", "Hành động", "Trạng thái", "Chi tiết / Lỗi", "Thời điểm"],
                rows = rows,
                pageSize = 20,
                height = 410,
                searchable = false,
                id = "note.logs.table"
            )
        } else {
            Muted("Chưa có lịch sử thực thi tác vụ.")
        }

        return Card("Lịch sử thực thi tác vụ & trạng thái lỗi", [
            Row([
                Input(
                    label = "Tìm kiếm",
                    value = this.ws.logSearch,
                    placeholder = "Tên tác vụ hoặc thông báo lỗi...",
                    modifier = Modifier(fill = 1),
                    onChange = { v -> this.ws.logSearch = v }
                ),
                Select(
                    label = "Trạng thái",
                    value = this.ws.logStatusFilter,
                    options = ["Tất cả", "queued", "running", "succeeded", "failed", "cancelled"],
                    onChange = { v -> this.ws.logStatusFilter = v }
                )
            ], gap = 8),
            tableWidget
        ])
    }

    fun buildTrashTopBar(): Widget {
        return Toolbar([
            Row([
                Muted("Thùng rác  /"),
                Heading("Ghi chú đã xóa")
            ], gap = 6),
            Spacer(Modifier(fill = 1)),
            Button(
                label = "Dọn sạch thùng rác",
                tone = ButtonTone.GHOST,
                onClick = { this.ws.emptyTrash() }
            )
        ], gap = 8)
    }

    fun buildTrashPane(): Widget {
        var cards: Widget[] = []
        var i: Int = 0
        while (i < this.ws.trash.size()) {
            val t = this.ws.trash[i]
            val tid = t.id + ""
            val tTitle = t.title + ""
            val tCat = t.category + ""
            val tDel = t.deletedAt + ""
            cards.add(Card(tTitle, [
                Row([
                    Badge(tCat, Tone.INFO),
                    Muted("Xóa lúc: " + tDel),
                    Spacer(Modifier(fill = 1)),
                    Button(
                        label = "Khôi phục",
                        tone = ButtonTone.PRIMARY,
                        onClick = { this.ws.restoreTrashedNote(tid) }
                    ),
                    Button(
                        label = "Xóa vĩnh viễn",
                        tone = ButtonTone.GHOST,
                        onClick = { this.ws.purgeTrashedNote(tid) }
                    )
                ], gap = 6)
            ]))
            i = i + 1
        }
        if (cards.size() == 0) {
            cards.add(Muted("Thùng rác trống."))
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

        return Modal(
            title = modalTitle,
            open = this.ws.taskModalOpen,
            onClose = { this.ws.taskModalOpen = false },
            closeId = "task.modal.close",
            children = [
                Column([
                    Input(
                        label = "Tiêu đề nhắc việc",
                        value = this.ws.draftTitle,
                        placeholder = "Ví dụ: Gửi báo cáo ngày, Đồng bộ dữ liệu...",
                        onChange = { next -> this.ws.setDraftTitle(next) }
                    ),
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
                    ], gap = 6),
                    Input(
                        label = "Thời điểm (YYYY-MM-DD HH:mm)",
                        value = this.ws.draftDueAt,
                        placeholder = "2026-12-19 18:00",
                        onChange = { next -> this.ws.setDraftDueAt(next) }
                    ),
                    Row([
                        Button(label = "+5p", tone = ButtonTone.GHOST, onClick = { this.ws.applyPresetMinutes(5) }),
                        Button(label = "+15p", tone = ButtonTone.GHOST, onClick = { this.ws.applyPresetMinutes(15) }),
                        Button(label = "+1 giờ", tone = ButtonTone.GHOST, onClick = { this.ws.applyPresetMinutes(60) }),
                        Button(label = "+1 ngày", tone = ButtonTone.GHOST, onClick = { this.ws.applyPresetMinutes(1440) })
                    ], gap = 6),
                    Row([
                        Select(
                            label = "Lặp lại",
                            value = this.ws.draftRepeat,
                            options = ["Một lần", "Hàng giờ", "Hàng ngày", "Hàng tuần"],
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
                    Input(
                        label = "Payload JSON",
                        value = this.ws.draftPayloadJson,
                        placeholder = "{\\"source\\":\\"note\\"}",
                        onChange = { next -> this.ws.setDraftPayloadJson(next) }
                    ),
                    Input(
                        label = "Ghi chú kèm theo",
                        value = this.ws.draftDetail,
                        placeholder = "Nội dung gửi đi khi đến giờ hẹn...",
                        onChange = { next -> this.ws.setDraftDetail(next) }
                    ),
                    Row([
                        Button(
                            label = if (this.ws.editingScheduleId != "") "Lưu thay đổi" else "Đặt lịch ngay",
                            tone = ButtonTone.PRIMARY,
                            modifier = Modifier(fill = 1),
                            onClick = { this.ws.saveScheduleDraft() }
                        ),
                        Button(label = "Hủy", tone = ButtonTone.GHOST, onClick = { this.ws.taskModalOpen = false })
                    ], gap = 8)
                ], gap = 8)
            ]
        )
    }

    fun buildWebhookModal(): Widget {
        return Modal(
            title = "Cấu hình Webhook & Telegram mặc định",
            open = this.ws.webhookConfigOpen,
            onClose = { this.ws.webhookConfigOpen = false },
            closeId = "webhook.modal.close",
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
                    ),
                    Row([
                        Button(
                            label = "Lưu cấu hình",
                            tone = ButtonTone.PRIMARY,
                            modifier = Modifier(fill = 1),
                            onClick = { this.ws.saveWebhookDefaults(this.ws.defaultWebhookUrl, this.ws.defaultTelegramChatId) }
                        ),
                        Button(label = "Đóng", tone = ButtonTone.GHOST, onClick = { this.ws.webhookConfigOpen = false })
                    ], gap = 8)
                ], gap = 10)
            ]
        )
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
            this.buildWebhookModal()
        ], gap = 10)

        val bottomBar = StatusBar([
            "Edge Function sẵn sàng",
            this.ws.notes.size().toString() + " ghi chú  ·  " + this.ws.schedules.size().toString() + " tác vụ",
            "Đồng bộ lúc " + extractTimePart(OsTime.local())
        ])

        return AdaptiveScaffold(
            id = "note.nav",
            title = "Lịch & Tự động hóa",
            subtitle = "Workspace",
            navigation = this.buildNavigationItems(),
            selected = tabToKey(this.ws.activeTab),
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
  engine: "autolang",
  entry: "main.atl",
  description: "Ứng dụng Lịch & Tự động hóa kèm ghi chú nhiều mục và hàng đợi tác vụ Edge Function (Thông báo, Webhook, Telegram), viết 100% bằng Autolang.",
  fsPaths: ["Documents/**"],
  multiInstance: true,
  supportsMobile: true,
  ui: {
    width: 1080,
    height: 700,
    minWidth: 640,
    minHeight: 480,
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
