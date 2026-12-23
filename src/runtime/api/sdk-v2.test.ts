import { describe, expect, it, vi } from "vitest";
import { parseManifest } from "../contracts/manifest";
import { validateUiJson } from "../contracts/ui";
import { AutolangEngineAdapter } from "../worker/engine/autolang/AutolangEngineAdapter";
import { WorkerHostAPI } from "../worker/host/WorkerHostAPI";
import { createOsApi } from "./os-api";

function makeManifest() {
  return parseManifest({
    id: "sdk-v2-check",
    name: "SDK v2 Check",
    version: "1.0.0",
    author: { name: "Test" },
    engine: "autolang",
    entry: "main.atl",
    permissions: {
      ui: true,
      notifications: true,
      fs: { read: true, write: true, paths: ["Documents/**"] },
    },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
    ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
  });
}

describe("Autolang SDK v2 integrity & new services", () => {
  it("preserves binary bytes on copy/move and prevents self-overwrite", async () => {
    const manifest = makeManifest();
    const host = new WorkerHostAPI({
      instanceId: "sdk-v2-fs",
      userId: "u1",
      manifest,
      post: () => undefined,
    });
    await host.init();

    const binary = new Uint8Array([0, 1, 2, 255, 254, 128]);
    host.fs.writeBytes?.("Documents/raw.bin", binary);
    host.fs.move?.("Documents/raw.bin", "Documents/./raw.bin");
    expect(host.fs.exists("Documents/raw.bin")).toBe(1);
    expect([...(host.fs.readBytes?.("Documents/raw.bin") ?? [])]).toEqual([0, 1, 2, 255, 254, 128]);
    expect(() => host.fs.move?.("Documents/raw.bin", "Documents/../Documents/raw.bin")).toThrow();

    host.fs.copy?.("Documents/raw.bin", "Documents/copy.bin");
    expect([...(host.fs.readBytes?.("Documents/copy.bin") ?? [])]).toEqual([0, 1, 2, 255, 254, 128]);

    host.fs.move?.("Documents/raw.bin", "Documents/moved.bin");
    expect(host.fs.exists("Documents/raw.bin")).toBe(0);
    expect([...(host.fs.readBytes?.("Documents/moved.bin") ?? [])]).toEqual([0, 1, 2, 255, 254, 128]);

    host.fs.appendText?.("Documents/log.txt", "a");
    host.fs.appendText?.("Documents/log.txt", "b");
    expect(host.fs.readText("Documents/log.txt")).toBe("ab");
    await host.shutdown();
  });

  it("distinguishes missing keys from empty strings in OsState and supports OsDb.query/update", async () => {
    const manifest = makeManifest();
    const host = new WorkerHostAPI({
      instanceId: "sdk-v2-state",
      userId: "u1",
      manifest,
      post: () => undefined,
    });
    await host.init();
    const api = createOsApi(host);

    expect(api.state.has("empty")).toBe(false);
    expect(api.state.getOrNull("empty")).toBeNull();
    api.state.set("empty", "");
    expect(api.state.has("empty")).toBe(true);
    expect(api.state.getOrNull("empty")).toBe("");
    expect(api.state.keys()).toContain("empty");

    api.db.put("notes", "n1", { title: "First", tag: "a" });
    api.db.put("notes", "n2", { title: "Second", tag: "b" });
    api.db.put("notes", "n3", { title: "Third", tag: "a" });
    expect(api.db.exists("notes", "n1")).toBe(true);
    api.db.update("notes", "n1", { tag: "c" });
    const page = api.db.query("notes", { sortBy: "id", sortDir: "asc", offset: 1, limit: 1 });
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.id).toBe("n2");
    expect(page.hasMore).toBe(true);

    expect(api.time.addMinutesOrNull("invalid", 5)).toBeNull();
    expect(api.time.diffMinutesOrNull("invalid")).toBeNull();
    expect(api.path.relative("Documents/sub/a.txt", "Documents/b.txt")).toBe("../../b.txt");
    expect(api.path.changeExtension("Documents/a.txt", "md")).toBe("Documents/a.md");
    expect(api.text.truncate("Xin chào WebOS", 8, "...")).toBe("Xin c...");
    expect(api.format.fileSize(2048)).toBe("2.00 KB");
    expect(api.env.sdkVersion()).toBeGreaterThanOrEqual(2);
    expect(api.env.hasCapability("timer")).toBe(true);
    expect(api.env.hasCapability("theme")).toBe(true);

    host.schedule.set = undefined as unknown as typeof host.schedule.set;
    const noSchedHost = new WorkerHostAPI({
      instanceId: "sdk-v2-nosched",
      userId: "u1",
      manifest,
      post: () => undefined,
    });
    const noSchedApi = createOsApi({
      ...noSchedHost,
      notify: (m, l) => noSchedHost.notify(m, l),
      log: (l) => noSchedHost.log(l),
      schedule: undefined,
    });
    expect(noSchedApi.schedule.set("id", "t", "2026-12-19 10:00")).toBe(false);
    expect(noSchedApi.schedule.runNow("id")).toBe(false);

    await host.shutdown();
  });

  it("compiles and runs new Autolang SDK services and lifecycle hooks", async () => {
    const manifest = makeManifest();
    const onTimer = vi.fn();
    let lastSchema = "";
    const host = new WorkerHostAPI({
      instanceId: "sdk-v2-atl",
      userId: "u1",
      manifest,
      onTimer,
      post: () => undefined,
    });
    await host.init();
    host.ui.render = (json) => { lastSchema = json; };
    host.ui.renderSchema = (schema) => { lastSchema = JSON.stringify(schema); };

    const source = `
@import("os/fs")
@import("os/db")
@import("os/keyboard")
@import("os/env")

class V2App extends Application {
    var status: String = ""

    constructor() {
        super()
        OsState.set("blank", "")
        OsPreferences.setString("lang", "vi")
        OsPreferences.setInt("size", 14)
        OsPreferences.setBool("dark", true)
        OsKeyboard.register("save", "Ctrl+S")
        OsDb.put("items", "i1", "{\\"name\\":\\"A\\"}")
        OsDb.put("items", "i2", "{\\"name\\":\\"B\\"}")
    }

    @override
    fun onTimer(id: String) {
        this.status = this.status + "timer:" + id + "|"
    }

    @override
    fun onShortcut(id: String) {
        this.status = this.status + "key:" + id + "|"
    }

    @override
    fun onThemeChanged() {
        this.status = this.status + "theme:" + OsTheme.mode() + "|"
    }

    @override
    fun onBuild(): Widget {
        val hasBlank = OsState.has("blank").toString()
        val blankVal = OsState.getOrNull("blank")
        val isEmpty = if (blankVal == "") "empty" else "other"
        val lang = OsPreferences.getString("lang", "en")
        val size = OsPreferences.getInt("size", 10).toString()
        val sdk = OsEnv.sdkVersion().toString()
        val fsRes = OsFs.writeAtomic("Documents/atomic.txt", "ok")
        val page = OsSearch.findPaged("", "Documents", 0, 10)
        return Column([
            Text(hasBlank + "|" + isEmpty + "|" + lang + "|" + size + "|" + sdk + "|" + fsRes.ok.toString() + "|" + page.total.toString() + "|" + this.status)
        ])
    }
}
`;
    const engine = new AutolangEngineAdapter({
      instanceId: "sdk-v2-atl",
      manifest,
      source,
      host,
      setEvent: (evt) => host.setEvent(evt),
    });

    try {
      expect((await engine.init()).error).toBeUndefined();
      expect((await engine.run()).ok).toBe(true);
      expect(lastSchema).toContain("true|empty|vi|14|2|true|");
      expect((await engine.dispatchEvent({ type: "timer", nodeId: "tick", value: "", seq: 1 })).ok).toBe(true);
      expect((await engine.dispatchEvent({ type: "shortcut", nodeId: "save", value: "", seq: 2 })).ok).toBe(true);
      expect((await engine.dispatchEvent({ type: "themechanged", nodeId: "theme", value: "", seq: 3 })).ok).toBe(true);
      expect(lastSchema).toContain("theme:light|");
    } finally {
      engine.destroy();
      await host.shutdown();
    }
  }, 30_000);

  it("compiles and validates new input widgets (DatePicker, TimePicker, NumberInput, PasswordInput, Switch, RadioGroup, Slider)", async () => {
    const manifest = makeManifest();
    let lastSchema = "";
    const host = new WorkerHostAPI({
      instanceId: "sdk-v2-widgets",
      userId: "u1",
      manifest,
      post: () => undefined,
    });
    await host.init();
    host.ui.render = (json) => { lastSchema = json; };
    host.ui.renderSchema = (schema) => { lastSchema = JSON.stringify(schema); };

    const source = `
@import("ui/forms")

class WidgetsApp extends Application {
    var enabled: Bool = false
    var volume: Double = 40.0
    var date: String = "2026-12-19"
    var time: String = "10:30"
    var qty: Double = 2.0
    var secret: String = ""
    var choice: String = "A"

    constructor() {
        super()
    }

    @override
    fun onBuild(): Widget {
        return Column([
            DatePicker(label = "Ngày", value = this.date, id = "f.date", onChange = { v -> this.date = v }),
            TimePicker(label = "Giờ", value = this.time, id = "f.time", onChange = { v -> this.time = v }),
            NumberInput(label = "Số lượng", value = this.qty, min = 1.0, max = 99.0, step = 1.0, id = "f.qty", onChange = { v -> this.qty = v }),
            PasswordInput(label = "Mật khẩu", value = this.secret, id = "f.pass", onChange = { v -> this.secret = v }),
            Switch(label = "Bật thông báo", checked = this.enabled, id = "f.sw", onChange = { v -> this.enabled = v }),
            RadioGroup(label = "Chế độ", value = this.choice, options = ["A", "B", "C"], id = "f.radio", onChange = { v -> this.choice = v }),
            Slider(label = "Âm lượng", value = this.volume, min = 0.0, max = 100.0, step = 5.0, id = "f.slider", onChange = { v -> this.volume = v }),
            Text(this.enabled.toString() + "|" + this.choice + "|" + this.date + "|" + this.time + "|" + this.qty.toInt().toString())
        ])
    }
}
`;
    const engine = new AutolangEngineAdapter({
      instanceId: "sdk-v2-widgets",
      manifest,
      source,
      host,
      setEvent: (evt) => host.setEvent(evt),
    });

    try {
      expect((await engine.init()).error).toBeUndefined();
      expect((await engine.run()).ok).toBe(true);
      const checked = validateUiJson(lastSchema);
      expect(checked.ok).toBe(true);
      expect(lastSchema).toContain('"inputType":"date"');
      expect(lastSchema).toContain('"inputType":"time"');
      expect(lastSchema).toContain('"inputType":"number"');
      expect(lastSchema).toContain('"inputType":"password"');
      expect(lastSchema).toContain('"type":"switch"');
      expect(lastSchema).toContain('"type":"radiogroup"');
      expect(lastSchema).toContain('"type":"slider"');

      expect((await engine.dispatchEvent({ type: "change", nodeId: "f.sw", value: "1", seq: 1 })).ok).toBe(true);
      expect(lastSchema).toContain("true|A|2026-12-19|10:30|2");
      expect((await engine.dispatchEvent({ type: "change", nodeId: "f.radio", value: "B", seq: 2 })).ok).toBe(true);
      expect(lastSchema).toContain("false|B|2026-12-19|10:30|2");
    } finally {
      engine.destroy();
      await host.shutdown();
    }
  }, 30_000);
});
