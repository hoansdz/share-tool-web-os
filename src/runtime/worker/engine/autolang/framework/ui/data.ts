import { defineAutolangModule, joinParts, specNatives } from "../define";

export const UI_DATA = defineAutolangModule({
  id: "ui/data",
  category: "ui",
  autoImport: false,
  description: "Table, Cells, LazyList, Tree, TreeNode, TreeNodeKind, GridColumn, DataGrid, Kanban, VirtualList",
  deps: ["app/core", "os/core"],
  source: joinParts(
    `enum TreeNodeKind {
    FILE,
    DIR
}

fun __treeKindStr(kind: TreeNodeKind): String {
    return when (kind) {
        TreeNodeKind.DIR -> "dir"
        else -> "file"
    }
}`,
    specNatives("Table", "Cells", "__ui_lazy_list", "__ui_tree", "__ui_tree_node"),
    `@native("__ui_grid_column")
fun __ui_grid_column(label: String, key: String, sortable: Int, editable: Int, width: Int): String

@native("__ui_datagrid")
fun __ui_datagrid(id: String, caption: String, columns: String[], rows: String[], sortable: Int, filterable: Int, editable: Int, pageSize: Int, height: Int, rightClick: Int, modifier: String): String

@native("__ui_kanban")
fun __ui_kanban(id: String, columnsJson: String, modifier: String): String

@native("__ui_virtual_list")
fun __ui_virtual_list(id: String, items: String[], itemHeight: Int, height: Int, emptyText: String, modifier: String): String

fun Tree(
    nodes: String[],
    selected: String = "",
    height: Int = 380,
    emptyText: String = "",
    modifier: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    onRightClick: (String) -> Void = __os_noop_str,
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(wid)) {
            __os_event_handled = 1
            onSelect(OsUi.value())
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.rightClicked(wid)) {
            __os_event_handled = 1
            onRightClick(OsUi.value())
            OsUi.__setSkipAlloc(1)
        }
    }
    return __ui_tree(wid, nodes, selected, height, emptyText, modifier)
}

fun TreeNode(
    id: String,
    label: String,
    children: String[] = [],
    kind: TreeNodeKind = TreeNodeKind.FILE,
    expanded: Bool = true,
    badge: String = ""
): Widget {
    val expandedFlag = if (expanded) 1 else 0
    return __ui_tree_node(id, label, children, __treeKindStr(kind), expandedFlag, badge)
}

fun LazyList(
    items: String[],
    pageSize: Int = 40,
    height: Int = 340,
    searchable: Bool = true,
    modifier: String = "",
    onSelect: (String) -> Void = __os_noop_str,
    onRightClick: (String) -> Void = __os_noop_str,
    id: String = ""
): Widget {
    val wid = __os_next_id(id)
    if (__os_dispatch_active == 1) {
        if (OsUi.clicked(wid)) {
            __os_event_handled = 1
            onSelect(OsUi.value())
            OsUi.__setSkipAlloc(1)
        } else if (OsUi.rightClicked(wid)) {
            __os_event_handled = 1
            onRightClick(OsUi.value())
            OsUi.__setSkipAlloc(1)
        }
    }
    val searchFlag = if (searchable) 1 else 0
    return __ui_lazy_list(wid, items, pageSize, height, searchFlag, modifier)
}

fun GridColumn(label: String, key: String = "", sortable: Bool = true, editable: Bool = true, width: Int = 0): String {
    val sFlag = if (sortable) 1 else 0
    val eFlag = if (editable) 1 else 0
    return __ui_grid_column(label, key, sFlag, eFlag, width)
}

fun DataGrid(
    columns: String[],
    rows: String[],
    caption: String = "",
    sortable: Bool = true,
    filterable: Bool = true,
    editable: Bool = false,
    pageSize: Int = 25,
    height: Int = 380,
    onRowClick: (String) -> Void = __os_noop_str,
    onCellEdit: (String) -> Void = __os_noop_str,
    onRightClick: ((String) -> Void)? = null,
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
        } else if (onRightClick != null && OsUi.rightClicked(wid)) {
            __os_event_handled = 1
            onRightClick(OsUi.value())
            OsUi.__setSkipAlloc(1)
        }
    }
    val sFlag = if (sortable) 1 else 0
    val fFlag = if (filterable) 1 else 0
    val eFlag = if (editable) 1 else 0
    val rFlag = if (onRightClick != null) 1 else 0
    return __ui_datagrid(wid, caption, columns, rows, sFlag, fFlag, eFlag, pageSize, height, rFlag, modifier)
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
}`,
  ),
});
