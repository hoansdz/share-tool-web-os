import { expect, it } from "vitest";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { WorkerToShell } from "@/runtime/contracts/messages";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { AutolangEngineAdapter } from "./AutolangEngineAdapter";

const template = PROJECT_TEMPLATES.find((item) => item.id === "blank-app")!;
const manifest = parseManifest(buildProjectManifest({
  id: "sdk-app", name: "Sdk", engine: "autolang", entry: "main.atl", ui: template.ui,
} as Parameters<typeof buildProjectManifest>[0]));

type EventType = import("@/runtime/contracts/ui").ToolEvent["type"];
type Node = { type: string; id?: string; children?: Node[] } & Record<string, unknown>;

/** Runs a real app: `build` is the body of onBuild, `log` collects callback calls. */
async function withApp(build: string, use: (app: {
  nodes: (type: string) => Node[];
  texts: () => string[];
  send: (type: EventType, nodeId: string, value?: string) => Promise<void>;
}) => Promise<void>, onCreate = "") {
  const messages: WorkerToShell[] = [];
  const host = new WorkerHostAPI({ instanceId: "sdk", userId: "u1", manifest, post: (message) => messages.push(message) });
  await host.init();
  const engine = new AutolangEngineAdapter({
    instanceId: "sdk", manifest, modules: {}, host, setEvent: (event) => host.setEvent(event),
    source: `@import("ui/overlay")
@import("ui/navigation")
@import("ui/data")
@import("ui/chart")
@import("os/fs")
class SdkApp extends Application {
    var log: String = rememberSaveable("log", "")
    constructor() { super() }
    @override
    fun onCreate() { ${onCreate} }
    @override
    fun onBuild(): Widget {
        ${build}
    }
}`,
  });
  const all = (type: string): Node[] => {
    const last = messages.findLast((message) => message.kind === "ui.render");
    const found: Node[] = [];
    JSON.parse(last?.kind === "ui.render" ? last.schemaJson : "null", (_key, value) => {
      if (value && typeof value === "object" && value.type === type) found.push(value);
      return value;
    });
    return found;
  };
  let seq = 0;
  try {
    expect((await engine.init()).error?.message ?? "").toBe("");
    expect((await engine.run()).error?.message ?? "").toBe("");
    await use({
      nodes: all,
      texts: () => all("text").map((node) => String(node.value)),
      send: async (type, nodeId, value = "") => {
        expect((await engine.dispatchEvent({ type, nodeId, value, seq: ++seq })).error?.message ?? "").toBe("");
      },
    });
  } finally {
    engine.destroy();
    await host.shutdown();
  }
}

it("runs MenuItem.onSelect inside every kind of menu", async () => {
  const item = (id: string) => `MenuItem("Xóa", id = "${id}", onSelect = { v -> this.log = this.log + "${id};" })`;
  await withApp(`return Column([
            Text(this.log),
            ActionMenu([${item("a")}], id = "m1"),
            DropdownButton("D", [${item("b")}], id = "m2"),
            SplitButton("S", [${item("c")}], id = "m3"),
            MenuBar([MenuDefinition("f", "File", [${item("d")}])], id = "m4"),
            BottomNavigation(["{\\"id\\":\\"a\\",\\"label\\":\\"A\\"}"], id = "nav")
        ])`, async (app) => {
    // Same value from something that is not a menu must not trigger the item.
    await app.send("click", "nav", "a");
    expect(app.texts()[0]).toBe("");
    await app.send("click", "m1", "a");
    await app.send("click", "m2", "b");
    await app.send("click", "m3", "");
    await app.send("click", "m3", "c");
    await app.send("click", "m4", "d");
    expect(app.texts()[0]).toBe("a;b;c;d;");
  });
});

it("gives AppBar and Banner callbacks a button without explicit ids", async () => {
  await withApp(`return Column([
            Text(this.log),
            AppBar("Có nút", onBack = { this.log = this.log + "back;" }),
            AppBar("Không nút"),
            Banner(Tone.INFO, "Tin", actionLabel = "Mở", onAction = { this.log = this.log + "act;" }, onDismiss = { this.log = this.log + "x;" }),
            Banner(Tone.INFO, "Tin")
        ])`, async (app) => {
    const [bar, plain] = app.nodes("appbar");
    const [banner, plainBanner] = app.nodes("banner");
    expect(bar!.backId).toBeTruthy();
    expect(plain!.backId || plain!.menuId || plainBanner!.dismissId || "").toBe("");
    await app.send("click", String(bar!.backId));
    await app.send("click", String(banner!.actionId));
    await app.send("click", String(banner!.dismissId));
    expect(app.texts()[0]).toBe("back;act;x;");
  });
});

it("returns a stored empty string and shows ListItem rows in Items", async () => {
  await withApp(`return Column([
            Text("[" + OsState.get("e", "mặc định") + OsState.get("missing", "mặc định") + "]"),
            Items(["thường", ListItem("Tên", "phụ")])
        ])`, async (app) => {
    expect(app.texts()[0]).toBe("[mặc định]");
    expect(app.nodes("list")[0]!.items).toEqual(["thường", "Tên — phụ"]);
  }, 'OsState.set("e", "")');
});

it("lets an app catch Os* errors and keep running", async () => {
  await withApp(`return Column([Text(this.log), Button("Đọc", id = "read", onClick = {
            try { this.log = OsFs.readText("khong-co.txt") } catch (e) { this.log = "lỗi: " + e.message }
        })])`, async (app) => {
    await app.send("click", "read");
    expect(app.texts()[0]).toMatch(/^lỗi: ./);
  });
});

it("makes Row, Column and Card clickable only when they get an onClick", async () => {
  await withApp(`return Column([
            Text(this.log),
            Row([Text("r")], id = "r", noWrap = true, onClick = { this.log = this.log + "row;" }),
            Column([Text("c")], id = "c", onClick = { this.log = this.log + "col;" }),
            Card("T", [Text("k")], id = "k", subtitle = "S", onClick = { this.log = this.log + "card;" }),
            Row([Text("plain")])
        ])`, async (app) => {
    for (const id of ["r", "c", "k"]) await app.send("click", id);
    expect(app.texts()[0]).toBe("row;col;card;");
    expect(app.nodes("row").map((node) => Boolean(node.clickable))).toEqual([true, false]);
    expect(app.nodes("row")[0].noWrap).toBe(true);
    expect(app.nodes("card")[0]).toMatchObject({ subtitle: "S", clickable: true });
  });
});

it("keeps every Modifier key and leaves unset ones out", async () => {
  await withApp(`return Column([
            Text("a", Modifier(padding = 4, minWidth = 120, paddingHorizontal = 6, rounded = 8, noWrap = true, cursor = Cursor.POINTER)),
            Text("b", Modifier(padding = 4)),
            Title("Lớn"),
            Title("Nhỏ", level = 2)
        ])`, async (app) => {
    const [a, b, large, small] = app.nodes("text");
    expect(a.modifier).toEqual({ padding: 4, minWidth: 120, paddingHorizontal: 6, rounded: 8, noWrap: true, cursor: "pointer" });
    expect(b.modifier).toEqual({ padding: 4 });
    expect([large.variant, small.variant]).toEqual(["h1", "h2"]);
  });
});

it("reports the source row for DataGrid clicks and right clicks", async () => {
  await withApp(`return Column([
            Text(this.log),
            Split(Text("l"), Text("r"), ratio = 40, minFirstWidth = 200, maxFirstWidth = 500),
            DataGrid(["Tên", GridColumn("Tuổi", key = "age", editable = false)], [Cells(["An", "3"]), Cells(["Bo", "5"])],
                id = "g", editable = true,
                onRowClick = { v -> this.log = this.log + "c" + v + ";" },
                onRightClick = { v -> this.log = this.log + "r" + v + ";" })
        ])`, async (app) => {
    const [grid] = app.nodes("datagrid");
    expect(grid).toMatchObject({ rightClick: true, columns: [{ label: "Tên" }, { key: "age", label: "Tuổi", editable: false }] });
    expect(app.nodes("resizablesplit")[0]).toMatchObject({ ratio: 40, minFirstWidth: 200, maxFirstWidth: 500 });
    await app.send("click", "g", "1");
    await app.send("contextmenu", "g", "0");
    expect(app.texts()[0]).toBe("c1;r0;");
  });
});

it("returns typed entries from OsData.list and OsData.stat", async () => {
  await withApp(`
        OsData.writeText("a.txt", "abc")
        val entries = OsData.list("")
        val hit = OsData.stat("a.txt")
        val miss = OsData.stat("none.txt")
        val kind = if (hit != null) hit.kind else "?"
        val gone = if (miss == null) "null" else "?"
        return Text(entries[0].path + "|" + kind + "|" + gone)`, async (app) => {
    expect(app.texts()[0]).toBe("a.txt|file|null");
  });
});
