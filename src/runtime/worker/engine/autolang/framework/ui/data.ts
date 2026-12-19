import { joinParts } from "../../sdk/source-slice";
import { dsFun, osEnum, osFun, sdkNative, uiNative } from "./ui-slice";

export const UI_DATA_SOURCE = joinParts(
  osEnum("TreeNodeKind"),
  osFun("__treeKindStr"),
  sdkNative("Table"),
  sdkNative("TableId"),
  sdkNative("Cells"),
  sdkNative("__ui_lazy_table"),
  sdkNative("__ui_lazy_list"),
  sdkNative("__ui_tree"),
  sdkNative("__ui_tree_node"),
  uiNative("__ui_datagrid"),
  uiNative("__ui_kanban"),
  uiNative("__ui_virtual_list"),
  `fun Tree(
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
}`,
  `fun TreeNode(
    id: String,
    label: String,
    children: String[] = [],
    kind: TreeNodeKind = TreeNodeKind.FILE,
    expanded: Bool = true,
    badge: String = ""
): Widget {
    val expandedFlag = if (expanded) 1 else 0
    return __ui_tree_node(id, label, children, __treeKindStr(kind), expandedFlag, badge)
}`,
  `fun LazyList(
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
}`,
  `fun LazyTable(
    caption: String,
    columns: String[],
    rows: String[],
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
    return __ui_lazy_table(wid, caption, columns, rows, pageSize, height, searchFlag, modifier)
}`,
  dsFun("DataGrid"),
  dsFun("Kanban"),
  dsFun("VirtualList"),
);
