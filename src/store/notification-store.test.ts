import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNotificationStore } from "./notification-store";

describe("useNotificationStore", () => {
  beforeEach(() => {
    useNotificationStore.setState({ items: [], serverStopped: false, lastServerSyncAt: 0 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("merges server items by server id without duplicates", () => {
    const store = useNotificationStore.getState();
    store.mergeServerItems([
      {
        id: "uuid-1",
        appId: "uptime-monitor",
        scriptName: "check",
        title: "Cảnh báo",
        body: "Trang web ngừng phản hồi",
        createdAt: "2026-12-24T08:00:00Z",
        readAt: null,
      },
    ]);
    store.mergeServerItems([
      {
        id: "uuid-1",
        appId: "uptime-monitor",
        scriptName: "check",
        title: "Cảnh báo",
        body: "Trang web ngừng phản hồi",
        createdAt: "2026-12-24T08:00:00Z",
        readAt: "2026-12-24T08:05:00Z",
      },
      {
        id: "uuid-2",
        appId: "uptime-monitor",
        scriptName: "check",
        title: "Đã khôi phục",
        body: "Hoạt động bình thường",
        createdAt: "2026-12-24T08:10:00Z",
        readAt: null,
      },
    ]);

    const items = useNotificationStore.getState().items;
    expect(items).toHaveLength(2);
    expect(items[0].serverId).toBe("uuid-2");
    expect(items[1].serverId).toBe("uuid-1");
    expect(items[1].read).toBe(true);
  });

  it("throttles non-forced sync and stops silently after 401/403/404/503", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await useNotificationStore.getState().syncFromServer();
    await useNotificationStore.getState().syncFromServer();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    for (const status of [401, 403, 404, 503]) {
      useNotificationStore.getState().resetServerSync();
      fetchMock.mockReset();
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ error: "STOP" }), { status }),
      );
      await useNotificationStore.getState().syncFromServer({ force: true });
      expect(useNotificationStore.getState().serverStopped).toBe(true);
      await useNotificationStore.getState().syncFromServer({ force: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("sends mark read and clear to the server without throwing on failure", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);

    useNotificationStore.getState().mergeServerItems([
      {
        id: "uuid-1",
        appId: "uptime-monitor",
        title: "T1",
        body: "B1",
        createdAt: "2026-12-24T08:00:00Z",
      },
    ]);

    useNotificationStore.getState().markAllRead();
    expect(useNotificationStore.getState().items[0].read).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/scheduler/v1/notify/read",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ all: true }) }),
    );

    useNotificationStore.getState().clear();
    expect(useNotificationStore.getState().items).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/scheduler/v1/notify/clear",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
  });
});
