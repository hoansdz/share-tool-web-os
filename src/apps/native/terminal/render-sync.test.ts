import { afterEach, expect, it, vi } from "vitest";
import { pollBackoffMs, WorkspaceSyncManager } from "./workspace-sync-manager";
import { sha256Hex } from "./workspace-sync-conflicts";

const disk = vi.hoisted(() => ({
  text: "saved",
  readError: false,
  listError: false,
  written: [] as string[],
}));

vi.mock("@/lib/os-fs", () => ({
  osFs: {
    exists: async () => true,
    list: async () => {
      if (disk.listError) throw new Error("list failed");
      return [{ kind: "file", path: "/home/Apps/sample/main.atl" }];
    },
    readText: async () => {
      if (disk.readError) throw new Error("read failed");
      return disk.text;
    },
    writeText: async (_path: string, text: string) => {
      disk.written.push(text);
      disk.text = text;
    },
    remove: vi.fn(),
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(disk, { text: "saved", readError: false, listError: false, written: [] });
});

const FILE = "Apps/sample/main.atl";
const createManager = () =>
  new WorkspaceSyncManager({
    projectRoot: "/home/Apps/sample",
    authProvider: async () => ({ ok: true, token: "test", expiresAt: 0, serviceUrl: "https://example.org", wsBaseUrl: "wss://example.org" }),
  });

it("does not delete the Linux copy when the local file or folder cannot be read", async () => {
  const hash = await sha256Hex("saved");
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ entries: [{ path: FILE, hash }] }));
  vi.stubGlobal("fetch", fetchMock);
  const manager = createManager();
  await manager.syncNow();
  disk.readError = true;
  expect((await manager.syncNow()).deletedRemote).toEqual([]);
  disk.listError = true;
  expect((await manager.syncNow()).deletedRemote).toEqual([]);
  expect(manager.getStatus().state).toBe("offline");
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  manager.dispose();
});

it("keeps an edit saved while the Linux copy is downloading", async () => {
  const saved = await sha256Hex("saved");
  const remote = await sha256Hex("remote");
  let scans = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/scan")) return Response.json({ entries: [{ path: FILE, hash: scans++ === 0 ? saved : remote }] });
    disk.text = "edited in Studio";
    return Response.json({ content: "remote", hash: remote });
  });
  const manager = createManager();
  await manager.syncNow();
  expect((await manager.syncNow()).pulled).toEqual([]);
  expect(disk.written).toEqual([]);
  expect((await manager.syncNow()).conflicts).toMatchObject([{ path: FILE, reason: "both-modified" }]);
  manager.dispose();
});

it("compares before the first push of a file instead of overwriting the Linux copy", async () => {
  vi.useFakeTimers();
  try {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ entries: [{ path: FILE, hash: "other" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const manager = createManager();
    manager.schedulePush("/home/Apps/sample/main.atl", "saved");
    await vi.advanceTimersByTimeAsync(300);
    vi.useRealTimers();
    await manager.prepareAgent();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    expect(manager.getStatus().state).toBe("conflict");
    manager.dispose();
  } finally {
    vi.useRealTimers();
  }
});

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
