import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutolangEngineAdapter } from "../engine/autolang/AutolangEngineAdapter";
import { parseManifest } from "../../contracts/manifest";
import type { WorkerToShell } from "../../contracts/messages";
import { createAiHostBridge } from "./AiHostBridge";
import { runDeferred } from "./syncXhr";
import { WorkerHostAPI } from "./WorkerHostAPI";

type FakeReply = { status?: number; body?: unknown; throws?: Error };

let reply: (method: string, url: string, body: string | null) => FakeReply;
let calls: Array<{ method: string; url: string; timeout: number; body: string | null }>;

class FakeXhr {
  status = 0;
  responseText = "";
  timeout = 0;
  private method = "";
  private url = "";
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader() {}
  send(body: string | null = null) {
    calls.push({ method: this.method, url: this.url, timeout: this.timeout, body });
    const res = reply(this.method, this.url, body);
    if (res.throws) throw res.throws;
    this.status = res.status ?? 200;
    this.responseText = res.body === undefined ? "" : JSON.stringify(res.body);
  }
}

beforeEach(() => {
  calls = [];
  reply = () => ({ body: { text: "xin chào", remaining: 49 } });
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AiHostBridge", () => {
  it("blocks calls without ai permission before hitting the network", () => {
    const ai = createAiHostBridge({ enabled: false });
    expect(() => ai.ask("hi", "", 0)).toThrow("PERMISSION_DENIED: Ứng dụng chưa được cấp quyền ai.");
    expect(() => ai.askJson("hi", "", 0)).toThrow("PERMISSION_DENIED");
    expect(() => ai.remaining()).toThrow("PERMISSION_DENIED");
    expect(calls).toHaveLength(0);
  });

  it("sends ask, askJson and usage requests with 55s timeout and onWait", () => {
    const waits: boolean[] = [];
    const ai = createAiHostBridge({ enabled: true, onWait: (w) => waits.push(w) });
    expect(ai.ask("hello", "sys", 128)).toBe("xin chào");
    expect(ai.askJson("hello", "", 0)).toBe("xin chào");
    expect(ai.remaining()).toBe(49);

    expect(calls.map((c) => [c.method, c.url, c.timeout])).toEqual([
      ["POST", "/api/scheduler/v1/ai/ask", 55_000],
      ["POST", "/api/scheduler/v1/ai/ask", 55_000],
      ["GET", "/api/scheduler/v1/ai/usage", 55_000],
    ]);
    expect(JSON.parse(calls[0].body!)).toEqual({ prompt: "hello", system: "sys", maxTokens: 128, json: false });
    expect(JSON.parse(calls[1].body!)).toEqual({ prompt: "hello", system: "", maxTokens: 0, json: true });
    expect(waits).toEqual([true, false, true, false, true, false]);
  });

  it("lets the async form wait longer than the blocking one", async () => {
    const limits = vi.spyOn(AbortSignal, "timeout");
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ text: "{}", remaining: 1 })));
    const ai = createAiHostBridge({ enabled: true });
    await expect(runDeferred(() => ai.askJson("hi", "", 4000), new AbortController().signal)).resolves.toBe("{}");
    expect(limits).toHaveBeenCalledWith(100_000);
    limits.mockRestore();
  });

  it("passes through server AI_ error codes unchanged", () => {
    const ai = createAiHostBridge({ enabled: true });
    reply = () => ({ status: 429, body: { error: "AI_QUOTA_EXCEEDED: Đã hết lượt gọi AI hôm nay." } });
    expect(() => ai.ask("hi", "", 0)).toThrow("AI_QUOTA_EXCEEDED: Đã hết lượt gọi AI hôm nay.");
  });

  it("maps 504, timeout errors, 401/403 and offline failures to AI_ codes", () => {
    const ai = createAiHostBridge({ enabled: true });
    reply = () => ({ status: 504, body: { error: "timeout" } });
    expect(() => ai.ask("hi", "", 0)).toThrow(/^AI_TIMEOUT:/);

    reply = () => ({ throws: Object.assign(new Error("late"), { name: "TimeoutError" }) });
    expect(() => ai.ask("hi", "", 0)).toThrow(/^AI_TIMEOUT:/);

    reply = () => ({ status: 401, body: { error: "Sign in required" } });
    expect(() => ai.ask("hi", "", 0)).toThrow(/^AI_UNAVAILABLE:.*chủ sở hữu/);

    reply = () => ({ throws: new Error("offline") });
    expect(() => ai.ask("hi", "", 0)).toThrow(/^AI_UNAVAILABLE:/);
  });
});

describe("OsAi in Autolang app runtime", () => {
  it("runs ask, decodes askJson into @json class, and catches AI_QUOTA_EXCEEDED", async () => {
    const messages: WorkerToShell[] = [];
    const manifest = parseManifest({
      id: "ai-test-app",
      name: "AI Test",
      version: "1.0.0",
      author: { name: "T" },
      engine: "autolang",
      entry: "main.atl",
      permissions: { ui: true, notifications: true, ai: true },
      limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 2_000_000, timeoutMs: 3000 },
      ui: { width: 640, height: 480, minWidth: 320, minHeight: 240 },
    });
    const host = new WorkerHostAPI({
      instanceId: "i",
      userId: "u",
      manifest,
      post: (message) => void messages.push(message),
    });

    let askCount = 0;
    const fakeAi = {
      ask: () => {
        askCount += 1;
        if (askCount === 1) return "ok";
        throw new Error("AI_QUOTA_EXCEEDED: Hết lượt hôm nay.");
      },
      askJson: () => JSON.stringify({ title: "Tóm tắt", score: 9 }),
      remaining: () => 48,
    };

    const engine = new AutolangEngineAdapter({
      instanceId: "i",
      manifest,
      host: Object.assign(Object.create(host), { ai: fakeAi }),
      setEvent: () => undefined,
      source: `
@import("os/ai")
@import("std/json")

@json
class Summary(val title: String, val score: Int)

Os.log("rem=" + OsAi.remaining().toString())
Os.log("ask=" + OsAi.ask("ping"))
val raw = OsAi.askJson("summarize")
val item: Summary = Json.decodeFromString<Summary>(raw)
Os.log("json=" + item.title + ":" + item.score.toString())
try {
    OsAi.ask("again")
} catch (err) {
    Os.log("caught=" + err.message)
}
`,
    });

    try {
      const initRes = await engine.init();
      expect(initRes.ok, JSON.stringify(initRes.error)).toBe(true);
      const runRes = await engine.run();
      expect(runRes.ok, JSON.stringify(runRes.error)).toBe(true);
      const lines = messages.flatMap((m) => (m.kind === "log" ? [m.line.trim()] : []));
      expect(lines.slice(0, 3)).toEqual([
        "rem=48",
        "ask=ok",
        "json=Tóm tắt:9",
      ]);
      expect(lines[3]).toContain("AI_QUOTA_EXCEEDED: Hết lượt hôm nay.");
    } finally {
      engine.destroy();
    }
  });
});
