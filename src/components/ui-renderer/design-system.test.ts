import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ACompiler } from "autolang-compiler";
import { describe, expect, it } from "vitest";
import { ContextMenuProvider } from "@/components/shell/ContextMenu";
import { SchemaRenderer } from "@/components/ui-renderer/SchemaRenderer";
import { modifierStyle } from "@/components/ui-renderer/modifier-style";
import type { HostAPI } from "@/runtime/contracts/host-api";
import { validateUiJson } from "@/runtime/contracts/ui";
import { prepareAutolangEntrySource } from "@/runtime/worker/engine/autolang/AutolangEngineAdapter";
import { registerAutolangModules } from "@/runtime/worker/engine/autolang/framework/resolver";
import { createOsSdkMethods } from "@/runtime/api/os-sdk";

function createTestHost() {
  let schemaJson = "";
  let event: { type: string; node: string; value: string } | null = null;
  const host: HostAPI = {
    notify: () => undefined,
    log: () => undefined,
    app: { launchFile: () => "" },
    ui: {
      render: (json) => { schemaJson = json; },
      hasEvent: () => (event ? 1 : 0),
      eventType: () => event?.type ?? "",
      eventNode: () => event?.node ?? "",
      eventValue: () => event?.value ?? "",
    },
    state: { get: () => "", set: () => undefined, remove: () => undefined, clear: () => undefined },
    data: { exists: () => 0, list: () => "[]", remove: () => 0, readText: () => "", writeText: () => undefined, mkdir: () => 1, stat: () => "" },
    fs: { open: () => 1, read: () => "", write: () => undefined, flush: () => undefined, close: () => undefined, exists: () => 0, list: () => "[]", remove: () => 0, readText: () => "", writeText: () => undefined, mkdir: () => 1, stat: () => "" },
    env: { profileJson: () => "{}" },
    clipboard: { get: () => "", set: () => undefined },
    net: { fetchJson: () => "{}" },
    json: { escape: (v) => JSON.stringify(v).slice(1, -1) },
    schedule: { set: () => undefined, cancel: () => undefined, listJson: () => "[]" },
  };
  return {
    methods: createOsSdkMethods(host),
    getSchema: () => schemaJson,
    setEvent: (next: typeof event) => { event = next; },
  };
}

describe("WebOS Design System for Autolang", () => {
  it("resolves semantic Theme tokens and extended Modifier properties", () => {
    expect(modifierStyle({
      background: "theme:surface",
      color: "theme:text",
      border: 1,
      borderColor: "theme:border",
      minWidth: 200,
      maxWidth: 800,
      minHeight: 100,
      maxHeight: 600,
      paddingHorizontal: 16,
      paddingVertical: 12,
      radius: 12,
      overflow: "auto",
      cursor: "pointer",
      visible: true,
    })).toMatchObject({
      background: "var(--os-theme-surface)",
      color: "var(--os-theme-text)",
      border: "1px solid var(--os-theme-border)",
      minWidth: 200,
      maxWidth: 800,
      minHeight: 100,
      maxHeight: 600,
      paddingInline: 16,
      paddingBlock: 12,
      borderRadius: 12,
      overflow: "auto",
      cursor: "pointer",
    });

    expect(modifierStyle({ visible: false })).toEqual({ display: "none" });
    expect(modifierStyle({ disabled: true })).toEqual({ pointerEvents: "none", opacity: 0.55 });
  });

  it("compiles and renders AdaptiveScaffold, Navigation, Layout, Actions, Forms, Data, Feedback, and Charts", async () => {
    const h = createTestHost();
    const source = `
@import("ui/navigation")
@import("ui/forms")
@import("ui/data")
@import("ui/calendar")
@import("ui/chart")
@import("ui/canvas")
@import("ui/overlay")

class DesignSystemDemo extends Application {
    var activeTab: String = "notes"
    var viewMode: String = "Danh sách"
    var title: String = "Demo"
    var count: Int = 0

    constructor() { super() }

    @override
    fun onBuild(): Widget {
        val nav = [
            NavigationItem("notes", "Ghi chú", icon = "notebook"),
            NavigationItem("calendar", "Lịch", icon = "calendar", badge = "5"),
            NavigationItem("automation", "Tự động hóa", icon = "workflow")
        ]
        val content = Column([
            SegmentedControl(
                options = ["Danh sách", "Lịch", "Kanban"],
                value = this.viewMode,
                onChange = { v -> this.viewMode = v },
                id = "view.mode"
            ),
            Breadcrumb([
                BreadcrumbItem("home", "Trang chủ"),
                BreadcrumbItem("cur", "Ghi chú")
            ]),
            Row([
                DropdownButton("Thao tác", ["Sửa", "Xóa"], id = "demo.menu"),
                ActionMenu([MenuItem("Đổi tên", id = "rename"), "Nhân bản"], id = "demo.more"),
                Button("Lưu", tone = ButtonTone.PRIMARY, icon = "save", size = ButtonSize.SM),
                Button("Xóa", tone = ButtonTone.DANGER, disabled = true),
                Button("Liên kết", tone = ButtonTone.LINK),
                Button("Xong", tone = ButtonTone.SUCCESS, loading = true)
            ]),
            Input(
                label = "Tên công việc",
                value = this.title,
                placeholder = "Nhập tên",
                required = true,
                error = "",
                helperText = "Tối đa 100 ký tự",
                maxLength = 100,
                prefixIcon = "edit",
                onChange = { v -> this.title = v }
            ),
            SearchBar(value = "", placeholder = "Tìm nhanh", shortcut = "Ctrl+K", id = "demo.search"),
            Calendar(
                month = "2026-12",
                selectedDate = "2026-12-19",
                showNavigation = false,
                events = [CalendarEvent("e1", "Họp nhóm", "2026-12-19", "09:00", "10:00", Tone.INFO)]
            ),
            RichTextEditor(
                label = "",
                value = "Xin chào",
                extraActions = [EditorAction("Mã nguồn", "\\n\`\`\`\\n\`\`\`", "code", "Chèn mã")],
                trailingActions = [Button("Xem trước", tone = ButtonTone.OUTLINE, size = ButtonSize.SM)]
            ),
            TextArea(
                label = "Payload JSON",
                value = "{}",
                rows = 4,
                monospace = true,
                dark = true,
                helperText = "Định dạng JSON"
            ),
            StatusBar(items = ["Sẵn sàng"], right = ["2 mục"], dotColor = "#10B981"),
            Column([Text("Thẻ chọn được")], modifier = Modifier(fontSize = 13, fontWeight = "600", fontFamily = "mono", noWrap = true), id = "demo.card", onClick = {}),
            Kanban(
                columnsJson = "[{\\"id\\":\\"todo\\",\\"title\\":\\"Cần làm\\",\\"cards\\":[{\\"id\\":\\"c1\\",\\"title\\":\\"Thiết kế UI\\"}]}]"
            ),
            DataGrid(
                columns = [GridColumn("Tên", key = "name"), "Loại"],
                rows = [Cells(["WebOS"])],
                caption = "Danh mục",
                editable = true
            ),
            Chart(
                chartType = ChartType.BAR,
                seriesJson = "[{\\"name\\":\\"Tác vụ\\",\\"data\\":[3,5,2,8]}]",
                labels = ["T2", "T3", "T4", "T5"],
                title = "Thống kê tuần"
            ),
            Gauge(value = 72.0, max = 100.0, unit = "%", title = "Hoàn thành"),
            Canvas(width = 120, height = 60, commandsJson = "[{\\"kind\\":\\"rect\\",\\"x\\":4,\\"y\\":4,\\"w\\":112,\\"h\\":52,\\"fill\\":\\"theme:accent\\",\\"radius\\":8}]"),
            ProgressRing(value = 0.65, tone = Tone.INFO),
            Banner(tone = Tone.WARN, title = "Lưu ý", message = "Dữ liệu đang đồng bộ"),
            EmptyState(title = "Trống", description = "Chưa có mục nào"),
            Skeleton(variant = "text", lines = 2),
            Box([Text("Khung giao diện")], modifier = Modifier(background = Theme.SURFACE, color = Theme.TEXT, paddingHorizontal = 12, paddingVertical = 8, rounded = 10, border = 1, borderColor = Theme.BORDER))
        ], gap = 10)

        return AdaptiveScaffold(
            id = "main.nav",
            title = "Lịch & Tự động hóa",
            subtitle = "Workspace",
            navigation = nav,
            selected = this.activeTab,
            onSelect = { id -> this.activeTab = id },
            body = content
        )
    }
}
`;
    const compiler = await ACompiler.create({
      limits: { maxOpcodeCount: 4_000_000, maxMemoryBytes: 32 * 1024 * 1024 },
      libraries: { file: { enabled: false }, http: { enabled: false } },
    });
    const errors: string[] = [];
    compiler.setOnError((msg) => errors.push(msg));
    registerAutolangModules(compiler, h.methods);

    try {
      const compiled = await compiler.compile("main.atl", prepareAutolangEntrySource(source));
      if (!compiled) throw new Error(`compile failed: ${errors.join("\n")}`);
      expect(await compiler.run()).toBe(true);

      const validated = validateUiJson(h.getSchema());
      if (!validated.ok) throw new Error(validated.error);

      const html = renderToStaticMarkup(
        createElement(ContextMenuProvider, {
          children: createElement(SchemaRenderer, { instanceId: "ds-test", schema: validated.schema }),
        }),
      );
      expect(html).toContain("os-adaptive-desktop");
      expect(html).toContain("os-adaptive-tablet");
      expect(html).toContain("os-adaptive-mobile");
      // One body for every size: a copy per size would duplicate inputs and their state.
      expect(html.split("os-adaptive-main").length - 1).toBe(1);
      expect(html.split("Tháng 12/2026").length - 1).toBe(1);
      expect(html).toContain("Lịch &amp; Tự động hóa");
      expect(html).toContain("Tháng 12/2026");
      expect(html).toContain("Họp nhóm");
      expect(html).toContain("Thiết kế UI");
      expect(html).toContain("Thống kê tuần");
      // Scaled to the data, not to a fixed 100: the tallest bar fills the plot.
      expect(JSON.stringify(validated.schema)).not.toMatch(/"chartType":"bar"[^}]*"max":100/);
      // The gauge sweeps 270°, so its ends sit below the old 130-high box.
      expect(html).toContain('viewBox="0 0 200 166"');
      expect(html).toContain('aria-label="Tên" class="w-full rounded border border-transparent');
      const schemaText = JSON.stringify(validated.schema);
      expect(schemaText).toContain('"items":[{"id":"Sửa","label":"Sửa"},{"id":"Xóa","label":"Xóa"}]');
      expect(schemaText).toContain('{"id":"Nhân bản","label":"Nhân bản"}');
      expect(html).toContain("var(--os-theme-surface)");
      expect(html).toContain("Ctrl+K");
      expect(html).toContain("os-textarea-dark");
      expect(html).toContain("os-textarea-mono");
      expect(html).toContain("os-statusbar-dot");
      expect(html).toContain("os-clickable-container");
      expect(html).toContain("os-rte-toolbar flex flex-wrap");
      expect(html).not.toContain("os-rte-toolbar flex flex-nowrap");
      expect(html).toContain('aria-label="Tiêu đề cấp 2"');
      expect(html).toContain('aria-label="Danh sách"');
      expect(html).not.toContain("os-calendar-nav");

      // Test interactive callback on AdaptiveScaffold
      h.setEvent({ type: "click", node: "main.nav", value: "calendar" });
      expect(await compiler.run()).toBe(true);
      const afterNav = validateUiJson(h.getSchema());
      if (!afterNav.ok) throw new Error(afterNav.error);
      expect(afterNav.schema.root).toMatchObject({ type: "adaptivescaffold", selected: "calendar" });
    } finally {
      compiler.dispose();
    }
  }, 30_000);
});
