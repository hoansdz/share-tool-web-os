import { describe, expect, it } from "vitest";
import type { HostAPI } from "../contracts/host-api";
import { validateUiJson } from "../contracts/ui";
import { uiApi } from "./ui-api";
import { createHandleUiMethods, isWidgetHandle, WidgetHandlePool } from "./widget-handles";

function makeStubHost(onRender: (json: string) => void): HostAPI {
  return {
    notify: () => undefined,
    log: () => undefined,
    app: { launchFile: () => "" },
    ui: {
      render: onRender,
      hasEvent: () => 0,
      eventType: () => "",
      eventNode: () => "",
      eventValue: () => "",
    },
    state: { get: () => "", set: () => undefined, remove: () => undefined, clear: () => undefined },
    data: { exists: () => 0, list: () => "[]", remove: () => 0, readText: () => "", writeText: () => undefined, mkdir: () => 0, stat: () => "" },
    fs: { open: () => 1, read: () => "", write: () => undefined, flush: () => undefined, close: () => undefined, exists: () => 0, list: () => "[]", remove: () => 0, readText: () => "", writeText: () => undefined, mkdir: () => 0, stat: () => "" },
    clipboard: { get: () => "", set: () => undefined },
    env: { profileJson: () => "{}" },
    net: { fetchJson: () => "{}" },
    json: { escape: (v) => JSON.stringify(v).slice(1, -1) },
  };
}

describe("Widget Handle Pool & Incremental Boundary Benchmark", () => {
  it("produces identical UISchema to uiApi across all core widget types", () => {
    let handleSchemaJson = "";
    const pool = new WidgetHandlePool();
    const ui = createHandleUiMethods(makeStubHost((json) => { handleSchemaJson = json; }), pool);

    const modHandle = ui.ui_modifier(8, 1, -1, 10, "", "#ffffff", "#0f172a");
    expect(isWidgetHandle(modHandle)).toBe(true);

    const leaf1 = ui.ui_button("b1", "Lưu", "primary", modHandle);
    const leaf2 = ui.ui_input("i1", "Tên", "WebOS", "Nhập...");
    const menu = ui.ui_context_menu(leaf1, [ui.ui_menu_item("m1", "Xóa", 1)]);
    const tab1 = ui.ui_tab("t1", "Chính");
    expect(ui.ui_tab_matched([tab1], "t1")).toBe("t1");
    const treeNode = ui.ui_tree_node("dir1", "Documents", [ui.ui_tree_node("f1", "a.txt", [], "file", 0, "txt")], "dir", 1);
    const tree = ui.ui_tree("tr1", [treeNode], "f1", 320, "Trống");
    const tabs = ui.ui_tabs("tabs1", [tab1], "t1", ui.ui_split(tree, ui.ui_col([menu, leaf2], 8), 30, "horizontal", 400, 8), "", 1);
    const table = ui.ui_table_id("tbl1", "Bảng", ["Cột 1", "Cột 2"], [ui.ui_cells(["A", "B"])]);
    const list = ui.ui_lazy_list("lst1", [ui.ui_list_item("Mục 1", "Phụ", "Meta", "Mới", "info", "it1")], 20, 240, 1);
    const modal = ui.ui_modal("Hộp thoại", "c1", 0, [ui.ui_text("Nội dung")]);
    const root = ui.ui_scaffold(ui.ui_col([tabs, table, list, modal], 10), ui.ui_toolbar([ui.ui_title("App")]), ui.ui_statusbar(["OK"]));
    ui.ui_render(root);

    const modStr = uiApi.modifier(8, 1, -1, 10, "", "#ffffff", "#0f172a");
    const strLeaf1 = uiApi.button("b1", "Lưu", "primary", modStr);
    const strLeaf2 = uiApi.input("i1", "Tên", "WebOS", "Nhập...");
    const strMenu = uiApi.contextMenu(strLeaf1, [uiApi.menuItem("m1", "Xóa", 1)]);
    const strTab1 = uiApi.tab("t1", "Chính");
    const strTreeNode = uiApi.treeNode("dir1", "Documents", [uiApi.treeNode("f1", "a.txt", [], "file", 0, "txt")], "dir", 1);
    const strTree = uiApi.tree("tr1", [strTreeNode], "f1", 320, "Trống");
    const strTabs = uiApi.tabs("tabs1", [strTab1], "t1", uiApi.split(strTree, uiApi.colGap(8, [strMenu, strLeaf2]), 30, "horizontal", 400, 8), "", 1);
    const strTable = uiApi.tableId("tbl1", "Bảng", ["Cột 1", "Cột 2"], [uiApi.cells(["A", "B"])]);
    const strList = uiApi.lazyList("lst1", [uiApi.listItem("Mục 1", "Phụ", "Meta", "Mới", "info", "it1")], 20, 240, 1);
    const strModal = uiApi.modal("Hộp thoại", "c1", 0, [uiApi.text("Nội dung")]);
    const expectedJson = uiApi.renderWidgetSchema(
      uiApi.scaffold(uiApi.colGap(10, [strTabs, strTable, strList, strModal]), uiApi.toolbar([uiApi.title("App")]), uiApi.statusBar(["OK"])),
    );

    const validatedHandle = validateUiJson(handleSchemaJson);
    const validatedExpected = validateUiJson(expectedJson);
    expect(validatedHandle.ok).toBe(true);
    expect(validatedExpected.ok).toBe(true);
    if (validatedHandle.ok && validatedExpected.ok) {
      expect(validatedHandle.schema).toEqual(validatedExpected.schema);
    }

    pool.reset();
    expect(pool.stats().nodeCount).toBe(0);
  });

  it("cuts intermediate boundary string traffic by >80% on deep 400-node trees compared to JSON strings", () => {
    let rendered = "";
    const pool = new WidgetHandlePool();
    const ui = createHandleUiMethods(makeStubHost((json) => { rendered = json; }), pool);

    // Build 10 folders x 40 files = 410 nested nodes via handle mode vs legacy JSON string mode
    let stringTrafficBytes = 0;
    const strFolders: string[] = [];
    const handleFolders: string[] = [];

    for (let d = 0; d < 10; d += 1) {
      const strFiles: string[] = [];
      const handleFiles: string[] = [];
      for (let f = 0; f < 40; f += 1) {
        const sFile = uiApi.treeNode(`dir-${d}/file-${f}.txt`, `file-${f}.txt`, [], "file", 0, "txt");
        stringTrafficBytes += sFile.length;
        strFiles.push(sFile);

        const hFile = ui.ui_tree_node(`dir-${d}/file-${f}.txt`, `file-${f}.txt`, [], "file", 0, "txt") as string;
        handleFiles.push(hFile);
      }
      const sDir = uiApi.treeNode(`dir-${d}`, `folder-${d}`, strFiles, "dir", 1);
      stringTrafficBytes += sDir.length;
      strFolders.push(sDir);

      const hDir = ui.ui_tree_node(`dir-${d}`, `folder-${d}`, handleFiles, "dir", 1) as string;
      handleFolders.push(hDir);
    }

    const strTree = uiApi.tree("tree", strFolders, "", 400, "");
    stringTrafficBytes += strTree.length;
    const strPage = uiApi.renderWidgetSchema(uiApi.col([strTree]));
    stringTrafficBytes += strPage.length;

    const hTree = ui.ui_tree("tree", handleFolders, "", 400, "") as string;
    const hCol = ui.ui_col([hTree]) as string;
    ui.ui_render(hCol);

    const stats = pool.stats();
    expect(rendered).toBe(strPage);
    expect(stats.nodeCount).toBe(412);
    // Intermediate handle strings across the boundary are tiny compared to nested JSON string concatenation
    expect(stats.handleCharsAllocated).toBeLessThan(stringTrafficBytes * 0.1);
  });
});
