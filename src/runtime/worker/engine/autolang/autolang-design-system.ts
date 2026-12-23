/**
 * Autolang-facing WebOS Design System library (`app_framework` extension).
 * Provides high-level Navigation, Layout, Action, Form, Data Display,
 * Feedback/Overlay, Chart/Graphics widgets, ModifierEx, and semantic Theme tokens.
 */
export const AUTOLANG_DESIGN_SYSTEM_SOURCE = `
enum ButtonSize {
    SM,
    MD,
    LG
}

enum Overflow {
    VISIBLE,
    HIDDEN,
    AUTO,
    SCROLL
}

enum Cursor {
    DEFAULT,
    POINTER,
    TEXT,
    MOVE,
    NOT_ALLOWED
}

enum ChartType {
    LINE,
    BAR,
    PIE,
    DONUT,
    AREA,
    SPARKLINE,
    GAUGE
}

fun __btnSizeStr(size: ButtonSize): String {
    return when (size) {
        ButtonSize.SM -> "sm"
        ButtonSize.LG -> "lg"
        else -> "md"
    }
}

fun __overflowStr(ov: Overflow): String {
    return when (ov) {
        Overflow.HIDDEN -> "hidden"
        Overflow.AUTO -> "auto"
        Overflow.SCROLL -> "scroll"
        else -> "visible"
    }
}

fun __cursorStr(cur: Cursor): String {
    return when (cur) {
        Cursor.POINTER -> "pointer"
        Cursor.TEXT -> "text"
        Cursor.MOVE -> "move"
        Cursor.NOT_ALLOWED -> "not-allowed"
        else -> "default"
    }
}

fun __chartTypeStr(ct: ChartType): String {
    return when (ct) {
        ChartType.LINE -> "line"
        ChartType.PIE -> "pie"
        ChartType.DONUT -> "donut"
        ChartType.AREA -> "area"
        ChartType.SPARKLINE -> "sparkline"
        ChartType.GAUGE -> "gauge"
        else -> "bar"
    }
}

@no_constructor
class Theme {
    static val SURFACE: String = "theme:surface"
    static val BACKGROUND: String = "theme:background"
    static val PRIMARY: String = "theme:primary"
    static val SECONDARY: String = "theme:secondary"
    static val TEXT: String = "theme:text"
    static val TEXT_MUTED: String = "theme:text-muted"
    static val BORDER: String = "theme:border"
    static val DANGER: String = "theme:danger"
    static val SUCCESS: String = "theme:success"
    static val WARNING: String = "theme:warning"
    static val ACCENT: String = "theme:accent"
}

// Extended Modifier
fun ModifierEx(
    minWidth: Int = -1,
    maxWidth: Int = -1,
    minHeight: Int = -1,
    maxHeight: Int = -1,
    paddingHorizontal: Int = -1,
    paddingVertical: Int = -1,
    radius: Int = -1,
    overflow: Overflow = Overflow.VISIBLE,
    cursor: Cursor = Cursor.DEFAULT,
    visible: Bool = true,
    disabled: Bool = false,
    background: String = "",
    color: String = "",
    border: Int = -1,
    borderColor: String = "",
    padding: Int = -1,
    fill: Int = -1,
    fillMaxWidth: Bool = false,
    fillMaxHeight: Bool = false,
    height: Int = -1,
    width: Int = -1,
    fontSize: Int = 0,
    fontWeight: String = "",
    textAlign: String = "",
    fontFamily: String = "",
    noWrap: Bool = false
): String {
    val visFlag = if (visible) 1 else 0
    val disFlag = if (disabled) 1 else 0
    val noWrapFlag = if (noWrap) 1 else 0
    return __ui_modifier_ext(
        minWidth, maxWidth, minHeight, maxHeight,
        paddingHorizontal, paddingVertical, radius,
        __overflowStr(overflow), __cursorStr(cursor),
        visFlag, disFlag, background, color, border, borderColor,
        padding, fill, fillMaxWidth, fillMaxHeight, height, width,
        fontSize, fontWeight, textAlign, fontFamily, noWrapFlag
    )
}

// 1. Navigation widgets
fun NavigationItem(
    id: String,
    label: String,
    icon: String = "",
    badge: String = "",
    group: String = "",
    disabled: Bool = false
): String {
    val disFlag = if (disabled) 1 else 0
    return __ui_nav_item(id, label, icon, badge, group, disFlag)
}

fun Sidebar(
    items: String[],
    selected: String = "",
    title: String = "",
    subtitle: String = "",
    collapsed: Bool = false,
    footer: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val colFlag = if (collapsed) 1 else 0
    return __ui_sidebar(wid, title, subtitle, selected, items, colFlag, footer, modifier)
}

fun NavigationRail(
    items: String[],
    selected: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_nav_rail(wid, selected, items, modifier)
}

fun BottomNavigation(
    items: String[],
    selected: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_bottom_nav(wid, selected, items, modifier)
}

fun Drawer(
    open: Bool,
    children: String[],
    title: String = "",
    side: String = "left",
    onClose: () -> Void = __os_noop,
    modifier: String = "",
    closeId: String = ""
): Widget {
    val cid = __os_next_id(closeId)
    if (__os_dispatch_active == 1 && OsUi.clicked(cid)) {
        __os_event_handled = 1
        onClose()
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_drawer(title, cid, openFlag, side, children, modifier)
}

fun AppBar(
    title: String,
    subtitle: String = "",
    actions: String[] = [],
    onBack: (() -> Void)? = null,
    onMenu: (() -> Void)? = null,
    backId: String = "",
    menuId: String = "",
    modifier: String = ""
): Widget {
    val bid = if (onBack != null || backId != "") __os_next_id(backId) else ""
    if (bid != "" && __os_dispatch_active == 1 && OsUi.clicked(bid)) {
        __os_event_handled = 1
        if (onBack != null) { onBack() }
        OsUi.__setSkipAlloc(1)
    }
    val mid = if (onMenu != null || menuId != "") __os_next_id(menuId) else ""
    if (mid != "" && __os_dispatch_active == 1 && OsUi.clicked(mid)) {
        __os_event_handled = 1
        if (onMenu != null) { onMenu() }
        OsUi.__setSkipAlloc(1)
    }
    return __ui_appbar(title, subtitle, bid, mid, actions, modifier)
}

fun MenuDefinition(id: String, label: String, items: String[]): String {
    return __ui_menu_def(id, label, items)
}

fun MenuBar(
    menus: String[],
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_menubar(wid, menus, modifier)
}

fun SegmentedControl(
    options: String[],
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_segmented(wid, options, value, modifier)
}

fun BreadcrumbItem(id: String, label: String): String {
    return __ui_breadcrumb_item(id, label)
}

fun Breadcrumb(
    items: String[],
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_breadcrumb(wid, items, modifier)
}

fun Pagination(
    page: Int,
    totalPages: Int,
    pageSize: Int = 0,
    totalItems: Int = -1,
    onChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_pagination(wid, page, totalPages, pageSize, totalItems, modifier)
}

fun StepItem(id: String, label: String, description: String = ""): String {
    return __ui_step_item(id, label, description)
}

fun Stepper(
    steps: String[],
    activeStep: Int = 0,
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_stepper(wid, steps, activeStep, modifier)
}

// 2. Layout widgets
fun Stack(children: String[], align: String = "stretch", justify: String = "start", modifier: String = ""): Widget {
    return __ui_stack(children, align, justify, modifier)
}

fun Wrap(children: String[], gap: Int = 8, align: String = "center", modifier: String = ""): Widget {
    return __ui_wrap(children, gap, align, modifier)
}

fun Center(children: String[], modifier: String = ""): Widget {
    return __ui_center(children, modifier)
}

fun Align(children: String[], align: String = "start", verticalAlign: String = "start", modifier: String = ""): Widget {
    return __ui_align(children, align, verticalAlign, modifier)
}

fun Box(children: String[], modifier: String = ""): Widget {
    return __ui_box(children, modifier)
}

fun Expanded(child: Widget, flex: Int = 1): Widget {
    return __ui_box([child], Modifier(fill = flex))
}

fun AspectRatio(ratio: Double, child: Widget, modifier: String = ""): Widget {
    return __ui_aspect_ratio(ratio, child, modifier)
}

fun ResponsiveLayout(desktop: Widget, tablet: String = "", mobile: String = "", modifier: String = ""): Widget {
    return __ui_responsive_layout(desktop, tablet, mobile, modifier)
}

fun AdaptiveScaffold(
    title: String,
    navigation: String[],
    selected: String,
    body: Widget,
    subtitle: String = "",
    topBar: String = "",
    bottomBar: String = "",
    actions: String[] = [],
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = "",
    sidebarFooter: String[] = [],
    activeBar: Bool = false
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val barFlag = if (activeBar) 1 else 0
    return __ui_adaptive_scaffold(wid, title, subtitle, navigation, selected, body, topBar, bottomBar, actions, sidebarFooter, barFlag, modifier)
}

fun ResizableSplit(
    first: Widget,
    second: Widget,
    ratio: Int = 30,
    direction: SplitDirection = SplitDirection.HORIZONTAL,
    height: Int = 460,
    gap: Int = 8,
    modifier: String = "",
    minFirstWidth: Int = 0,
    maxFirstWidth: Int = 0
): Widget {
    return __ui_resizable_split(first, second, ratio, __splitDirStr(direction), height, gap, minFirstWidth, maxFirstWidth, modifier)
}

fun Section(
    title: String,
    children: String[],
    subtitle: String = "",
    actions: String[] = [],
    modifier: String = ""
): Widget {
    return __ui_section(title, subtitle, children, actions, modifier)
}

fun StickyHeader(children: String[], offset: Int = 0, modifier: String = ""): Widget {
    return __ui_sticky_header(children, offset, modifier)
}

// 3. Action widgets
fun Icon(name: String, size: Int = 16, color: String = "", label: String = "", modifier: String = ""): Widget {
    return __ui_icon(name, size, color, label, modifier)
}

fun IconButton(
    icon: String,
    label: String,
    onClick: () -> Void = __os_noop,
    tone: ButtonTone = ButtonTone.GHOST,
    size: ButtonSize = ButtonSize.MD,
    disabled: Bool = false,
    loading: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    val disFlag = if (disabled) 1 else 0
    val loadFlag = if (loading) 1 else 0
    return __ui_icon_button(wid, icon, label, __btnToneStr(tone), __btnSizeStr(size), disFlag, loadFlag, modifier)
}

fun ButtonGroup(children: String[], attached: Bool = false, gap: Int = 6, modifier: String = ""): Widget {
    val attFlag = if (attached) 1 else 0
    return __ui_button_group(children, attFlag, gap, modifier)
}

fun DropdownButton(
    label: String,
    items: String[],
    onSelect: (String) -> Void = __os_noop_str,
    tone: ButtonTone = ButtonTone.OUTLINE,
    icon: String = "",
    disabled: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val disFlag = if (disabled) 1 else 0
    return __ui_dropdown_button(wid, label, items, __btnToneStr(tone), icon, disFlag, modifier)
}

fun SplitButton(
    label: String,
    items: String[],
    onClick: () -> Void = __os_noop,
    onSelect: (String) -> Void = __os_noop_str,
    tone: ButtonTone = ButtonTone.PRIMARY,
    disabled: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        val v = OsUi.value()
        if (v == "") { onClick() } else { onSelect(v) }
        OsUi.__setSkipAlloc(1)
    }
    val disFlag = if (disabled) 1 else 0
    return __ui_split_button(wid, label, items, __btnToneStr(tone), disFlag, modifier)
}

fun FloatingActionButton(
    onClick: () -> Void = __os_noop,
    icon: String = "plus",
    label: String = "",
    position: String = "bottom-right",
    tone: ButtonTone = ButtonTone.PRIMARY,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_fab(wid, icon, label, position, __btnToneStr(tone), modifier)
}

fun ToggleButton(
    label: String,
    pressed: Bool,
    onChange: (Bool) -> Void = __os_noop_bool,
    icon: String = "",
    disabled: Bool = false,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value() == "1")
        OsUi.__setSkipAlloc(1)
    }
    val pFlag = if (pressed) 1 else 0
    val dFlag = if (disabled) 1 else 0
    return __ui_toggle_button(wid, label, pFlag, icon, dFlag, modifier)
}

fun Link(
    label: String,
    href: String = "",
    external: Bool = true,
    disabled: Bool = false,
    onClick: () -> Void = __os_noop,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onClick()
        OsUi.__setSkipAlloc(1)
    }
    val extFlag = if (external) 1 else 0
    val disFlag = if (disabled) 1 else 0
    return __ui_link(wid, label, href, extFlag, disFlag, modifier)
}

fun Chip(
    label: String,
    selected: Bool = false,
    removable: Bool = false,
    tone: Tone = Tone.INFO,
    icon: String = "",
    onClick: () -> Void = __os_noop,
    onRemove: () -> Void = __os_noop,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(wid)) {
            __os_event_handled = 1
            onClick()
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.clicked(wid + ":remove")) {
            __os_event_handled = 1
            onRemove()
            OsUi.__setSkipAlloc(1)
        }
    }
    val selFlag = if (selected) 1 else 0
    val remFlag = if (removable) 1 else 0
    return __ui_chip(wid, label, selFlag, remFlag, __toneStr(tone), icon, modifier)
}

fun FilterChip(
    label: String,
    selected: Bool,
    onToggle: () -> Void = __os_noop,
    icon: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    return Chip(label = label, selected = selected, removable = false, tone = Tone.INFO, icon = icon, onClick = onToggle, modifier = modifier, id = id)
}

fun ActionMenu(
    items: String[],
    onSelect: (String) -> Void = __os_noop_str,
    label: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_action_menu(wid, items, label, modifier)
}

fun Tooltip(text: String, child: Widget, position: String = "top", modifier: String = ""): Widget {
    return __ui_tooltip(text, child, position, modifier)
}

// 4. Form widgets
fun Form(children: String[], gap: Int = 12, modifier: String = ""): Widget {
    return __ui_form(children, gap, modifier)
}

fun FormField(
    label: String,
    child: Widget,
    required: Bool = false,
    helperText: String = "",
    error: String = "",
    modifier: String = ""
): Widget {
    val reqFlag = if (required) 1 else 0
    return __ui_form_field(label, child, reqFlag, helperText, error, modifier)
}

fun SearchBar(
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "Tìm kiếm...",
    debounceMs: Int = 150,
    clearable: Bool = true,
    modifier: String = "",
    id: String = "",
    shortcut: String = "",
    onShortcut: () -> Void = __os_noop
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.changed(wid)) {
            __os_event_handled = 1
            onChange(OsUi.value())
            OsUi.__setSkipAlloc(1)
        } else if (shortcut != "" && OsUi.clicked(wid + ":shortcut")) {
            __os_event_handled = 1
            onShortcut()
            OsUi.__setSkipAlloc(1)
        }
    }
    val clrFlag = if (clearable) 1 else 0
    return __ui_search_bar(wid, value, placeholder, debounceMs, clrFlag, shortcut, modifier)
}

fun Autocomplete(
    label: String,
    value: String,
    options: String[],
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    error: String = "",
    helperText: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_autocomplete(wid, label, value, options, placeholder, error, helperText, modifier)
}

fun ComboBox(
    label: String,
    value: String,
    options: String[],
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    error: String = "",
    helperText: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_combobox(wid, label, value, options, placeholder, error, helperText, modifier)
}

fun MultiSelect(
    label: String,
    values: String[],
    options: String[],
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_multi_select(wid, label, values, options, placeholder, modifier)
}

fun TagInput(
    label: String,
    tags: String[],
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    maxTags: Int = 0,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_tag_input(wid, label, tags, placeholder, maxTags, modifier)
}

fun ColorPicker(
    label: String,
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    presets: String[] = [],
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_color_picker(wid, label, value, presets, modifier)
}

fun DateRangePicker(
    label: String,
    start: String,
    end: String,
    onChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_date_range_picker(wid, label, start, end, modifier)
}

fun Rating(
    label: String,
    value: Double,
    max: Int = 5,
    readOnly: Bool = false,
    onChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val roFlag = if (readOnly) 1 else 0
    return __ui_rating(wid, label, value, max, roFlag, modifier)
}

fun FileDropZone(
    label: String = "Kéo thả tệp vào đây",
    hint: String = "",
    accept: String = "",
    multiple: Bool = false,
    onDrop: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onDrop(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    val mulFlag = if (multiple) 1 else 0
    return __ui_file_dropzone(wid, label, hint, accept, mulFlag, modifier)
}

fun EditorAction(
    label: String,
    snippet: String,
    icon: String = "",
    tooltip: String = ""
): String {
    return __ui_editor_action(label, snippet, icon, tooltip)
}

fun RichTextEditor(
    label: String,
    value: String,
    onChange: (String) -> Void = __os_noop_str,
    placeholder: String = "",
    height: Int = 220,
    modifier: String = "",
    id: String = "",
    extraActions: String[] = [],
    trailingActions: String[] = []
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.changed(wid)) {
        __os_event_handled = 1
        onChange(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_rich_text_editor(wid, label, value, placeholder, height, extraActions, trailingActions, modifier)
}

// 5. Data Display widgets
fun DataGrid(
    columnsJson: String,
    rows: String[],
    caption: String = "",
    sortable: Bool = true,
    filterable: Bool = true,
    editable: Bool = false,
    pageSize: Int = 25,
    height: Int = 380,
    onRowClick: (String) -> Void = __os_noop_str,
    onCellEdit: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(wid)) {
            __os_event_handled = 1
            onRowClick(OsUi.value())
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.changed(wid)) {
            __os_event_handled = 1
            onCellEdit(OsUi.value())
            OsUi.__setSkipAlloc(1)
        }
    }
    val sFlag = if (sortable) 1 else 0
    val fFlag = if (filterable) 1 else 0
    val eFlag = if (editable) 1 else 0
    return __ui_datagrid(wid, caption, columnsJson, rows, sFlag, fFlag, eFlag, pageSize, height, modifier)
}

fun CalendarEvent(
    id: String,
    title: String,
    date: String,
    time: String = "",
    endTime: String = "",
    tone: Tone = Tone.INFO,
    description: String = ""
): String {
    return __ui_calendar_event(id, title, date, time, endTime, __toneStr(tone), description)
}

fun Calendar(
    month: String,
    selectedDate: String = "",
    events: String[] = [],
    onSelectDate: (String) -> Void = __os_noop_str,
    onMonthChange: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = "",
    showNavigation: Bool = true
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(wid)) {
            __os_event_handled = 1
            onSelectDate(OsUi.value())
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.changed(wid + ":month")) {
            __os_event_handled = 1
            onMonthChange(OsUi.value())
            OsUi.__setSkipAlloc(1)
        }
    }
    val navFlag = if (showNavigation) 1 else 0
    return __ui_calendar(wid, month, selectedDate, events, navFlag, modifier)
}

fun WeekCalendar(
    weekStart: String,
    selectedDate: String = "",
    events: String[] = [],
    onSelectDate: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelectDate(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_week_calendar(wid, weekStart, selectedDate, events, modifier)
}

fun Agenda(
    items: String[],
    emptyText: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_agenda(wid, items, emptyText, modifier)
}

fun TimelineItem(title: String, time: String = "", description: String = "", tone: Tone = Tone.INFO, id: String = ""): String {
    return __ui_timeline_item(title, time, description, __toneStr(tone), id)
}

fun Timeline(items: String[], modifier: String = ""): Widget {
    return __ui_timeline(items, modifier)
}

fun Kanban(
    columnsJson: String,
    onCardClick: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onCardClick(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_kanban(wid, columnsJson, modifier)
}

fun Avatar(name: String, src: String = "", size: String = "md", status: String = "", modifier: String = ""): Widget {
    return __ui_avatar(name, src, size, status, modifier)
}

fun Tag(label: String, tone: Tone = Tone.INFO, removable: Bool = false, onRemove: () -> Void = __os_noop, modifier: String = "", id: String = ""): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onRemove()
        OsUi.__setSkipAlloc(1)
    }
    val remFlag = if (removable) 1 else 0
    return __ui_tag(wid, label, __toneStr(tone), remFlag, modifier)
}

fun KeyValue(label: String, value: String, mono: Bool = false, copyable: Bool = false, modifier: String = ""): Widget {
    val mFlag = if (mono) 1 else 0
    val cFlag = if (copyable) 1 else 0
    return __ui_key_value(label, value, mFlag, cFlag, modifier)
}

fun DescriptionList(itemsJson: String, columns: Int = 2, modifier: String = ""): Widget {
    return __ui_description_list(itemsJson, columns, modifier)
}

fun Accordion(itemsJson: String, allowMultiple: Bool = false, modifier: String = ""): Widget {
    val amFlag = if (allowMultiple) 1 else 0
    return __ui_accordion(itemsJson, amFlag, modifier)
}

fun EmptyState(
    title: String,
    description: String = "",
    actionLabel: String = "",
    onAction: () -> Void = __os_noop,
    modifier: String = "",
    actionId: String = ""
): Widget {
    val aid = if (actionLabel != "") __os_next_id(actionId) else ""
    if (aid != "" && __os_dispatch_active == 1 && OsUi.clicked(aid)) {
        __os_event_handled = 1
        onAction()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_empty_state(title, description, actionLabel, aid, modifier)
}

fun Skeleton(variant: String = "text", lines: Int = 3, height: Int = 0, width: Int = 0, modifier: String = ""): Widget {
    return __ui_skeleton(variant, lines, height, width, modifier)
}

fun VirtualList(
    items: String[],
    itemHeight: Int = 48,
    height: Int = 340,
    emptyText: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        onSelect(OsUi.value())
        OsUi.__setSkipAlloc(1)
    }
    return __ui_virtual_list(wid, items, itemHeight, height, emptyText, modifier)
}

// 6. Feedback & Overlay widgets
fun Spinner(size: String = "md", label: String = "", modifier: String = ""): Widget {
    return __ui_spinner(size, label, modifier)
}

fun LoadingOverlay(open: Bool, label: String = "", child: String = "", modifier: String = ""): Widget {
    val openFlag = if (open) 1 else 0
    return __ui_loading_overlay(openFlag, label, child, modifier)
}

fun Snackbar(
    open: Bool,
    message: String,
    actionLabel: String = "",
    tone: Tone = Tone.INFO,
    onAction: () -> Void = __os_noop,
    onDismiss: () -> Void = __os_noop,
    modifier: String = "",
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1 && OsUi.clicked(wid)) {
        __os_event_handled = 1
        if (OsUi.value() == "action") { onAction() } else { onDismiss() }
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_snackbar(wid, openFlag, message, actionLabel, __toneStr(tone), modifier)
}

fun Popover(triggerLabel: String, children: String[], open: Bool = false, modifier: String = "", id: String = ""): Widget {
    val wid = __os_next_id(id)
    val openFlag = if (open) 1 else 0
    return __ui_popover(wid, triggerLabel, children, openFlag, modifier)
}

fun BottomSheet(
    open: Bool,
    children: String[],
    title: String = "",
    onClose: () -> Void = __os_noop,
    modifier: String = "",
    closeId: String = ""
): Widget {
    val cid = __os_next_id(closeId)
    if (__os_dispatch_active == 1 && OsUi.clicked(cid)) {
        __os_event_handled = 1
        onClose()
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_bottom_sheet(title, cid, openFlag, children, modifier)
}

fun SideSheet(
    open: Bool,
    children: String[],
    title: String = "",
    side: String = "right",
    width: Int = 360,
    onClose: () -> Void = __os_noop,
    modifier: String = "",
    closeId: String = ""
): Widget {
    val cid = __os_next_id(closeId)
    if (__os_dispatch_active == 1 && OsUi.clicked(cid)) {
        __os_event_handled = 1
        onClose()
        OsUi.__setSkipAlloc(1)
    }
    val openFlag = if (open) 1 else 0
    return __ui_side_sheet(title, cid, openFlag, side, width, children, modifier)
}

fun Banner(
    tone: Tone,
    message: String,
    title: String = "",
    actionLabel: String = "",
    onAction: () -> Void = __os_noop,
    onDismiss: (() -> Void)? = null,
    dismissId: String = "",
    actionId: String = "",
    modifier: String = ""
): Widget {
    val did = if (onDismiss != null || dismissId != "") __os_next_id(dismissId) else ""
    if (did != "" && __os_dispatch_active == 1 && OsUi.clicked(did)) {
        __os_event_handled = 1
        if (onDismiss != null) { onDismiss() }
        OsUi.__setSkipAlloc(1)
    }
    val aid = if (actionLabel != "") __os_next_id(actionId) else ""
    if (aid != "" && __os_dispatch_active == 1 && OsUi.clicked(aid)) {
        __os_event_handled = 1
        onAction()
        OsUi.__setSkipAlloc(1)
    }
    return __ui_banner(__toneStr(tone), title, message, did, actionLabel, aid, modifier)
}

fun ConfirmDialog(
    title: String,
    message: String,
    open: Bool,
    onConfirm: () -> Void = __os_noop,
    onCancel: () -> Void = __os_noop,
    confirmLabel: String = "Xác nhận",
    cancelLabel: String = "Hủy",
    danger: Bool = false,
    confirmId: String = "",
    cancelId: String = "",
    modifier: String = ""
): Widget {
    val cid = __os_next_id(confirmId)
    val xid = __os_next_id(cancelId)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(cid)) {
            __os_event_handled = 1
            onConfirm()
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.clicked(xid)) {
            __os_event_handled = 1
            onCancel()
            OsUi.__setSkipAlloc(1)
        }
    }
    val openFlag = if (open) 1 else 0
    val dangerFlag = if (danger) 1 else 0
    return __ui_confirm_dialog(title, message, openFlag, cid, xid, confirmLabel, cancelLabel, dangerFlag, modifier)
}

fun ProgressRing(
    value: Double,
    size: Int = 64,
    strokeWidth: Int = 6,
    label: String = "",
    tone: Tone = Tone.INFO,
    modifier: String = ""
): Widget {
    return __ui_progress_ring(value, size, strokeWidth, label, __toneStr(tone), modifier)
}

// 7. Chart & Graphics widgets
fun Chart(
    chartType: ChartType,
    seriesJson: String,
    labels: String[] = [],
    title: String = "",
    height: Int = 200,
    value: Double = 0.0,
    max: Double = 0.0,
    unit: String = "",
    showLegend: Bool = true,
    modifier: String = ""
): Widget {
    val legFlag = if (showLegend) 1 else 0
    return __ui_chart(__chartTypeStr(chartType), title, seriesJson, labels, height, value, max, unit, legFlag, modifier)
}

fun LineChart(seriesJson: String, labels: String[] = [], title: String = "", height: Int = 200, modifier: String = ""): Widget {
    return Chart(ChartType.LINE, seriesJson, labels, title, height, 0.0, 0.0, "", true, modifier)
}

fun BarChart(seriesJson: String, labels: String[] = [], title: String = "", height: Int = 200, modifier: String = ""): Widget {
    return Chart(ChartType.BAR, seriesJson, labels, title, height, 0.0, 0.0, "", true, modifier)
}

fun PieChart(seriesJson: String, labels: String[] = [], title: String = "", height: Int = 200, modifier: String = ""): Widget {
    return Chart(ChartType.PIE, seriesJson, labels, title, height, 0.0, 0.0, "", true, modifier)
}

fun DonutChart(seriesJson: String, labels: String[] = [], title: String = "", height: Int = 200, modifier: String = ""): Widget {
    return Chart(ChartType.DONUT, seriesJson, labels, title, height, 0.0, 0.0, "", true, modifier)
}

fun AreaChart(seriesJson: String, labels: String[] = [], title: String = "", height: Int = 200, modifier: String = ""): Widget {
    return Chart(ChartType.AREA, seriesJson, labels, title, height, 0.0, 0.0, "", true, modifier)
}

fun Sparkline(seriesJson: String, height: Int = 48, modifier: String = ""): Widget {
    return Chart(ChartType.SPARKLINE, seriesJson, [], "", height, 0.0, 0.0, "", false, modifier)
}

fun Gauge(value: Double, max: Double = 100.0, unit: String = "%", title: String = "", height: Int = 150, modifier: String = ""): Widget {
    return Chart(ChartType.GAUGE, "[]", [], title, height, value, max, unit, false, modifier)
}

fun Canvas(width: Int, height: Int, commandsJson: String, modifier: String = ""): Widget {
    return __ui_canvas(width, height, commandsJson, modifier)
}
`;
