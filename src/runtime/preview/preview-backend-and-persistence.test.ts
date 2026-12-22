import { describe, expect, it, vi } from "vitest";
import type { HostAPI } from "@/runtime/contracts/host-api";
import { createRuntimeBackend } from "@/runtime/worker/host/runtime-backend";
import {
  clearPreviewSnapshot,
  filterSafeSnapshotEntries,
  loadPreviewSnapshot,
  savePreviewSnapshot,
} from "./state-persistence";

function makeBaseHost(): HostAPI {
  const prodState = new Map<string, string>();
  const prodData = new Map<string, string>();
  const logs: string[] = [];

  return {
    notify: vi.fn(),
    log: (line) => logs.push(line),
    app: { launchFile: () => "" },
    ui: {
      render: vi.fn(),
      hasEvent: () => 0,
      eventType: () => "",
      eventNode: () => "",
      eventValue: () => "",
      toast: vi.fn(),
    },
    state: {
      get: (k) => prodState.get(k) ?? "",
      set: (k, v) => void prodState.set(k, v),
      remove: (k) => void prodState.delete(k),
      clear: () => prodState.clear(),
      has: (k) => prodState.has(k),
      keys: () => Array.from(prodState.keys()),
    },
    data: {
      exists: (p) => (prodData.has(p) ? 1 : 0),
      list: () => JSON.stringify(Array.from(prodData.keys())),
      remove: (p) => (prodData.delete(p) ? 1 : 0),
      readText: (p) => prodData.get(p) ?? "",
      writeText: (p, d) => void prodData.set(p, d),
      mkdir: () => 1,
      stat: () => "{}",
      clear: () => prodData.clear(),
      usage: () => 0,
    },
    fs: {
      open: () => -1,
      read: () => "",
      write: () => {},
      flush: () => {},
      close: () => {},
      exists: () => 0,
      list: () => "[]",
      remove: () => 0,
      readText: () => "",
      writeText: () => {},
      mkdir: () => 0,
      stat: () => "{}",
      copy: () => {},
      move: () => {},
    },
    clipboard: { get: () => "", set: () => {} },
    env: { profileJson: () => "{}" },
    net: { fetchJson: () => JSON.stringify({ ok: true, status: 200, body: "real" }) },
    json: { escape: (v) => v },
    schedule: {
      set: vi.fn(),
      cancel: vi.fn(),
      runNow: vi.fn(),
      listJson: () => "[]",
    },
  };
}

describe("Runtime Backend Abstraction", () => {
  it("returns base host unchanged in production mode", () => {
    const base = makeBaseHost();
    const backend = createRuntimeBackend(base, "production");
    expect(backend.host).toBe(base);
  });

  it("isolates OsData, blocks mutating network requests, and snapshots OsState in preview mode", () => {
    const base = makeBaseHost();
    base.data.writeText("prod.txt", "production-data");

    const backend = createRuntimeBackend(base, "preview", {
      allowNetworkWrites: false,
      initialState: { tab: "home", draft: "hello" },
    });

    expect(backend.host.state.get("tab")).toBe("home");
    backend.host.state.set("count", "42");
    expect(backend.getStateSnapshot()).toEqual({ tab: "home", draft: "hello", count: "42" });

    backend.host.data.writeText("prod.txt", "preview-only");
    expect(backend.host.data.readText("prod.txt")).toBe("preview-only");
    expect(base.data.readText("prod.txt")).toBe("production-data");

    const blocked = JSON.parse(
      backend.host.net.fetchJson(JSON.stringify({ method: "POST", url: "https://example.com/api" })),
    ) as { ok: boolean; status: number; error: string };
    expect(blocked.ok).toBe(false);
    expect(blocked.status).toBe(403);
    expect(blocked.error).toBe("preview_write_blocked");

    const allowed = JSON.parse(
      backend.host.net.fetchJson(JSON.stringify({ method: "GET", url: "https://example.com/api" })),
    ) as { ok: boolean; status: number };
    expect(allowed.ok).toBe(true);
    expect(allowed.status).toBe(200);

    backend.host.notify("Hello", "info");
    expect(base.notify).not.toHaveBeenCalled();

    backend.host.schedule?.set("job-1", "Test", Date.now(), 0, "msg");
    expect(base.schedule?.set).not.toHaveBeenCalled();
  });
});

describe("Preview State Persistence", () => {
  it("filters sensitive keys and isolates snapshots by user and project", () => {
    const filtered = filterSafeSnapshotEntries({
      tab: "editor",
      apiKey: "secret-123",
      authToken: "bearer-xyz",
      count: "5",
    });
    expect(filtered).toEqual({ tab: "editor", count: "5" });

    savePreviewSnapshot("user-a", "proj-1", "default", {
      state: { count: "10", password: "hidden" },
    });
    savePreviewSnapshot("user-b", "proj-1", "default", {
      state: { count: "99" },
    });

    const a = loadPreviewSnapshot("user-a", "proj-1", "default");
    const b = loadPreviewSnapshot("user-b", "proj-1", "default");
    expect(a?.state).toEqual({ count: "10" });
    expect(b?.state).toEqual({ count: "99" });

    clearPreviewSnapshot("user-a", "proj-1", "default");
    expect(loadPreviewSnapshot("user-a", "proj-1", "default")).toBeNull();
    expect(loadPreviewSnapshot("user-b", "proj-1", "default")?.state).toEqual({ count: "99" });
    clearPreviewSnapshot("user-b", "proj-1", "default");
  });
});
