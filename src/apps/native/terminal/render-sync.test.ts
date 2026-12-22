import { afterEach, expect, it, vi } from "vitest";
import { pollBackoffMs, WorkspaceSyncManager } from "./workspace-sync-manager";
import { sha256Hex } from "./workspace-sync-conflicts";

vi.mock("@/lib/os-fs", () => ({
  osFs: {
    list: async () => [{ kind: "file", path: "/home/Apps/sample/main.atl" }],
    readText: async () => "saved",
    remove: vi.fn(),
  },
}));

afterEach(() => vi.unstubAllGlobals());

it("restores missing files after a Render restart without deleting the Studio copy", async () => {
  const hash = await sha256Hex("saved");
  const path = "Apps/sample/main.atl";
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(Response.json({ ephemeral: true, entries: [{ path, hash }] }))
    .mockResolvedValueOnce(Response.json({ ephemeral: true, entries: [] }))
    .mockResolvedValueOnce(Response.json({ hash }));
  vi.stubGlobal("fetch", fetchMock);
  const manager = new WorkspaceSyncManager({
    projectRoot: "/home/Apps/sample",
    authProvider: async () => ({ ok: true, token: "test", expiresAt: 0, serviceUrl: "https://example.org", wsBaseUrl: "wss://example.org" }),
  });
  await manager.syncNow();
  const report = await manager.syncNow();
  expect(report.deletedLocal).toEqual([]);
  expect(report.pushed).toEqual([path]);
  expect(fetchMock.mock.calls[2][1].method).toBe("PUT");
  manager.dispose();
});

it("backs off background polling while the terminal service is unavailable", async () => {
  vi.useFakeTimers();
  try {
    const authProvider = vi.fn(async () => {
      throw new Error("HTTP 503");
    });
    const manager = new WorkspaceSyncManager({ projectRoot: "/home/Apps/sample", authProvider });
    const states: string[] = [];
    manager.subscribe((snapshot) => states.push(snapshot.state));
    manager.start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    // A fixed 1.5s poll would make about 200 requests here.
    expect(authProvider.mock.calls.length).toBeLessThan(15);
    // The label settles on offline rather than alternating with syncing.
    expect(states.slice(2)).not.toContain("syncing");
    manager.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("caps the poll delay and resets it after a success", () => {
  expect(pollBackoffMs(0)).toBe(0);
  expect(pollBackoffMs(1)).toBe(3000);
  expect(pollBackoffMs(50)).toBe(60_000);
});
