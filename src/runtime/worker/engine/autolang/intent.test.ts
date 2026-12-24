import { expect, it } from "vitest";
import { buildProjectManifest, PROJECT_TEMPLATES } from "@/apps/native/studio/templates";
import { parseManifest } from "@/runtime/contracts/manifest";
import type { WorkerToShell } from "@/runtime/contracts/messages";
import { WorkerHostAPI } from "@/runtime/worker/host/WorkerHostAPI";
import { AutolangEngineAdapter } from "./AutolangEngineAdapter";

const template = PROJECT_TEMPLATES.find((item) => item.id === "blank-app")!;
const callerManifest = parseManifest(
  buildProjectManifest({
    id: "intent-caller",
    name: "Caller",
    engine: "autolang",
    entry: "main.atl",
    ui: template.ui,
  } as Parameters<typeof buildProjectManifest>[0]),
);

const handlerManifest = parseManifest({
  ...buildProjectManifest({
    id: "intent-handler",
    name: "Handler",
    engine: "autolang",
    entry: "main.atl",
    ui: template.ui,
  } as Parameters<typeof buildProjectManifest>[0]),
  intents: [{ action: "text.edit", label: "Viết" }],
});

it("compiles and runs an intent caller calling OsIntent.editText", async () => {
  const messages: WorkerToShell[] = [];
  const host = new WorkerHostAPI({
    instanceId: "caller-1",
    userId: "u1",
    manifest: callerManifest,
    post: (msg) => messages.push(msg),
  });
  await host.init();
  const engine = new AutolangEngineAdapter({
    instanceId: "caller-1",
    manifest: callerManifest,
    modules: {},
    host,
    setEvent: (event) => host.setEvent(event),
    source: `class CallerApp extends Application {
    var resultText: String = rememberSaveable("resultText", "")
    constructor() { super() }
    @override
    fun onCreate() {
        OsIntent.editText("write:1", "Xin chào", "Nhật ký", 2)
    }
    @override
    fun onAsyncResult(id: String, result: AsyncResult) {
        if (id == "write:1" && result.ok) {
            this.resultText = result.text
        }
    }
    @override
    fun onBuild(): Widget {
        return Column([Text(this.resultText)])
    }
}`,
  });

  try {
    expect((await engine.init()).error?.message ?? "").toBe("");
    expect((await engine.run()).error?.message ?? "").toBe("");
    const startMsg = messages.find((m) => m.kind === "intent.start");
    expect(startMsg).toBeTruthy();
    if (startMsg?.kind === "intent.start") {
      expect(startMsg.requestId).toBe("write:1");
      expect(startMsg.action).toBe("text.edit");
      expect(JSON.parse(startMsg.data)).toEqual({ text: "Xin chào", title: "Nhật ký", minWords: 2 });
    }
  } finally {
    engine.destroy();
    await host.shutdown();
  }
});

it("compiles and runs an intent handler calling OsIntent.request and OsIntent.finish", async () => {
  const messages: WorkerToShell[] = [];
  const host = new WorkerHostAPI({
    instanceId: "handler-1",
    userId: "u1",
    manifest: handlerManifest,
    intentRequest: {
      action: "text.edit",
      data: JSON.stringify({ text: "draft", title: "Test", minWords: 0 }),
      callerName: "Caller",
    },
    post: (msg) => messages.push(msg),
  });
  await host.init();
  const engine = new AutolangEngineAdapter({
    instanceId: "handler-1",
    manifest: handlerManifest,
    modules: {},
    host,
    setEvent: (event) => host.setEvent(event),
    source: `class HandlerApp extends Application {
    var caller: String = rememberSaveable("caller", "")
    constructor() { super() }
    @override
    fun onCreate() {
        val req = OsIntent.request()
        if (req != null) {
            this.caller = req.callerName
            OsIntent.finish("kết quả mới")
        }
    }
    @override
    fun onBuild(): Widget {
        return Column([Text(this.caller)])
    }
}`,
  });

  try {
    expect((await engine.init()).error?.message ?? "").toBe("");
    expect((await engine.run()).error?.message ?? "").toBe("");
    const finishMsg = messages.find((m) => m.kind === "intent.finish");
    expect(finishMsg).toEqual({ kind: "intent.finish", text: "kết quả mới" });
  } finally {
    engine.destroy();
    await host.shutdown();
  }
});
