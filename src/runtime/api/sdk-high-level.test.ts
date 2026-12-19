import { describe, expect, it } from "vitest";
import { parseManifest } from "../contracts/manifest";
import type { WorkerToShell } from "../contracts/messages";
import { AutolangEngineAdapter } from "../worker/engine/autolang/AutolangEngineAdapter";
import { QuickJSEngineAdapter } from "../worker/engine/quickjs/QuickJSEngineAdapter";
import { WorkerHostAPI } from "../worker/host/WorkerHostAPI";
import { createOsApi } from "./os-api";

function makeManifest(engine: "autolang" | "quickjs", permissions?: Partial<ReturnType<typeof parseManifest>["permissions"]>) {
  return parseManifest({
    id: `sdk-high-level-${engine}`,
    name: "SDK High Level",
    version: "1.0.0",
    author: { name: "Test" },
    engine,
    entry: engine === "autolang" ? "main.atl" : "main.js",
    permissions: {
      ui: true,
      notifications: true,
      fs: { read: true, write: true, paths: ["**"] },
      ...permissions,
    },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
    ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
  });
}

describe("High-level SDK APIs (OsDialog, OsWindow, OsSearch, OsEditor, OsApp.openWith)", () => {
  it("compiles and executes OsDialog, OsWindow, OsSearch, OsEditor and OsApp.openWith in Autolang", async () => {
    const messages: WorkerToShell[] = [];
    const manifest = makeManifest("autolang");
    const host = new WorkerHostAPI({
      instanceId: "hl-atl",
      userId: "user-1",
      manifest,
      post: (msg) => messages.push(msg),
    });
    await host.init();
    host.fs.writeText("Documents/hello.json", '{"z":1,"a":[1,2]}');
    host.fs.writeText("Documents/notes.md", "# Notes\nHello WebOS platform");

    const source = `
@import("os/fs")
@import("os/dialog")
@import("os/editor")

class HighLevelApp extends Application {
    var pickedPath: String = ""
    var confirmedText: String = "no"
    var formatted: String = ""
    var searchCount: Int = 0

    constructor() {
        super()
    }

    @override
    fun onCreate() {
        OsWindow.setTitle("Trình soạn nâng cao")
        OsWindow.setDirty(true)
        val hits = OsSearch.findInFiles("WebOS", "Documents", false)
        val files = OsSearch.findFiles("hello", "Documents")
        this.searchCount = hits.size() + files.size()
        this.formatted = OsEditor.format("{\\"a\\":1}", "json")
        val hl = OsEditor.highlight("val x = 1", "main.atl")
        Os.log("highlight:" + hl)
        Os.log("detect:" + OsEditor.detect("notes.md"))
    }

    @override
    fun onEvent(eventType: String, nodeId: String, value: String) {
        if (OsDialog.responded("dlg.open")) {
            this.pickedPath = OsDialog.result("dlg.open")
        }
        if (OsDialog.responded("dlg.confirm")) {
            this.confirmedText = if (OsDialog.confirmed("dlg.confirm")) "yes" else "no"
        }
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Button("Mở hộp thoại tệp", onClick = {
                OsDialog.openFile("dlg.open", "Documents", "Chọn tệp")
            }),
            Button("Lưu hộp thoại", onClick = {
                OsDialog.saveFile("dlg.save", "Documents/new.json", "Documents", "Lưu tệp")
            }),
            Button("Chọn thư mục", onClick = {
                OsDialog.selectFolder("dlg.folder", "Documents", "Chọn thư mục")
            }),
            Button("Xác nhận", onClick = {
                OsDialog.confirm("dlg.confirm", "Xóa tệp?", "Thao tác không thể hoàn tác", "Xóa", "Hủy", true)
            }),
            Button("Mở bằng", onClick = {
                OsApp.openWith("Documents/hello.json", "editor")
            }),
            Text("count:" + this.searchCount.toString()),
            Text("picked:" + this.pickedPath),
            Text("confirmed:" + this.confirmedText),
            Text("fmt:" + this.formatted.trim())
        ])
    }
}
`;

    const engine = new AutolangEngineAdapter({
      instanceId: "hl-atl",
      manifest,
      source,
      host,
      setEvent: (evt) => host.setEvent(evt),
    });

    try {
      const init = await engine.init();
      expect(init.error).toBeUndefined();
      expect(init.ok).toBe(true);

      const first = await engine.run();
      expect(first.error).toBeUndefined();
      expect(first.ok).toBe(true);

      expect(messages).toEqual(
        expect.arrayContaining([
          { kind: "window.meta", title: "Trình soạn nâng cao" },
          { kind: "window.meta", dirty: true },
          expect.objectContaining({ kind: "log", line: expect.stringContaining('"language":"atl"') }),
          expect.objectContaining({ kind: "log", line: "detect:md" }),
        ]),
      );

      const renderMsg = messages.find((m) => m.kind === "ui.render");
      expect(renderMsg && renderMsg.kind === "ui.render" ? renderMsg.schemaJson : "").toContain("count:2");

      // Trigger openFile dialog
      await engine.dispatchEvent({ type: "click", nodeId: "__w_0", seq: 1 });
      expect(messages).toContainEqual({
        kind: "dialog.open",
        request: {
          requestId: "dlg.open",
          mode: "openFile",
          startDir: "Documents",
          title: "Chọn tệp",
        },
      });

      // Deliver response from SystemDialogHost
      await engine.dispatchEvent({ type: "change", nodeId: "dlg.open", value: "Documents/hello.json", seq: 2 });
      const lastRender = [...messages].reverse().find((m) => m.kind === "ui.render");
      expect(lastRender && lastRender.kind === "ui.render" ? lastRender.schemaJson : "").toContain(
        "picked:Documents/hello.json",
      );

      // Trigger confirm & openWith
      await engine.dispatchEvent({ type: "click", nodeId: "__w_3", seq: 3 });
      expect(messages).toContainEqual({
        kind: "dialog.open",
        request: {
          requestId: "dlg.confirm",
          mode: "confirm",
          title: "Xóa tệp?",
          message: "Thao tác không thể hoàn tác",
          confirmLabel: "Xóa",
          cancelLabel: "Hủy",
          danger: true,
        },
      });
      await engine.dispatchEvent({ type: "change", nodeId: "dlg.confirm", value: "1", seq: 4 });
      const afterConfirm = [...messages].reverse().find((m) => m.kind === "ui.render");
      expect(afterConfirm && afterConfirm.kind === "ui.render" ? afterConfirm.schemaJson : "").toContain(
        "confirmed:yes",
      );

      await engine.dispatchEvent({ type: "click", nodeId: "__w_4", seq: 5 });
      expect(messages).toContainEqual({
        kind: "app.open_with",
        filePath: "Documents/hello.json",
        appId: "editor",
      });
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("supports os.dialog, os.window, os.search, os.editor and os.app.openWith in QuickJS", async () => {
    const messages: WorkerToShell[] = [];
    const manifest = makeManifest("quickjs");
    const host = new WorkerHostAPI({
      instanceId: "hl-js",
      userId: "user-1",
      manifest,
      post: (msg) => messages.push(msg),
    });
    await host.init();
    host.fs.writeText("Documents/app.js", "const a = 1;\n// WebOS");

    const engine = new QuickJSEngineAdapter({
      instanceId: "hl-js",
      manifest,
      source: `
        class App extends Application {
          onCreate() {
            os.window.setTitle("JS Editor");
            os.window.setDirty(true);
            const hl = os.editor.highlight("const a = 1;", "app.js");
            const hits = os.search.findInFiles("WebOS", "Documents");
            os.state.set("lang", hl.language);
            os.state.set("hits", String(hits.length));
          }
          onBuild() {
            return Column([
              Text(os.state.get("lang") + ":" + os.state.get("hits")),
              Button("Open", () => os.dialog.openFile("js.open", "Documents", "Open")),
              Button("OpenWith", () => os.app.openWith("Documents/app.js")),
            ]);
          }
        }
      `,
      host,
      setEvent: (evt) => host.setEvent(evt),
    });

    try {
      await engine.init();
      const res = await engine.run();
      expect(res.error).toBeUndefined();
      expect(res.ok).toBe(true);
      expect(messages).toContainEqual({ kind: "window.meta", title: "JS Editor" });
      expect(messages).toContainEqual({ kind: "window.meta", dirty: true });
      const firstRender = messages.find((m) => m.kind === "ui.render");
      expect(firstRender && firstRender.kind === "ui.render" ? firstRender.schemaJson : "").toContain("js:1");

      await engine.dispatchEvent({ type: "click", nodeId: "__w_0", seq: 1 });
      expect(messages).toContainEqual({
        kind: "dialog.open",
        request: { requestId: "js.open", mode: "openFile", startDir: "Documents", title: "Open" },
      });

      await engine.dispatchEvent({ type: "click", nodeId: "__w_1", seq: 2 });
      expect(messages).toContainEqual({
        kind: "app.open_with",
        filePath: "Documents/app.js",
      });
    } finally {
      engine.destroy();
    }
  }, 30_000);

  it("enforces fs permissions on OsDialog file/folder pickers", async () => {
    const manifest = makeManifest("quickjs", {
      fs: { read: false, write: false, paths: [] },
    });
    const host = new WorkerHostAPI({
      instanceId: "hl-perm",
      userId: "user-1",
      manifest,
      post: () => undefined,
    });
    await host.init();
    const api = createOsApi(host);

    expect(() => api.dialog.openFile("d1")).toThrow(/read permission/i);
    expect(() => api.dialog.selectFolder("d2")).toThrow(/read permission/i);
    expect(() => api.dialog.saveFile("d3")).toThrow(/write permission/i);
    expect(() => api.dialog.confirm("d4", "Title", "Message")).not.toThrow();
  });
});
