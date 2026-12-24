import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { useIntentStore } from "@/store/intent-store";
import {
  acknowledgeIntent,
  cancelIntent,
  chooseIntentHandler,
  clearIntents,
  connectIntents,
  failIntentHandler,
  finishIntent,
  inOpenIntent,
  intentInstanceClosed,
  startIntent,
  type IntentDeps,
  type IntentResultMessage,
} from "./intents";

function makeManifest(id: string, engine: ToolManifest["engine"], intents?: ToolManifest["intents"]): ToolManifest {
  return {
    id,
    name: id.toUpperCase(),
    version: "1.0.0",
    author: { name: "Test" },
    engine,
    entry: engine === "native" ? "built-in" : "main.atl",
    ...(intents ? { intents } : {}),
    permissions: { ui: true, notifications: false },
    limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 5_000 },
    ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
  };
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("shell intents", () => {
  let apps: Record<string, ToolManifest>;
  let windows: Record<string, { appId: string; title?: string; intent?: boolean }>;
  let results: Array<{ callerInstanceId: string; result: IntentResultMessage }>;
  let closed: string[];
  let focused: string[];
  let notified: Array<{ instanceId: string; message: string }>;
  let settled: Array<{ callerAppId: string; handlerAppId?: string }>;
  let launchImpl: IntentDeps["launchHandler"];
  let seq: number;
  let storage: Map<string, string>;

  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
    });
    seq = 0;
    apps = {
      journal: makeManifest("journal", "autolang"),
      editor: makeManifest("editor", "native", [{ action: "text.edit", label: "Viết văn bản" }]),
    };
    windows = {
      "journal-1": { appId: "journal", title: "Nhật ký" },
    };
    results = [];
    closed = [];
    focused = [];
    notified = [];
    settled = [];
    launchImpl = async (appId) => {
      const instanceId = `${appId}-intent-${++seq}`;
      windows[instanceId] = { appId, intent: true };
      return { ok: true, instanceId };
    };
    clearIntents();
    connectIntents({
      getUserId: () => "u1",
      getApps: () => apps,
      getWindow: (id) => windows[id],
      isTerminal: (id) => id.startsWith("cli-"),
      launchHandler: (appId, request, onInstance) => launchImpl(appId, request, onInstance),
      closeInstance: (id) => {
        closed.push(id);
        delete windows[id];
        intentInstanceClosed(id);
      },
      focusInstance: (id) => focused.push(id),
      postResult: (callerInstanceId, result) => results.push({ callerInstanceId, result }),
      notifyError: (instanceId, message) => notified.push({ instanceId, message }),
      onSettled: (callerAppId, handlerAppId) => settled.push({ callerAppId, handlerAppId }),
    });
  });

  afterEach(() => {
    clearIntents();
    vi.unstubAllGlobals();
  });

  it("completes native happy path with ack", async () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "hello", title: "Day 1", minWords: 1 }),
    });
    await flushMicrotasks();

    const handlerId = useIntentStore.getState().intents["t1"]?.handlerInstanceId;
    expect(handlerId).toBe("editor-intent-1");
    expect(inOpenIntent("journal-1")).toBe(true);
    expect(inOpenIntent("editor-intent-1")).toBe(true);

    const finishPromise = finishIntent("editor-intent-1", "done text");
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      callerInstanceId: "journal-1",
      result: { token: "t1", requestId: "r1", ok: true, text: "done text", error: "", code: "" },
    });

    acknowledgeIntent("journal-1", "t1", true);
    expect(await finishPromise).toEqual({ ok: true });
    expect(closed).toContain("editor-intent-1");
    expect(focused).toContain("journal-1");
    expect(inOpenIntent("journal-1")).toBe(false);
    expect(settled.length).toBeGreaterThanOrEqual(1);
  });

  it("fails the caller once when the handler crashes while it is still opening", async () => {
    let settle: (outcome: { ok: true; instanceId: string }) => void = () => {};
    launchImpl = (_appId, _request, onInstance) => {
      onInstance("editor-intent-1");
      return new Promise((resolve) => { settle = resolve; });
    };
    startIntent("journal-1", { token: "t1", requestId: "r1", action: "text.edit", data: '{"text":""}' });
    expect(useIntentStore.getState().intents["t1"]?.handlerInstanceId).toBe("editor-intent-1");
    failIntentHandler("editor-intent-1", "boom");
    settle({ ok: true, instanceId: "editor-intent-1" });
    await flushMicrotasks();
    expect(results.map((item) => item.result.code)).toEqual(["FAILED"]);
    expect(closed).toContain("editor-intent-1");
  });

  it("keeps handler open when ack is false", async () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "a" }),
    });
    await flushMicrotasks();

    const finishPromise = finishIntent("editor-intent-1", "draft");
    acknowledgeIntent("journal-1", "t1", false);
    const outcome = await finishPromise;

    expect(outcome.ok).toBe(false);
    expect(closed).toEqual([]);
    expect(inOpenIntent("editor-intent-1")).toBe(true);
    expect(notified).toHaveLength(1);
    expect(notified[0].instanceId).toBe("editor-intent-1");
  });

  it("sends CANCELLED when handler closes", async () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "a" }),
    });
    await flushMicrotasks();

    delete windows["editor-intent-1"];
    intentInstanceClosed("editor-intent-1");

    expect(results).toHaveLength(1);
    expect(results[0].result.ok).toBe(false);
    expect(results[0].result.code).toBe("CANCELLED");
    expect(inOpenIntent("journal-1")).toBe(false);
  });

  it("closes handler when caller closes", async () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "a" }),
    });
    await flushMicrotasks();

    delete windows["journal-1"];
    intentInstanceClosed("journal-1");

    expect(closed).toContain("editor-intent-1");
    expect(useIntentStore.getState().intents).toEqual({});
  });

  it("reports BUSY for a different requestId while one is open", async () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "a" }),
    });
    await flushMicrotasks();

    startIntent("journal-1", {
      token: "t2",
      requestId: "r2",
      action: "text.edit",
      data: JSON.stringify({ text: "b" }),
    });

    expect(results).toHaveLength(1);
    expect(results[0].result.token).toBe("t2");
    expect(results[0].result.code).toBe("BUSY");
  });

  it("focuses open handler when same requestId is sent again", async () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "first" }),
    });
    await flushMicrotasks();

    startIntent("journal-1", {
      token: "t2",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "different" }),
    });

    expect(focused).toEqual(["editor-intent-1"]);
    expect(results).toEqual([]);
    expect(Object.keys(useIntentStore.getState().intents)).toEqual(["t1"]);
  });

  it("returns NO_HANDLER when no app supports the action", () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "audio.record",
      data: "{}",
    });

    expect(results).toHaveLength(1);
    expect(results[0].result.code).toBe("NO_HANDLER");
  });

  it("shows chooser for a single non-native candidate and remembers choice", async () => {
    apps = {
      journal: makeManifest("journal", "autolang"),
      writer: makeManifest("writer", "autolang", [{ action: "text.edit", label: "Soạn" }]),
    };

    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "secret" }),
    });

    expect(useIntentStore.getState().choosing?.candidates.map((c) => c.appId)).toEqual(["writer"]);
    chooseIntentHandler("t1", "writer", true);
    await flushMicrotasks();

    expect(useIntentStore.getState().intents["t1"]?.handlerInstanceId).toBe("writer-intent-1");
    cancelIntent("writer-intent-1");

    // Second request uses the remembered choice directly without chooser.
    startIntent("journal-1", {
      token: "t2",
      requestId: "r2",
      action: "text.edit",
      data: JSON.stringify({ text: "again" }),
    });
    await flushMicrotasks();

    expect(useIntentStore.getState().choosing).toBeNull();
    expect(useIntentStore.getState().intents["t2"]?.handlerInstanceId).toBe("writer-intent-2");
  });

  it("returns FAILED on handler launch failure", async () => {
    launchImpl = async () => ({ ok: false, error: "Không tải được ứng dụng" });

    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "a" }),
    });
    await flushMicrotasks();

    expect(results).toHaveLength(1);
    expect(results[0].result.code).toBe("FAILED");
    expect(results[0].result.error).toContain("Không tải được ứng dụng");
    expect(inOpenIntent("journal-1")).toBe(false);
  });

  it("ignores stale tokens for chooser and ack", async () => {
    apps = {
      journal: makeManifest("journal", "autolang"),
      writer: makeManifest("writer", "autolang", [{ action: "text.edit" }]),
    };

    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "x" }),
    });

    chooseIntentHandler("stale", "writer", false);
    expect(useIntentStore.getState().choosing?.token).toBe("t1");

    chooseIntentHandler("t1", "writer", false);
    await flushMicrotasks();

    const finishPromise = finishIntent("writer-intent-1", "ok");
    acknowledgeIntent("journal-1", "stale", true);
    expect(closed).toEqual([]);

    acknowledgeIntent("journal-1", "t1", true);
    expect(await finishPromise).toEqual({ ok: true });
  });

  it("clears all open intents and choosing state", async () => {
    startIntent("journal-1", {
      token: "t1",
      requestId: "r1",
      action: "text.edit",
      data: JSON.stringify({ text: "a" }),
    });
    await flushMicrotasks();

    const finishPromise = finishIntent("editor-intent-1", "draft");
    clearIntents();

    expect(await finishPromise).toEqual({ ok: false, error: "Đã đóng phiên làm việc." });
    expect(useIntentStore.getState().intents).toEqual({});
    expect(useIntentStore.getState().choosing).toBeNull();
  });
});
