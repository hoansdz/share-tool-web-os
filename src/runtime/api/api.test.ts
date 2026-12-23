import { describe, expect, it } from "vitest";
import type { HostAPI } from "../contracts/host-api";
import { validateUiJson } from "../contracts/ui";
import { inspectSpecs } from "./native-spec";
import {
  MAX_DB_FILTER_BYTES,
  MAX_DB_VALUE_BYTES,
  OS_CAPABILITY_SPECS,
  createOsApi,
  osFilePickerNode,
} from "./os-api";
import { AUTOLANG_OS_NATIVE_NAMES } from "./autolang-os-api";
import { OS_SDK_SOURCE, OS_SDK_SPECS, createOsSdkMethods } from "./os-sdk";
import { COMPOSE_UI_SPECS, UI_SPECS, modifierField, uiApi } from "./ui-api";
import { FRAMEWORK_MODULES } from "../worker/engine/autolang/framework/registry";

describe("app API specs", () => {
  it("has no duplicate or malformed natives", () => {
    expect(inspectSpecs(OS_SDK_SPECS)).toEqual([]);
  });

  it("generates standardized Autolang declarations without legacy flat os_* or ui_* globals", () => {
    for (const name of [
      "Render",
      "Scaffold",
      "Text",
    ]) {
      expect(OS_SDK_SOURCE).toContain(`fun ${name}(`);
    }
    const frameworkText = FRAMEWORK_MODULES.map((m) => m.source).join("\n");
    for (const name of [
      "Modifier",
      "Row",
      "Column",
      "Card",
      "Toolbar",
      "StatusBar",
      "Title",
      "DataGrid",
      "Button",
      "Input",
      "TextArea",
      "Select",
      "Checkbox",
      "Collapsible",
      "Badge",
      "Stat",
      "Alert",
      "ListItem",
      "Split",
      "TreeNode",
      "Image",
      "FilePicker",
    ]) {
      const target = name === "FilePicker" ? OS_SDK_SOURCE : frameworkText;
      expect(target).toContain(name === "FilePicker" ? "ui_file_picker" : `fun ${name}(`);
    }
    expect(OS_SDK_SOURCE).toContain('tone: String = "primary"');
    expect(OS_SDK_SOURCE).toContain('rows: Int = 8');
    expect(OS_SDK_SOURCE).toContain("fun __ui_textarea(");
    expect(OS_SDK_SOURCE).toContain("fun Render(widget: String): Void");
    for (const legacyFn of [
      "fun os_state_set(",
      "fun os_notify(",
      "fun os_data_read_text(",
      "fun ui_button(",
      "fun ui_render(",
      "fun Clicked(",
      "fun Changed(",
    ]) {
      expect(OS_SDK_SOURCE).not.toContain(legacyFn);
    }
    const publicText = FRAMEWORK_MODULES.map((m) => m.source)
      .join("\n")
      .split(/\r?\n/)
      .filter((line) => !line.includes("fun __") && !line.startsWith("@native"))
      .join("\n");
    expect(publicText).toContain("checked: Bool");
    expect(publicText).toContain("defaultOpen: Bool = true");
    for (const legacyParam of [
      "tone: String",
      "direction: String",
      "kind: String",
      "fit: String",
      "mode: String",
    ]) {
      expect(publicText).not.toContain(legacyParam);
    }
  });

  it("declares each merged widget once, without its former duplicates", () => {
    const source = [OS_SDK_SOURCE, ...FRAMEWORK_MODULES.map((m) => m.source)].join("\n");
    for (const name of [
      "RowEx", "ColumnEx", "CardEx", "CardSub", "ToolbarEx", "StatusBarEx", "ModifierEx", "Heading",
      "FilterChip", "LineChart", "BarChart", "PieChart", "DonutChart", "AreaChart", "ResizableSplit", "LazyTable",
      "toast", "listEntries", "statEntry", "grep",
    ]) {
      expect(source).not.toMatch(new RegExp(`fun ${name}\\(`));
    }
    for (const name of ["Row", "Column", "Card", "Toolbar", "StatusBar", "Modifier", "Title", "Split", "DataGrid", "Chart"]) {
      expect(source.match(new RegExp(`fun ${name}\\(`, "g")), name).toHaveLength(1);
    }
  });

  it("exposes the Compose-style surface", () => {
    const names = new Set(COMPOSE_UI_SPECS.map((spec) => spec.name));
    for (const name of [
      "Render",
      "Scaffold",
      "Row",
      "Column",
      "Text",
      "Clicked",
      "Changed",
    ]) {
      expect(names.has(name)).toBe(true);
    }
    expect(OS_SDK_SOURCE).toContain("fun __ui_textarea(");
    expect(OS_SDK_SOURCE).toContain("fun Render(widget: String): Void");
  });

  it("keeps capability names stable", () => {
    expect(OS_CAPABILITY_SPECS.map((spec) => spec.name)).toEqual([
      "os_restore_int", "os_save_int",
      "os_restore_string", "os_save_string",
      "os_restore_boolean", "os_save_boolean",
      "os_restore_double", "os_save_double",
      "os_notify",
      "os_log",
      "os_ui_render",
      "os_ui_has_event",
      "os_ui_event_type",
      "os_ui_event_node",
      "os_ui_event_value",
      "os_state_get",
      "os_state_set",
      "os_state_remove",
      "os_state_clear",
      "os_app_launch_file",
      "os_data_exists",
      "os_data_list",
      "os_data_remove",
      "os_data_read_text",
      "os_data_write_text",
      "os_data_mkdir",
      "os_data_stat",
      "os_fs_open",
      "os_fs_read",
      "os_fs_write",
      "os_fs_flush",
      "os_fs_close",
      "os_fs_exists",
      "os_fs_list",
      "os_fs_remove",
      "os_fs_read_text",
      "os_fs_write_text",
      "os_fs_mkdir",
      "os_fs_stat",
      "os_json_escape",
      "os_net_fetch",
      "os_env_profile",
      "os_format_code",
      "os_time_now_str",
      "os_time_add_minutes",
      "os_time_diff_minutes",
      "os_time_is_valid",
      "os_schedule_set",
      "os_schedule_cancel",
      "os_db_put",
      "os_db_get",
      "os_db_remove",
      "os_db_list",
      "os_db_count",
      "os_db_clear",
      "os_auth_user_id",
      "os_auth_can",
      "os_ui_toast",
      "os_app_open",
      "os_file_picker",
    ]);
  });

  it("exposes the standardized static Os* API with enums and binds all natives", () => {
    expect(OS_SDK_SOURCE).toContain("@no_constructor");
    expect(OS_SDK_SOURCE).toContain("class OsFs {");
    expect(OS_SDK_SOURCE).toContain("class Os {");
    expect(OS_SDK_SOURCE).toContain("enum Tone {");
    expect(OS_SDK_SOURCE).toContain("enum ButtonTone {");
    expect(OS_SDK_SOURCE).toContain("enum SplitDirection {");
    expect(OS_SDK_SOURCE).toContain("enum TreeNodeKind {");
    expect(OS_SDK_SOURCE).toContain("enum ImageFit {");
    expect(OS_SDK_SOURCE).toContain("enum FilePickerMode {");
    expect(OS_SDK_SOURCE).not.toContain("@js_object");
    const noop = () => undefined;
    const methods = createOsSdkMethods({
      notify: noop,
      log: noop,
      app: { launchFile: () => "" },
      ui: { render: noop, hasEvent: () => 0, eventType: () => "", eventNode: () => "", eventValue: () => "" },
      state: { get: () => "", set: noop, remove: noop, clear: noop },
      data: { exists: () => 0, list: () => "[]", remove: () => 0, readText: () => "", writeText: noop, mkdir: () => 0, stat: () => "" },
      fs: { open: () => 1, read: () => "", write: noop, flush: noop, close: noop, exists: () => 0, list: () => "[]", remove: () => 0, readText: () => "", writeText: noop, mkdir: () => 0, stat: () => "" },
      env: { profileJson: () => "{}" },
      clipboard: { get: () => "", set: noop },
      net: { fetchJson: () => "{}" },
      json: { escape: (v) => v },
    });
    for (const nativeName of AUTOLANG_OS_NATIVE_NAMES) {
      expect(typeof methods[nativeName]).toBe("function");
    }
  });
});

describe("uiApi", () => {
  it("builds a schema that passes the renderer contract", () => {
    const page = uiApi.page([
      uiApi.title("Note"),
      uiApi.heading("Heading"),
      uiApi.text("Body"),
      uiApi.muted("Muted"),
      uiApi.row([uiApi.badge("ok")]),
      uiApi.col([uiApi.divider()]),
      uiApi.card("Card", [uiApi.code("const x = 1")]),
      uiApi.cardSub("Card", "Subtitle", [uiApi.progress(0.5)]),
      uiApi.panel([uiApi.stat("Buffer", "ok")]),
      uiApi.button("save", "Save"),
      uiApi.input("q", "Query", "hi"),
      uiApi.textarea("editor", "Text", 'line\n"quote"', 6),
      uiApi.select("sel", "Pick", "a", ["a", "b"]),
      uiApi.checkbox("chk", "Check", 1),
      uiApi.alert("warn", "Careful", "message"),
      uiApi.list(["a", "b"]),
      uiApi.tabs("tabs", [uiApi.tab("t1", "One")], "t1", uiApi.col([uiApi.text("inside")])),
      uiApi.table("Rows", ["A", "B"], [uiApi.cells(["1", "2"])]),
      uiApi.rowGap(2, [uiApi.badge("tight")]),
      uiApi.colGap(4, [uiApi.progressPercent(25)]),
    ]);

    const result = validateUiJson(page);
    if (!result.ok) throw new Error(result.error);
    expect(result.schema.root.type).toBe("column");
  });

  it("builds a valid filepicker schema and exposes its alias", () => {
    const node = uiApi.filePicker(
      "pick",
      "Chọn tệp",
      "Documents/a.txt",
      "file",
      "Documents",
      "Chọn tệp…",
      420,
      "Chưa có tệp",
      uiApi.modifier(4),
    );
    expect(JSON.parse(node)).toMatchObject({
      type: "filepicker",
      id: "pick",
      label: "Chọn tệp",
      value: "Documents/a.txt",
      mode: "file",
      startDir: "Documents",
      placeholder: "Chọn tệp…",
      height: 420,
      emptyText: "Chưa có tệp",
      modifier: { padding: 4 },
    });
    const result = validateUiJson(JSON.stringify({ root: JSON.parse(node) }));
    if (!result.ok) throw new Error(result.error);
    expect(result.schema.root.type).toBe("filepicker");

    const clamped = JSON.parse(uiApi.filePicker("dir", "", "", "dir", "", "", 20)) as {
      height: number;
      mode: string;
    };
    expect(clamped.height).toBe(120);
    expect(clamped.mode).toBe("dir");
    expect(JSON.parse(uiApi.filePicker("x", "", "", "invalid", "", "", 5000)).mode).toBe("file");

    const names = new Set(UI_SPECS.map((spec) => spec.name));
    expect(names.has("ui_file_picker")).toBe(true);
    expect(names.has("FilePicker")).toBe(true);

    const spec = UI_SPECS.find((item) => item.name === "ui_file_picker");
    const built = spec?.handler({} as HostAPI, ["pick", "Chọn", "Documents/a.txt", "dir", "Apps", "Nhập", 300, "Trống", ""]);
    const parsed = JSON.parse(String(built)) as { type: string; mode: string; height: number };
    expect(parsed).toMatchObject({ type: "filepicker", mode: "dir", height: 300 });
  });

  it("escapes user strings without altering them", () => {
    const tricky = 'Anh "A" \\ đường dẫn C:\\tmp\nDòng 2 ${not} $5';
    for (const node of [uiApi.title(tricky), uiApi.textarea("id", "L", tricky)]) {
      const parsed = JSON.parse(node) as { value: string };
      expect(parsed.value).toBe(tricky);
    }
  });

  it("keeps fractions exact and table rows nested", () => {
    expect(JSON.parse(uiApi.progress(0.5))).toEqual({ type: "progress", value: 0.5 });
    expect(JSON.parse(uiApi.progressPercent(25))).toEqual({ type: "progress", value: 0.25 });

    const table = JSON.parse(uiApi.table("C", ["A", "B"], [uiApi.cells(["1", "2"])])) as {
      rows: string[][];
    };
    expect(table.rows).toEqual([["1", "2"]]);
  });

  it("reports a malformed nested tree instead of silently dropping a child", () => {
    expect(() => uiApi.treeNode("root","Root",["bad"],"dir")).toThrow("invalid child JSON at index 0");
  });

  it("uses the 1/0 checkbox convention and empty child lists", () => {
    expect(JSON.parse(uiApi.checkbox("c", "C", 1)).checked).toBe(true);
    expect(JSON.parse(uiApi.checkbox("c", "C", 0)).checked).toBe(false);
    expect(uiApi.children([])).toBe("[]");
  });
});

describe("Modifier", () => {
  it("serializes only the options that were set", () => {
    expect(uiApi.modifier()).toBe("{}");
    expect(JSON.parse(uiApi.modifier(12))).toEqual({ padding: 12 });
    expect(JSON.parse(uiApi.modifier(12, 1, 120, 999, "center"))).toEqual({
      padding: 12,
      fill: 1,
      width: 120,
      rounded: 999,
      align: "center",
    });
  });

  it("clamps values into the range the validator accepts", () => {
    expect(JSON.parse(uiApi.modifier(500, 99, 99_999, 9_999))).toEqual({
      padding: 64,
      fill: 4,
      width: 2000,
      rounded: 999,
    });
  });

  it("keeps only whitelisted style keys", () => {
    expect(modifierField('{"padding":4,"type":"button","children":[],"id":"x"}')).toBe(
      ',"modifier":{"padding":4}',
    );
    expect(modifierField('{"align":"diagonal"}')).toBe("");
    expect(modifierField('{"padding":"big"}')).toBe("");
    expect(modifierField('["padding"]')).toBe("");
    expect(modifierField("not json")).toBe("");
    expect(modifierField("")).toBe("");
  });

  it("survives the renderer contract on every builder", () => {
    const mod = uiApi.modifier(8, 1, 200, 999, "end");
    const page = uiApi.page(
      [
        uiApi.title("T", mod),
        uiApi.muted("M", mod),
        uiApi.row([uiApi.badge("x", "info", mod)], mod),
        uiApi.col([uiApi.divider(mod)], mod),
        uiApi.card("C", [uiApi.code("y", mod)], mod),
        uiApi.panel([uiApi.list(["a"], mod)], mod),
        uiApi.button("b", "B", "ghost", mod),
        uiApi.input("i", "I", "v", "ph", mod),
        uiApi.textarea("e", "L", "v", 4, "ph", mod),
        uiApi.select("s", "S", "a", ["a"], mod),
        uiApi.checkbox("c", "C", 1, mod),
        uiApi.stat("k", "v", "h", "warn", mod),
        uiApi.alert("warn", "T", "m", mod),
        uiApi.progress(0.5, mod),
        uiApi.table("Cap", ["A"], [uiApi.cells(["1"])], mod),
        uiApi.tabs("t", [uiApi.tab("t1", "One")], "t1", uiApi.text("in", mod), mod),
      ],
      mod,
    );

    const result = validateUiJson(page);
    if (!result.ok) throw new Error(result.error);
    expect(result.schema.root.modifier).toEqual({ padding: 8, fill: 1, width: 200, rounded: 999, align: "end" });
  });

  it("is exposed as the Compose-style Modifier native", () => {
    const names = new Set(COMPOSE_UI_SPECS.map((spec) => spec.name));
    expect(names.has("Modifier")).toBe(true);
    expect(names.has("Value")).toBe(true);
    expect(FRAMEWORK_MODULES.map((m) => m.source).join("\n")).toContain("fun Modifier(");
    expect(OS_SDK_SOURCE).toContain("modifier: String = \"\"");
  });

  it("builds valid WebView, ContextMenu, listId and tableId schemas", () => {
    const page = uiApi.page([
      uiApi.webview("https://example.com", "Example", 400),
      uiApi.contextMenu(
        uiApi.listId("notes", ["Mục 1", "Mục 2"]),
        [uiApi.menuItem("edit", "Sửa"), uiApi.menuItem("del", "Xóa", 1)],
      ),
      uiApi.onRightClick(uiApi.tableId("rows", "Bảng", ["A", "B"], [uiApi.cells(["1", "2"])])),
    ]);
    const result = validateUiJson(page);
    if (!result.ok) throw new Error(result.error);
    expect(result.schema.root.type).toBe("column");
    const names = new Set(COMPOSE_UI_SPECS.map((spec) => spec.name));
    expect(names.has("WebView")).toBe(true);
    expect(names.has("ContextMenu")).toBe(true);
    expect(names.has("OnRightClick")).toBe(true);
    expect(names.has("RightClicked")).toBe(true);
    expect(names.has("Grid")).toBe(true);
    expect(names.has("Scroll")).toBe(true);
    expect(names.has("Collapsible")).toBe(true);
    expect(names.has("Resized")).toBe(true);
    expect(names.has("ViewportWidth")).toBe(true);
    expect(names.has("ViewportHeight")).toBe(true);
    expect(OS_SDK_SOURCE).toContain("fun __ui_lazy_list(");
  });

  it("reads resize viewport dimensions cleanly in createOsApi", () => {
    const api = createOsApi({
      notify: () => undefined,
      log: () => undefined,
      app: { launchFile: () => "" },
      ui: {
        render: () => undefined,
        hasEvent: () => 1,
        eventType: () => "resize",
        eventNode: () => "window",
        eventValue: () => '{"width":920,"height":640}',
      },
      state: { get: () => "", set: () => undefined, remove: () => undefined, clear: () => undefined },
      data: {
        exists: () => 0,
        list: () => "[]",
        remove: () => 0,
        readText: () => "",
        writeText: () => undefined,
        mkdir: () => 0,
        stat: () => "",
      },
      fs: {
        open: () => 1,
        read: () => "",
        write: () => undefined,
        flush: () => undefined,
        close: () => undefined,
        exists: () => 0,
        list: () => "[]",
        remove: () => 0,
        readText: () => "",
        writeText: () => undefined,
        mkdir: () => 0,
        stat: () => "",
      },
      clipboard: { get: () => "", set: () => undefined },
      net: { fetchJson: () => "{}" },
      env: { profileJson: () => "{}" },
      json: { escape: (v) => v },
    });
    expect(api.ui.resized()).toBe(true);
    expect(api.ui.viewport()).toEqual({ width: 920, height: 640 });
  });

  it("builds valid LazyList, LazyTable, Grid, Scroll and Collapsible schemas", () => {
    const page = uiApi.page([
      uiApi.grid(2, [uiApi.stat("A", "1"), uiApi.stat("B", "2")]),
      uiApi.collapsible("Chi tiết", [
        uiApi.scroll(200, [
          uiApi.lazyList(
            "items",
            [uiApi.listItem("Mục 1", "Phụ đề", "12:00", "Mới", "info", "i1"), "Mục 2"],
            20,
            240,
            1,
          ),
        ]),
      ]),
      uiApi.lazyTable("tbl", "Bảng", ["Tên"], [uiApi.cells(["Dòng 1"])], 20, 240, 1),
    ]);
    const result = validateUiJson(page);
    if (!result.ok) throw new Error(result.error);
    expect(result.schema.root.type).toBe("column");
  });
});

describe("createOsApi ergonomic helpers", () => {
  it("provides typed JSON state, private AppData, FS, event, app and time helpers", () => {
    const state = new Map<string, string>();
    const files = new Map<string, string>();
    const dataFiles = new Map<string, string>();
    const notices: string[] = [];
    let clipboardText = "";

    const api = createOsApi(
      {
        notify: (msg, level) => notices.push(`${level}:${msg}`),
        log: () => undefined,
        app: { launchFile: () => "Documents/demo.txt" },
        ui: {
          render: () => undefined,
          hasEvent: () => 1,
          eventType: () => "change",
          eventNode: () => "title",
          eventValue: () => "Xin chào",
        },
        state: {
          get: (k) => state.get(k) ?? "",
          set: (k, v) => void state.set(k, v),
          remove: (k) => void state.delete(k),
          clear: () => state.clear(),
        },
        data: {
          exists: (p) => (dataFiles.has(p) ? 1 : 0),
          list: () =>
            JSON.stringify(
              [...dataFiles.keys()].map((path) => ({ path, kind: "file", size: dataFiles.get(path)?.length ?? 0, updatedAt: 1 })),
            ),
          remove: (p) => (dataFiles.delete(p) ? 1 : 0),
          readText: (p) => {
            const val = dataFiles.get(p);
            if (val === undefined) throw new Error("missing");
            return val;
          },
          writeText: (p, data) => void dataFiles.set(p, data),
          mkdir: () => 1,
          stat: (p) => (dataFiles.has(p) ? JSON.stringify({ path: p, kind: "file" }) : ""),
        },
        fs: {
          open: () => 1,
          read: () => "",
          write: () => undefined,
          flush: () => undefined,
          close: () => undefined,
          exists: (p) => (files.has(p) ? 1 : 0),
          list: () => JSON.stringify([{ path: "a.json", kind: "file", size: 12, updatedAt: 1 }]),
          remove: () => 1,
          readText: (p) => {
            const val = files.get(p);
            if (val === undefined) throw new Error("missing");
            return val;
          },
          writeText: (p, data) => void files.set(p, data),
          mkdir: () => 1,
          stat: (p) => (files.has(p) ? JSON.stringify({ path: p, kind: "file" }) : ""),
        },
        clipboard: {
          get: () => clipboardText,
          set: (text) => {
            clipboardText = text;
          },
        },
        net: { fetchJson: (req) => JSON.stringify({ ok: true, req: JSON.parse(req) }) },
        env: { profileJson: () => '{"platform":"WebOS"}' },
        json: { escape: (v) => JSON.stringify(v).slice(1, -1) },
      },
      { id: "todo", name: "Todo", version: "1.2.0", engine: "quickjs", instanceId: "todo-1" },
    );

    expect(api.app.info()).toEqual({
      id: "todo",
      name: "Todo",
      version: "1.2.0",
      engine: "quickjs",
      instanceId: "todo-1",
      dataDir: "appdata/todo",
    });
    expect(api.app.launchFile()).toBe("Documents/demo.txt");
    expect(api.ui.event()).toEqual({ hasEvent: true, type: "change", nodeId: "title", value: "Xin chào" });
    expect(api.ui.changed("title")).toBe(true);
    expect(api.ui.clicked("title")).toBe(false);
    expect(api.ui.value()).toBe("Xin chào");

    api.state.setJson("items", [1, 2, 3]);
    expect(api.state.getJson("items", [])).toEqual([1, 2, 3]);
    api.state.remove("items");
    expect(api.state.getJson("items", ["fallback"])).toEqual(["fallback"]);

    api.data.writeJson("prefs.json", { theme: "light" });
    expect(api.data.readJson("prefs.json", {})).toEqual({ theme: "light" });
    expect(files.has("prefs.json")).toBe(false);

    api.fs.writeJson("data.json", { count: 2 });
    expect(api.fs.readJson("data.json", { count: 0 })).toEqual({ count: 2 });
    expect(api.fs.listEntries("")).toHaveLength(1);
    expect(api.fs.statEntry("data.json")).toMatchObject({ kind: "file" });

    api.notify("Xong");
    expect(notices).toEqual(["info:Xong"]);
    expect(api.net.get("https://api.demo.local/test")).toMatchObject({ ok: true });
    expect(api.net.put("https://api.demo.local/v1/users/42", { name: "B" })).toMatchObject({
      ok: true,
      req: { method: "PUT", url: "https://api.demo.local/v1/users/42", body: '{"name":"B"}' },
    });
    expect(api.net.patch("https://api.demo.local/v1/users/42", { name: "C" })).toMatchObject({
      ok: true,
      req: { method: "PATCH" },
    });
    expect(api.net.del("https://api.demo.local/v1/users/42", { "x-token": "t" })).toMatchObject({
      ok: true,
      req: { method: "DELETE", headers: { "x-token": "t" } },
    });
    expect(api.net.request("OPTIONS", "https://api.demo.local/status")).toMatchObject({
      ok: true,
      req: { method: "OPTIONS", url: "https://api.demo.local/status" },
    });
    expect(api.env.info()).toEqual({ platform: "WebOS" });
    expect(api.time.now()).toBeGreaterThan(0);

    // Format, path, text, table, clipboard helpers
    expect(api.format.detect("Projects/main.atl")).toBe("atl");
    expect(api.format.code('{"a":1}', "json")).toBe('{\n  "a": 1\n}\n');
    expect(api.path.join("Documents", "sub", "../note.md")).toBe("Documents/note.md");
    expect(api.text.stats("hello world\nline two").lines).toBe(2);
    expect(api.text.replaceAll("foo bar foo", "foo", "baz")).toEqual({ text: "baz bar baz", count: 2 });

    api.clipboard.set("copied");
    expect(api.clipboard.get()).toBe("copied");

    api.table.upsert("notes", { key: "k1", category: "work", tags: ["urgent"], data: { text: "A" } });
    expect(dataFiles.has("tables/notes.json")).toBe(true);
    expect(files.has("Documents/.tables/notes.json")).toBe(false);
    expect(api.table.categories("notes")).toEqual(["work"]);
    expect(api.table.list("notes", { category: "work" })).toHaveLength(1);
    expect(api.table.remove("notes", "k1")).toBe(true);
  });

  it("builds valid CodeEditor, Split, Tree, Markdown, Toolbar, StatusBar, ClosableTabs and Modal schemas", () => {
    const page = uiApi.page([
      uiApi.toolbar([uiApi.button("fmt", "Format"), uiApi.spacer()]),
      uiApi.split(
        uiApi.tree("fs", [uiApi.treeNode("Documents", "Documents", [uiApi.treeNode("Documents/a.js", "a.js", [], "file", 0, "js")], "dir")], "Documents/a.js"),
        uiApi.tabs(
          "tabs",
          [uiApi.tab("t1", "a.js")],
          "t1",
          uiApi.codeEditor("buf", "const x = 1;", "js", 360, 0, 12, 0),
          "",
          1,
        ),
        25,
        "horizontal",
        420,
      ),
      uiApi.markdown("# Tài liệu"),
      uiApi.statusBar(["Documents/a.js", "JS", "1 dòng"]),
      uiApi.modal("Tìm kiếm", "close_m", 1, [uiApi.input("q", "Từ khóa", "")]),
    ]);
    const res = validateUiJson(page);
    if (!res.ok) throw new Error(res.error);
    expect(res.schema.root.type).toBe("column");
  });
});

describe("app DB, auth, toast and navigation helpers", () => {
  function createMemoryHost(withOptional = true) {
    const dataFiles = new Map<string, string>();
    const toasts: Array<{ message: string; level: string; durationMs: number }> = [];
    const opened: Array<{ appId: string; filePath?: string }> = [];
    const host: HostAPI = {
      notify: () => undefined,
      log: () => undefined,
      app: {
        launchFile: () => "",
        ...(withOptional
          ? { open: (appId: string, filePath?: string) => void opened.push({ appId, filePath }) }
          : {}),
      },
      ...(withOptional
        ? {
            auth: {
              userId: () => "alice",
              can: (key: string) => key === "files.write",
            },
          }
        : {}),
      ui: {
        render: () => undefined,
        hasEvent: () => 0,
        eventType: () => "",
        eventNode: () => "",
        eventValue: () => "",
        ...(withOptional
          ? {
              toast: (message: string, level: string, durationMs: number) =>
                void toasts.push({ message, level, durationMs }),
            }
          : {}),
      },
      state: { get: () => "", set: () => undefined, remove: () => undefined, clear: () => undefined },
      data: {
        exists: (path) => (dataFiles.has(path) ? 1 : 0),
        list: () => "[]",
        remove: (path) => (dataFiles.delete(path) ? 1 : 0),
        readText: (path) => {
          const value = dataFiles.get(path);
          if (value === undefined) throw new Error(`missing ${path}`);
          return value;
        },
        writeText: (path, data) => void dataFiles.set(path, data),
        mkdir: () => 1,
        stat: () => "",
      },
      fs: {
        open: () => 1,
        read: () => "",
        write: () => undefined,
        flush: () => undefined,
        close: () => undefined,
        exists: () => 0,
        list: () => "[]",
        remove: () => 0,
        readText: () => "",
        writeText: () => undefined,
        mkdir: () => 0,
        stat: () => "",
      },
      clipboard: { get: () => "", set: () => undefined },
      env: { profileJson: () => "{}" },
      net: { fetchJson: () => "{}" },
      json: { escape: () => "" },
    };
    return { host, dataFiles, toasts, opened };
  }

  it("stores, filters, updates and removes JSON records per collection", () => {
    const { host, dataFiles } = createMemoryHost();
    const api = createOsApi(host);

    const first = api.db.put("notes", "n1", {
      title: "Mua sữa",
      done: true,
      meta: { tag: "home" },
    });
    const second = api.db.put("notes", "n2", {
      title: "Học bài",
      done: false,
      meta: { tag: "study" },
    });
    expect(first.createdAt).toBeGreaterThan(0);
    expect(second.id).toBe("n2");
    expect(api.db.count("notes")).toBe(2);
    expect(dataFiles.has("db/notes.json")).toBe(true);
    expect(api.db.get("notes", "n1")).toMatchObject({
      id: "n1",
      value: { title: "Mua sữa", done: true, meta: { tag: "home" } },
      createdAt: first.createdAt,
    });
    expect(api.db.get("notes", "missing")).toBeNull();
    expect(api.db.list("notes", { done: true }).map((record) => record.id)).toEqual(["n1"]);
    expect(api.db.list("notes", { "meta.tag": "study" }).map((record) => record.id)).toEqual(["n2"]);
    expect(api.db.list("notes", { id: "n2" }).map((record) => record.id)).toEqual(["n2"]);
    expect(api.db.list("notes", '{"meta":{"tag":"home"}}').map((record) => record.id)).toEqual(["n1"]);

    const updated = api.db.put("notes", "n1", {
      title: "Mua sữa",
      done: false,
      meta: { tag: "home" },
    });
    expect(updated.createdAt).toBe(first.createdAt);
    expect(api.db.list("notes", { done: true })).toEqual([]);
    expect(api.db.remove("notes", "n2")).toBe(true);
    expect(api.db.remove("notes", "n2")).toBe(false);
    expect(api.db.count("notes")).toBe(1);
    expect(api.db.clear("notes")).toBe(1);
    expect(api.db.count("notes")).toBe(0);
  });

  it("enforces db validation and size limits", () => {
    const { host } = createMemoryHost();
    const api = createOsApi(host);

    expect(() => api.db.put("bad/name", "n1", {})).toThrow(/Tên bộ sưu tập/);
    expect(() => api.db.put("notes", "bad id", {})).toThrow(/Mã bản ghi/);
    expect(() => api.db.put("notes", "n1", undefined)).toThrow(/Giá trị/);
    expect(() => api.db.put("notes", "n1", { text: "x".repeat(MAX_DB_VALUE_BYTES) })).toThrow(
      /vượt quá giới hạn/,
    );
    expect(() => api.db.list("notes", { text: "x".repeat(MAX_DB_FILTER_BYTES) })).toThrow(
      /Bộ lọc vượt quá/,
    );
    expect(() => api.db.list("notes", "[]")).toThrow(/Bộ lọc phải là đối tượng JSON/);
  });

  it("reads auth, toast and app.open through optional host methods", () => {
    const { host, toasts, opened } = createMemoryHost();
    const api = createOsApi(host);

    expect(api.auth.userId()).toBe("alice");
    expect(api.auth.can("files.write")).toBe(true);
    expect(api.auth.can("other")).toBe(false);
    api.ui.toast("Đã lưu", "warn", 2500);
    expect(toasts).toEqual([{ message: "Đã lưu", level: "warn", durationMs: 2500 }]);
    api.app.open("note", "Documents/a.txt");
    expect(opened).toEqual([{ appId: "note", filePath: "Documents/a.txt" }]);

    const bare = createMemoryHost(false);
    const bareApi = createOsApi(bare.host);
    expect(bareApi.auth.userId()).toBe("");
    expect(bareApi.auth.can("files.write")).toBe(false);
    expect(() => bareApi.ui.toast("x")).not.toThrow();
    expect(() => bareApi.app.open("note")).toThrow("Môi trường hiện tại không hỗ trợ mở ứng dụng.");
  });

  it("wires os_db, os_auth, os_ui_toast, os_app_open and os_file_picker specs", () => {
    const byName = new Map(OS_CAPABILITY_SPECS.map((spec) => [spec.name, spec]));
    const { host, dataFiles, toasts, opened } = createMemoryHost();

    const put = JSON.parse(String(byName.get("os_db_put")?.handler(host, ["spec", "s1", '{"a":1}']))) as {
      id: string;
      value: { a: number };
    };
    expect(put).toMatchObject({ id: "s1", value: { a: 1 } });
    expect(dataFiles.has("db/spec.json")).toBe(true);
    const got = JSON.parse(String(byName.get("os_db_get")?.handler(host, ["spec", "s1"]))) as {
      id: string;
    };
    expect(got.id).toBe("s1");
    expect(byName.get("os_db_get")?.handler(host, ["spec", "missing"])).toBe("");
    const listed = JSON.parse(String(byName.get("os_db_list")?.handler(host, ["spec", '{"a":1}']))) as unknown[];
    expect(listed).toHaveLength(1);
    expect(byName.get("os_db_count")?.handler(host, ["spec"])).toBe(1);
    expect(byName.get("os_db_remove")?.handler(host, ["spec", "s1"])).toBe(true);
    expect(byName.get("os_db_clear")?.handler(host, ["spec"])).toBe(0);

    expect(byName.get("os_auth_user_id")?.handler(host, [])).toBe("alice");
    expect(byName.get("os_auth_can")?.handler(host, ["files.write"])).toBe(true);
    expect(byName.get("os_auth_can")?.handler(host, ["other"])).toBe(false);
    byName.get("os_ui_toast")?.handler(host, ["Chào", "info", 1500]);
    expect(toasts).toEqual([{ message: "Chào", level: "info", durationMs: 1500 }]);
    byName.get("os_app_open")?.handler(host, ["note", "Documents/a.txt"]);
    expect(opened).toEqual([{ appId: "note", filePath: "Documents/a.txt" }]);

    const picker = JSON.parse(
      String(
        byName.get("os_file_picker")?.handler(host, [
          "pick",
          "Chọn tệp",
          "Documents/a.txt",
          "dir",
          "Documents",
          "Chọn thư mục",
          9999,
          "Trống",
        ]),
      ),
    ) as Record<string, unknown>;
    expect(picker).toMatchObject({
      type: "filepicker",
      id: "pick",
      label: "Chọn tệp",
      value: "Documents/a.txt",
      mode: "dir",
      startDir: "Documents",
      placeholder: "Chọn thư mục",
      height: 900,
      emptyText: "Trống",
    });
    expect(JSON.parse(osFilePickerNode("p", "L", "", "file", "", "", 10))).toMatchObject({
      type: "filepicker",
      height: 120,
      mode: "file",
    });
    expect(validateUiJson(JSON.stringify({ root: picker })).ok).toBe(true);
  });
});
