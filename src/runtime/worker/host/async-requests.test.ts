import { describe, expect, it, vi } from "vitest";
import { AsyncRequests } from "./async-requests";

describe("AsyncRequests external intent ids", () => {
  it("rejects a network call colliding with a pending intent id", () => {
    const asyncReqs = new AsyncRequests(() => {});
    asyncReqs.startExternal("edit-1", "tok-1");

    expect(asyncReqs.isPending("edit-1")).toBe(true);
    expect(() =>
      asyncReqs.start({
        id: "edit-1",
        service: "cloud",
        write: false,
        key: "k1",
        call: () => "ok",
      }),
    ).toThrow(/INVALID_ARGUMENT:/);
  });

  it("invokes onCancel when OsAsync.cancel targets an intent id", () => {
    const onCancel = vi.fn();
    const asyncReqs = new AsyncRequests(() => {});
    asyncReqs.startExternal("edit-1", "tok-1", onCancel);

    asyncReqs.cancel("edit-1");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(asyncReqs.isPending("edit-1")).toBe(false);
  });

  it("settles external intent, reports ack, and ignores unknown tokens", async () => {
    const deliveries: Array<Parameters<ConstructorParameters<typeof AsyncRequests>[0]>[0]> = [];
    const asyncReqs = new AsyncRequests((deliver) => deliveries.push(deliver));
    const ack = vi.fn();

    // Unknown token is ignored silently.
    asyncReqs.settleExternal("unknown", { ok: true, text: "x", error: "", code: "" }, ack);
    expect(deliveries).toHaveLength(0);
    expect(ack).not.toHaveBeenCalled();

    asyncReqs.startExternal("edit-1", "tok-1");
    asyncReqs.settleExternal("tok-1", { ok: true, text: "hello", error: "", code: "" }, ack);
    expect(deliveries).toHaveLength(1);

    let seenId = "";
    let seenText = "";
    await deliveries[0](async (id) => {
      seenId = id;
      seenText = asyncReqs.current().text;
      return true;
    });

    expect(seenId).toBe("edit-1");
    expect(seenText).toBe("hello");
    expect(ack).toHaveBeenCalledWith(true);
    expect(asyncReqs.isPending("edit-1")).toBe(false);
  });

  it("reports ack false when handler callback returns false", async () => {
    const deliveries: Array<Parameters<ConstructorParameters<typeof AsyncRequests>[0]>[0]> = [];
    const asyncReqs = new AsyncRequests((deliver) => deliveries.push(deliver));
    const ack = vi.fn();

    asyncReqs.startExternal("edit-1", "tok-1");
    asyncReqs.settleExternal("tok-1", { ok: true, text: "hello", error: "", code: "" }, ack);
    await deliveries[0](async () => false);

    expect(ack).toHaveBeenCalledWith(false);
  });

  it("drops pending intents on shutdown", async () => {
    const asyncReqs = new AsyncRequests(() => {});
    asyncReqs.startExternal("edit-1", "tok-1");
    await asyncReqs.shutdown();
    expect(asyncReqs.isPending("edit-1")).toBe(false);
  });
});
