import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sent = { type: string; id: number; files: Record<string, string> };

class FakeWorker {
  static last: FakeWorker;
  sent: Sent[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { message: string }) => void;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(message: Sent) {
    this.sent.push(message);
  }
  terminate() {}
  /** Answers the newest request with one error naming the snapshot it was given. */
  answer() {
    const { id, files } = this.sent.at(-1)!;
    const diagnostics = [{ id: "e", severity: "error", file: "main.atl", message: files["main.atl"] }];
    this.onmessage?.({ data: { type: "result", id, ok: true, diagnostics, metrics: { droppedCount: 0, superseded: false } } });
  }
}

const files = (text: string) => ({ entryFile: "main.atl", files: { "main.atl": text } });

describe("checkAutolangInWorker queue", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("Worker", FakeWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("drops only older checks of the same lane, never one without a lane", async () => {
    const { checkAutolangInWorker } = await import("./autolang-check-client");
    const first = checkAutolangInWorker({ ...files("first"), lane: "live" });
    const forced = checkAutolangInWorker(files("forced"));
    const stale = checkAutolangInWorker({ ...files("stale"), lane: "live" });
    const preview = checkAutolangInWorker({ ...files("preview"), lane: "preview" });
    const latest = checkAutolangInWorker({ ...files("latest"), lane: "live" });

    expect((await stale).metrics.superseded).toBe(true);
    for (const [check, text] of [[first, "first"], [forced, "forced"], [preview, "preview"], [latest, "latest"]] as const) {
      FakeWorker.last.answer();
      expect((await check).diagnostics.map((item) => item.message)).toEqual([text]);
    }
  });

  it("reports a crash to waiting checks instead of an empty result", async () => {
    const { checkAutolangInWorker } = await import("./autolang-check-client");
    const checks = [checkAutolangInWorker(files("a")), checkAutolangInWorker(files("b"))];
    FakeWorker.last.onerror?.({ message: "boom" });
    for (const result of await Promise.all(checks)) {
      expect(result.diagnostics).toMatchObject([{ severity: "error", message: "boom" }]);
    }
  });
});
