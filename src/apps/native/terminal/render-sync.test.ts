import { afterEach, expect, it, vi } from "vitest";
import { WorkspaceSyncManager } from "./workspace-sync-manager";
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
