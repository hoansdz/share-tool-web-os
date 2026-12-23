import type { ProjectTemplate } from "./templates";

const WORKSPACE_ATL = `@import("std/json")
@import("os/fs")
@import("os/editor")

val TABS_FILE: String = "npp_tabs.json"
val GREP_FILE: String = "npp_grep.json"

enum ModalKind {
    NONE,
    FIND,
    GREP,
    SAVE_AS
}

fun modalToKey(m: ModalKind): String {
    return when (m) {
        ModalKind.FIND -> "find"
        ModalKind.GREP -> "grep"
        ModalKind.SAVE_AS -> "saveAs"
        else -> "none"
    }
}

fun keyToModal(raw: String): ModalKind {
    return when (raw) {
        "find" -> ModalKind.FIND
        "grep" -> ModalKind.GREP
        "saveAs" -> ModalKind.SAVE_AS
        else -> ModalKind.NONE
    }
}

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

class TabItem(
    var id: String,
    var path: String,
    var title: String,
    var text: String,
    var saved: String,
    var lang: String
)

class SavedGrepHit(
    var path: String,
    var line: Int,
    var text: String
)

fun loadStoredTabs(): Array<TabItem> {
    if (!OsData.exists(TABS_FILE)) { return [] }
    try {
        val raw = Json.decodeArrayFromString<TabItem>(OsData.readText(TABS_FILE))
        var out: Array<TabItem> = []
        var i: Int = 0
        while (i < raw.size()) {
            val r = raw[i]
            out.add(TabItem(r.id + "", r.path + "", r.title + "", r.text + "", r.saved + "", r.lang + ""))
            i = i + 1
        }
        return out
    } catch (e) {
        return []
    }
}

fun loadStoredHits(): Array<SavedGrepHit> {
    if (!OsData.exists(GREP_FILE)) { return [] }
    try {
        val raw = Json.decodeArrayFromString<SavedGrepHit>(OsData.readText(GREP_FILE))
        var out: Array<SavedGrepHit> = []
        var i: Int = 0
        while (i < raw.size()) {
            val r = raw[i]
            out.add(SavedGrepHit(r.path + "", r.line, r.text + ""))
            i = i + 1
        }
        return out
    } catch (e) {
        return []
    }
}

class NotepadWorkspace {
    var tabs: Array<TabItem> = []
    var activeTabId: String = ""
    var seq: Int = 0
    var showTree: Bool = true
    var showPreview: Bool = false
    var wrap: Bool = false
    var fontSize: Int = 12
    var modal: ModalKind = ModalKind.NONE
    var findQuery: String = ""
    var replaceQuery: String = ""
    var grepQuery: String = ""
    var grepHits: Array<SavedGrepHit> = []
    var saveAsPath: String = ""
    var lastWindowDirty: Bool = false
    var lastWindowTitle: String = ""

    fun syncWindow() {
        val list = this.tabs
        var anyDirty: Bool = false
        var i: Int = 0
        while (i < list.size()) {
            val t = list[i]
            val tText = t.text
            val tSaved = t.saved
            if (tText != tSaved) {
                anyDirty = true
            }
            i = i + 1
        }
        if (anyDirty != this.lastWindowDirty) {
            this.lastWindowDirty = anyDirty
            OsWindow.setDirty(anyDirty)
        }
        val idx = this.activeTabIndex()
        var nextTitle = "Notepad++"
        if (idx >= 0) {
            val active = list[idx]
            val activeTitle = active.title
            val activeText = active.text
            val activeSaved = active.saved
            val prefix = if (activeText != activeSaved) "* " else ""
            nextTitle = prefix + activeTitle + " — Notepad++"
        }
        if (nextTitle != this.lastWindowTitle) {
            this.lastWindowTitle = nextTitle
            OsWindow.setTitle(nextTitle)
        }
    }

    fun init() {
        this.tabs = loadStoredTabs()
        this.refreshCleanTabs()
        this.grepHits = loadStoredHits()
        this.activeTabId = OsState.get("npp.activeTabId")
        this.seq = parsePositiveInt(OsState.get("npp.seq"), 0)

        val stTree = OsState.get("npp.showTree")
        if (stTree != "") { this.showTree = stTree == "1" }
        val stPrev = OsState.get("npp.showPreview")
        if (stPrev != "") { this.showPreview = stPrev == "1" }
        val stWrap = OsState.get("npp.wrap")
        if (stWrap != "") { this.wrap = stWrap == "1" }
        this.fontSize = parsePositiveInt(OsState.get("npp.fontSize"), 12)

        val stModal = OsState.get("npp.modal")
        if (stModal != "") { this.modal = keyToModal(stModal) }
        this.findQuery = OsState.get("npp.findQuery")
        this.replaceQuery = OsState.get("npp.replaceQuery")
        this.grepQuery = OsState.get("npp.grepQuery")
        this.saveAsPath = OsState.get("npp.saveAsPath")
        this.syncWindow()
    }

    // Tệp có thể đã đổi ở app khác. Tab chưa sửa gì thì lấy bản mới nhất,
    // nếu không lần lưu sau sẽ ghi đè bản mới bằng nội dung cũ.
    fun refreshCleanTabs() {
        val list = this.tabs
        var i: Int = 0
        while (i < list.size()) {
            val tab = list[i]
            if (tab.text == tab.saved && OsFs.isFile(tab.path)) {
                try {
                    val disk = OsFs.readText(tab.path)
                    tab.text = disk
                    tab.saved = disk
                } catch (e) {
                    println("Không đọc lại được " + tab.path)
                }
            }
            i = i + 1
        }
    }

    fun isPathTaken(path: String, exceptId: String): Bool {
        val list = this.tabs
        var i: Int = 0
        while (i < list.size()) {
            val t = list[i]
            if (t.path == path && t.id != exceptId) { return true }
            i = i + 1
        }
        return false
    }

    fun persist() {
        val tabsJson: String = Json.encodeToString(this.tabs)
        val hitsJson: String = Json.encodeToString(this.grepHits)
        OsData.writeText(TABS_FILE, tabsJson)
        OsData.writeText(GREP_FILE, hitsJson)
        OsState.set("npp.activeTabId", this.activeTabId)
        OsState.set("npp.seq", this.seq.toString())
        OsState.set("npp.showTree", if (this.showTree) "1" else "0")
        OsState.set("npp.showPreview", if (this.showPreview) "1" else "0")
        OsState.set("npp.wrap", if (this.wrap) "1" else "0")
        OsState.set("npp.fontSize", this.fontSize.toString())
        OsState.set("npp.modal", modalToKey(this.modal))
        OsState.set("npp.findQuery", this.findQuery)
        OsState.set("npp.replaceQuery", this.replaceQuery)
        OsState.set("npp.grepQuery", this.grepQuery)
        OsState.set("npp.saveAsPath", this.saveAsPath)
        this.syncWindow()
    }

    fun activeTabIndex(): Int {
        val list = this.tabs
        if (list.size() == 0) { return -1 }
        var i: Int = 0
        while (i < list.size()) {
            if (list[i].id == this.activeTabId) {
                return i
            }
            i = i + 1
        }
        return 0
    }

    fun resolvedLang(tab: TabItem): String {
        val langVal = tab.lang
        val pathVal = tab.path
        if (langVal == "auto" || langVal == "") {
            return OsFormat.detect(pathVal)
        }
        return langVal
    }

    fun addUntitled() {
        this.seq = this.seq + 1
        var name = "untitled-" + this.seq.toString() + ".txt"
        var path = "Documents/" + name
        while (OsFs.exists(path) || this.isPathTaken(path, "")) {
            this.seq = this.seq + 1
            name = "untitled-" + this.seq.toString() + ".txt"
            path = "Documents/" + name
        }
        val id = "tab_" + this.seq.toString()
        this.tabs.add(TabItem(id, path, name, "", "", "auto"))
        this.activeTabId = id
        this.persist()
    }

    fun openFile(relPath: String) {
        val clean = OsPath.normalize(relPath)
        val list = this.tabs
        var i: Int = 0
        while (i < list.size()) {
            val existing = list[i]
            if (existing.path == clean) {
                this.activeTabId = existing.id
                this.persist()
                return
            }
            i = i + 1
        }
        try {
            val text = OsFs.readText(clean)
            this.seq = this.seq + 1
            val id = "tab_" + this.seq.toString()
            val base = OsPath.basename(clean)
            val title = if (base != "") base else clean
            this.tabs.add(TabItem(id, clean, title, text, text, "auto"))
            this.activeTabId = id
            this.persist()
        } catch (e) {
            Os.notify("Không mở được tệp: " + clean, Tone.ERROR)
        }
    }

    fun selectTab(tabId: String) {
        this.activeTabId = tabId
        this.persist()
    }

    fun closeTab(tabId: String) {
        val list = this.tabs
        var idx: Int = -1
        var kept: Array<TabItem> = []
        var i: Int = 0
        while (i < list.size()) {
            val t = list[i]
            if (t.id == tabId) {
                idx = i
            } else {
                kept.add(t)
            }
            i = i + 1
        }
        if (idx < 0) { return }
        // Lưu trước khi đóng; lưu lỗi thì giữ tab lại để không mất nội dung.
        val closing = list[idx]
        if (closing.text != closing.saved && !this.saveTabItem(closing)) { return }
        this.tabs = kept
        if (this.activeTabId == tabId) {
            if (kept.size() > 0) {
                val pick = if (idx < kept.size()) idx else kept.size() - 1
                this.activeTabId = kept[pick].id
            } else {
                this.activeTabId = ""
            }
        }
        this.persist()
    }

    fun saveTabItem(tab: TabItem): Bool {
        val tabPath = tab.path
        val tabText = tab.text
        try {
            OsFs.writeText(tabPath, tabText)
            tab.saved = tabText
            Os.notify("Đã lưu " + tabPath)
            return true
        } catch (e) {
            Os.notify("Không thể lưu " + tabPath, Tone.ERROR)
            return false
        }
    }

    fun saveActiveTab() {
        val idx = this.activeTabIndex()
        if (idx < 0) { return }
        val list = this.tabs
        this.saveTabItem(list[idx])
        this.persist()
    }

    fun saveAllTabs() {
        val list = this.tabs
        var savedCount: Int = 0
        var i: Int = 0
        while (i < list.size()) {
            val tab = list[i]
            if (tab.text != tab.saved) {
                this.saveTabItem(tab)
                savedCount = savedCount + 1
            }
            i = i + 1
        }
        if (savedCount == 0) {
            Os.notify("Tất cả tệp đều đã lưu")
        } else {
            this.persist()
        }
    }

    fun updateActiveText(nextText: String) {
        val idx = this.activeTabIndex()
        if (idx < 0) { return }
        val list = this.tabs
        list[idx].text = nextText
        this.persist()
    }

    fun updateActiveLang(nextLang: String) {
        val idx = this.activeTabIndex()
        if (idx < 0) { return }
        val list = this.tabs
        list[idx].lang = nextLang
        this.persist()
    }

    fun formatActiveTab() {
        val idx = this.activeTabIndex()
        if (idx < 0) { return }
        val list = this.tabs
        val tab = list[idx]
        val lang = this.resolvedLang(tab)
        val curText = tab.text
        tab.text = OsFormat.code(curText, lang)
        this.persist()
        Os.notify("Đã định dạng theo chuẩn " + lang.toUpperCase())
    }

    fun minifyActiveJson() {
        val idx = this.activeTabIndex()
        if (idx < 0) { return }
        val list = this.tabs
        val tab = list[idx]
        val curText = tab.text
        try {
            tab.text = OsFormat.minifyJson(curText)
            this.persist()
            Os.notify("Đã thu gọn JSON")
        } catch (e) {
            Os.notify("JSON không hợp lệ để thu gọn", Tone.ERROR)
        }
    }

    fun replaceAllInActive() {
        val idx = this.activeTabIndex()
        if (idx < 0 || this.findQuery == "") { return }
        val list = this.tabs
        val tab = list[idx]
        val curText = tab.text
        val res = OsText.replaceAll(curText, this.findQuery, this.replaceQuery, false)
        tab.text = res.text
        this.persist()
        Os.notify("Đã thay " + res.count.toString() + " vị trí")
    }

    fun runGrep() {
        if (this.grepQuery == "") {
            this.grepHits = []
            this.persist()
            return
        }
        val hits = OsSearch.findInFiles(dir = "", query = this.grepQuery, caseSensitive = false)
        var parsed: Array<SavedGrepHit> = []
        var i: Int = 0
        while (i < hits.size()) {
            val h = hits[i]
            val hp = h.path
            val hl = h.line
            val ht = h.text
            parsed.add(SavedGrepHit(hp, hl, ht))
            i = i + 1
        }
        this.grepHits = parsed
        this.persist()
    }

    fun openSaveAsModal() {
        val idx = this.activeTabIndex()
        if (idx < 0) { return }
        val list = this.tabs
        val tab = list[idx]
        this.saveAsPath = if (tab.path != "") tab.path else "Documents/untitled.txt"
        this.modal = ModalKind.SAVE_AS
        this.persist()
    }

    fun commitSaveAs() {
        val idx = this.activeTabIndex()
        val trimmed = this.saveAsPath.trim()
        if (idx < 0 || trimmed == "") { return }
        val list = this.tabs
        val tab = list[idx]
        val norm = OsPath.normalize(trimmed)
        if (this.isPathTaken(norm, tab.id)) {
            Os.notify("Tệp này đang mở ở tab khác", Tone.ERROR)
            return
        }
        if (norm != tab.path && OsFs.exists(norm)) {
            Os.notify("Đã có tệp " + norm + ". Hãy chọn tên khác.", Tone.ERROR)
            return
        }
        val oldPath = tab.path
        tab.path = norm
        if (!this.saveTabItem(tab)) {
            tab.path = oldPath
            return
        }
        val base = OsPath.basename(norm)
        tab.title = if (base != "") base else norm
        tab.lang = "auto"
        this.modal = ModalKind.NONE
        this.persist()
    }

    fun toggleTree() {
        this.showTree = !this.showTree
        this.persist()
    }

    fun togglePreview() {
        this.showPreview = !this.showPreview
        this.persist()
    }

    fun toggleWrap() {
        this.wrap = !this.wrap
        this.persist()
    }

    fun changeFontSize(delta: Int) {
        var next = this.fontSize + delta
        if (next < 10) { next = 10 }
        if (next > 22) { next = 22 }
        this.fontSize = next
        this.persist()
    }

    fun setModal(nextModal: ModalKind) {
        this.modal = nextModal
        this.persist()
    }

    fun setFindQuery(v: String) {
        this.findQuery = v
        this.persist()
    }

    fun setReplaceQuery(v: String) {
        this.replaceQuery = v
        this.persist()
    }

    fun setGrepQuery(v: String) {
        this.grepQuery = v
        this.persist()
    }

    fun setSaveAsPath(v: String) {
        this.saveAsPath = v
        this.persist()
    }

    fun buildFolderTree(dir: String, depth: Int): String[] {
        if (depth > 3) { return [] }
        return OsFs.treeNodes(dir)
    }
}
`;

const MAIN_ATL = `// Notepad++ — trình soạn thảo nhiều tab viết bằng Autolang chuẩn hóa
@import("lib/workspace")
@import("os/fs")
@import("os/editor")
@import("ui/navigation")
@import("ui/data")
@import("ui/overlay")
@import("ui/editor")

class NotepadApp extends Application {
    var ws: NotepadWorkspace = NotepadWorkspace()

    constructor() {
        super()
        this.ws.init()
    }

    @override
    fun onCreate() {
        val launchFile = OsApp.launchFile()
        if (launchFile != "") {
            this.ws.openFile(launchFile)
        } else if (this.ws.tabs.size() == 0) {
            this.ws.openFile("README.md")
        } else {
            this.ws.persist()
        }
    }

    @override
    fun onBuild(): Widget {
        val idx = this.ws.activeTabIndex()
        val hasActive = idx >= 0
        val tabList = this.ws.tabs
        val active = if (hasActive) tabList[idx] else TabItem("", "", "", "", "", "auto")
        val activeId = if (hasActive) active.id else ""
        val activePath = if (hasActive) active.path else ""
        val activeText = if (hasActive) active.text else ""
        val activeSaved = if (hasActive) active.saved else ""
        val activeLang = if (hasActive) active.lang else "auto"
        val resolvedLang = if (hasActive) this.ws.resolvedLang(active) else "txt"
        val dirty = hasActive && activeText != activeSaved
        val stats = OsText.stats(activeText)

        val langOptions = ["auto", "txt", "js", "atl", "json", "md", "html", "css", "sql"]
        val minifyBtn: Widget = if (resolvedLang == "json") {
            Button(label = "Thu gọn JSON", tone = ButtonTone.GHOST, onClick = { this.ws.minifyActiveJson() })
        } else {
            Spacer()
        }
        val langSelect: Widget = if (hasActive) {
            Select(
                label = "",
                value = activeLang,
                options = langOptions,
                modifier = Modifier(width = 96),
                onChange = { next -> this.ws.updateActiveLang(next) }
            )
        } else {
            Spacer()
        }

        val toolbar = Toolbar([
            Button(label = if (this.ws.showTree) "Ẩn cây" else "Thư mục", tone = ButtonTone.GHOST, onClick = { this.ws.toggleTree() }),
            Button(label = "Mới", tone = ButtonTone.GHOST, onClick = { this.ws.addUntitled() }),
            Button(label = "Lưu", tone = if (dirty) ButtonTone.PRIMARY else ButtonTone.GHOST, onClick = { this.ws.saveActiveTab() }),
            Button(label = "Lưu hết", tone = ButtonTone.GHOST, onClick = { this.ws.saveAllTabs() }),
            Button(label = "Lưu thành", tone = ButtonTone.GHOST, onClick = { this.ws.openSaveAsModal() }),
            Button(label = "Format", tone = ButtonTone.PRIMARY, onClick = { this.ws.formatActiveTab() }),
            minifyBtn,
            Button(label = "Tìm & Thay", tone = ButtonTone.GHOST, onClick = { this.ws.setModal(ModalKind.FIND) }),
            Button(label = "Tìm thư mục", tone = ButtonTone.GHOST, onClick = { this.ws.setModal(ModalKind.GREP) }),
            Button(label = if (this.ws.showPreview) "Đóng xem trước" else "Xem trước", tone = ButtonTone.GHOST, onClick = { this.ws.togglePreview() }),
            Button(label = if (this.ws.wrap) "Tắt ngắt dòng" else "Ngắt dòng", tone = ButtonTone.GHOST, onClick = { this.ws.toggleWrap() }),
            Button(label = "A-", tone = ButtonTone.GHOST, onClick = { this.ws.changeFontSize(-1) }),
            Button(label = "A+", tone = ButtonTone.GHOST, onClick = { this.ws.changeFontSize(1) }),
            langSelect
        ], gap = 8)

        var mainArea: Widget = Card("Chưa có tệp nào mở", [
            Muted("Chọn tệp từ cây thư mục bên trái hoặc nhấn 'Mới' để bắt đầu soạn thảo.")
        ])

        if (hasActive) {
            val editorNode = CodeEditor(
                value = activeText,
                language = resolvedLang,
                height = 400,
                wrap = this.ws.wrap,
                fontSize = this.ws.fontSize,
                readOnly = false,
                onChange = { next -> this.ws.updateActiveText(next) }
            )
            val previewNode: Widget = if (resolvedLang == "md") {
                Markdown(activeText)
            } else {
                Card("Xem trước mã nguồn", [Code(activeText)])
            }
            val contentArea: Widget = if (this.ws.showPreview) {
                Split(editorNode, previewNode, 55, SplitDirection.HORIZONTAL, 400, 8, "", 240, 680)
            } else {
                editorNode
            }

            var tabItems: String[] = []
            var i: Int = 0
            while (i < tabList.size()) {
                val t = tabList[i]
                val tid = t.id
                val ttitle = t.title
                val ttext = t.text
                val tsaved = t.saved
                val prefix = if (ttext != tsaved) "* " else ""
                tabItems.add(Tab(tid, prefix + ttitle))
                i = i + 1
            }

            mainArea = Tabs(
                tabs = tabItems,
                active = activeId,
                content = contentArea,
                closable = true,
                onSelect = { tabId -> this.ws.selectTab(tabId) },
                onClose = { tabId -> this.ws.closeTab(tabId) }
            )
        }

        val body: Widget = if (this.ws.showTree) {
            Split(
                Tree(
                    nodes = this.ws.buildFolderTree("", 0),
                    selected = activePath,
                    height = 445,
                    emptyText = "Thư mục trống",
                    onSelect = { path ->
                        if (OsFs.isFile(path)) {
                            this.ws.openFile(path)
                        }
                    }
                ),
                mainArea,
                24,
                SplitDirection.HORIZONTAL,
                460,
                10,
                "",
                180,
                360
            )
        } else {
            mainArea
        }

        val findMatches = if (hasActive && this.ws.findQuery != "") {
            OsText.findCount(activeText, this.ws.findQuery, false)
        } else {
            0
        }

        val hitList = this.ws.grepHits
        var grepItems: String[] = []
        var g: Int = 0
        while (g < hitList.size()) {
            val h = hitList[g]
            val hp = h.path
            val hl = h.line
            val ht = h.text
            val lineStr = hl.toString()
            grepItems.add(ListItem(hp + ":" + lineStr, ht, "Dòng " + lineStr, "Mở", Tone.INFO, hp))
            g = g + 1
        }

        return Column([
            toolbar,
            body,
            StatusBar(
                items = [
                    if (hasActive) activePath else "Không có tệp",
                    "Ngôn ngữ: " + resolvedLang.toUpperCase(),
                    stats.lines.toString() + " dòng · " + stats.words.toString() + " từ · " + stats.chars.toString() + " ký tự"
                ],
                right = [
                    if (dirty) "Chưa lưu" else "Đã lưu",
                    "Cỡ chữ " + this.ws.fontSize.toString()
                ],
                dotColor = if (dirty) Theme.WARNING else Theme.SUCCESS
            ),
            Modal(
                title = "Tìm & Thay thế trong tệp",
                open = this.ws.modal == ModalKind.FIND,
                onClose = { this.ws.setModal(ModalKind.NONE) },
                maxWidth = 520,
                children = [
                    Input(label = "Từ khóa tìm", value = this.ws.findQuery, placeholder = "Nhập nội dung cần tìm...", onChange = { v -> this.ws.setFindQuery(v) }),
                    Input(label = "Thay thế bằng", value = this.ws.replaceQuery, placeholder = "Nhập nội dung thay thế...", onChange = { v -> this.ws.setReplaceQuery(v) }),
                    Muted("Tìm thấy " + findMatches.toString() + " kết quả khớp trong tệp hiện tại.")
                ],
                footer = [
                    Button(label = "Đóng", tone = ButtonTone.GHOST, onClick = { this.ws.setModal(ModalKind.NONE) }),
                    Button(label = "Thay thế tất cả", tone = ButtonTone.PRIMARY, onClick = { this.ws.replaceAllInActive() })
                ]
            ),
            Modal(
                title = "Tìm nội dung trong toàn thư mục ~/",
                open = this.ws.modal == ModalKind.GREP,
                onClose = { this.ws.setModal(ModalKind.NONE) },
                maxWidth = 560,
                children = [
                    Row([
                        Input(label = "Từ khóa", value = this.ws.grepQuery, placeholder = "Nhập chuỗi cần quét...", modifier = Modifier(fill = 1), onChange = { v -> this.ws.setGrepQuery(v) }),
                        Button(label = "Quét", tone = ButtonTone.PRIMARY, onClick = { this.ws.runGrep() })
                    ]),
                    LazyList(
                        items = grepItems,
                        pageSize = 25,
                        height = 220,
                        searchable = true,
                        onSelect = { path ->
                            this.ws.openFile(path)
                            this.ws.setModal(ModalKind.NONE)
                        }
                    )
                ],
                footer = [
                    Button(label = "Đóng", tone = ButtonTone.GHOST, onClick = { this.ws.setModal(ModalKind.NONE) })
                ]
            ),
            Modal(
                title = "Lưu thành đường dẫn mới",
                open = this.ws.modal == ModalKind.SAVE_AS,
                onClose = { this.ws.setModal(ModalKind.NONE) },
                maxWidth = 480,
                children = [
                    Input(label = "Đường dẫn trong ~/", value = this.ws.saveAsPath, placeholder = "Documents/ten-moi.atl", onChange = { v -> this.ws.setSaveAsPath(v) })
                ],
                footer = [
                    Button(label = "Huỷ", tone = ButtonTone.GHOST, onClick = { this.ws.setModal(ModalKind.NONE) }),
                    Button(label = "Lưu tệp", tone = ButtonTone.PRIMARY, onClick = { this.ws.commitSaveAs() })
                ]
            )
        ])
    }
}
`;

export const NOTEPAD_STUDIO_TEMPLATE: ProjectTemplate = {
  id: "notepad-pro",
  name: "Notepad++",
  author: "WebOS Admin",
  engine: "autolang",
  entry: "main.atl",
  description:
    "Trình soạn thảo nhiều tab kiểu Notepad++ viết bằng Autolang: cây thư mục, tô sáng cú pháp, định dạng JS/ATL/JSON/HTML/CSS/SQL/MD, tìm & thay thế và grep.",
  fsPaths: ["**"],
  multiInstance: true,
  supportsMobile: true,
  ui: {
    width: 980,
    height: 660,
    minWidth: 520,
    minHeight: 400,
  },
  fileAssociations: [
    {
      extensions: ["text/*", "txt", "md", "js", "atl", "json", "html", "css", "sql", "*"],
      label: "Mở và định dạng trong Notepad++",
      role: "editor",
    },
  ],
  files: {
    "main.atl": MAIN_ATL,
    "lib/workspace.atl": WORKSPACE_ATL,
  },
};
