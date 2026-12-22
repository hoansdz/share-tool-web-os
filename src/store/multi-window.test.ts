import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useShellStore } from "./shell-store";
import type { UISchema } from "@/runtime/contracts/ui";

const mainSchema: UISchema = {
  root: { type: "text", variant: "body", value: "Main window" },
};

const secondarySchema: UISchema = {
  root: { type: "text", variant: "body", value: "Settings window" },
};

describe("ShellStore multi-instance & multi-window", () => {
  beforeEach(() => {
    useShellStore.setState({
      apps: {},
      windows: {},
      instances: {},
      order: [],
      activeId: null,
      zCounter: 1,
      launcherOpen: false,
    });
  });

  it("supports multiple independent instances of the same app", () => {
    const store = useShellStore.getState();
    store.openWindow({
      instanceId: "note-1",
      appId: "note",
      rect: { x: 10, y: 10, width: 400, height: 300 },
    });
    store.openWindow({
      instanceId: "note-2",
      appId: "note",
      rect: { x: 40, y: 40, width: 400, height: 300 },
    });

    store.setSchema("note-1", mainSchema);
    store.setSchema("note-2", secondarySchema);

    const state = useShellStore.getState();
    expect(Object.keys(state.instances)).toEqual(["note-1", "note-2"]);
    expect(state.instances["note-1"].schema).toEqual(mainSchema);
    expect(state.instances["note-2"].schema).toEqual(secondarySchema);

    const res = store.closeWindowOnly("note-1");
    expect(res.closedInstance).toBe(true);
    expect(useShellStore.getState().instances["note-2"]).toBeDefined();
    expect(useShellStore.getState().instances["note-1"]).toBeUndefined();
  });

  it("supports multiple windows sharing one instance and preserves runtime when closing secondary", () => {
    const store = useShellStore.getState();
    store.openWindow({
      instanceId: "studio-1",
      appId: "studio",
      rect: { x: 10, y: 10, width: 800, height: 600 },
    });
    store.openSecondaryWindow({
      instanceId: "studio-1",
      windowId: "studio-1:settings",
      appId: "studio",
      kind: "secondary",
      parentWindowId: "studio-1",
      title: "Cài đặt",
      rect: { x: 80, y: 80, width: 420, height: 360 },
    });

    store.setWindowSchema("studio-1", mainSchema);
    store.setWindowSchema("studio-1:settings", secondarySchema);

    const mid = useShellStore.getState();
    expect(mid.instances["studio-1"].windowIds).toEqual(["studio-1", "studio-1:settings"]);
    expect(mid.instances["studio-1"].windowSchemas["studio-1"]).toEqual(mainSchema);
    expect(mid.instances["studio-1"].windowSchemas["studio-1:settings"]).toEqual(secondarySchema);

    const closeSec = store.closeWindowOnly("studio-1:settings");
    expect(closeSec.closedInstance).toBe(false);
    expect(useShellStore.getState().instances["studio-1"]).toBeDefined();
    expect(useShellStore.getState().windows["studio-1"]).toBeDefined();
    expect(useShellStore.getState().windows["studio-1:settings"]).toBeUndefined();
  });

  it("closes all child windows when the main window closes", () => {
    const store = useShellStore.getState();
    store.openWindow({
      instanceId: "app-1",
      appId: "app",
      rect: { x: 0, y: 0, width: 500, height: 400 },
    });
    store.openSecondaryWindow({
      instanceId: "app-1",
      windowId: "app-1:tool",
      appId: "app",
      kind: "tool",
      rect: { x: 50, y: 50, width: 260, height: 300 },
    });

    const closeMain = store.closeWindowOnly("app-1");
    expect(closeMain.closedInstance).toBe(true);
    expect(closeMain.closedWindowIds.sort()).toEqual(["app-1", "app-1:tool"]);
    expect(useShellStore.getState().instances["app-1"]).toBeUndefined();
    expect(Object.keys(useShellStore.getState().windows)).toEqual([]);
  });

  it("handles show/hide, alwaysOnTop z-order, embedded dock/pop-out, and Alt+Tab cycling", () => {
    const store = useShellStore.getState();
    store.openWindow({
      instanceId: "w1",
      appId: "a",
      rect: { x: 0, y: 0, width: 300, height: 200 },
    });
    store.openWindow({
      instanceId: "w2",
      appId: "b",
      rect: { x: 20, y: 20, width: 300, height: 200 },
    });

    store.setWindowAlwaysOnTop("w1", true);
    expect(useShellStore.getState().windows["w1"].z).toBeGreaterThan(
      useShellStore.getState().windows["w2"].z,
    );

    store.setWindowVisibility("w2", false);
    expect(useShellStore.getState().windows["w2"].visible).toBe(false);

    store.setWindowVisibility("w2", true);
    expect(useShellStore.getState().windows["w2"].visible).toBe(true);

    store.setWindowEmbedded("w2", true);
    expect(useShellStore.getState().windows["w2"].embedded).toBe(true);
    expect(useShellStore.getState().activeId).toBe("w1");

    store.setWindowEmbedded("w2", false);
    expect(useShellStore.getState().windows["w2"].embedded).toBe(false);
    expect(useShellStore.getState().activeId).toBe("w2");

    store.cycleFocusWindow(1);
    expect(useShellStore.getState().activeId).toBe("w1");
  });
});

describe("focus and stacking", () => {
  beforeEach(() => {
    useShellStore.setState({
      apps: {}, windows: {}, instances: {}, order: [], activeId: null, zCounter: 1, launcherOpen: false,
    });
    for (const id of ["w1", "w2", "w3"]) {
      useShellStore.getState().openWindow({
        instanceId: id,
        appId: id,
        rect: { x: 0, y: 0, width: 300, height: 200 },
      });
    }
  });
  const state = () => useShellStore.getState();
  const isOnTop = (id: string) => Object.entries(state().windows).every(([key, w]) => key === id || w.z < state().windows[id].z);

  it("reaches every window with Alt+Tab instead of swapping the top two", () => {
    const visited = [1, 2, 3].map(() => {
      state().cycleFocusWindow(1);
      return state().activeId;
    });
    expect([...visited].sort()).toEqual(["w1", "w2", "w3"]);
  });

  it("raises a window that is shown again and closes the launcher", () => {
    state().setWindowVisibility("w1", false);
    useShellStore.setState({ launcherOpen: true });
    state().setWindowVisibility("w1", true);
    expect(state().activeId).toBe("w1");
    expect(isOnTop("w1")).toBe(true);
    expect(state().launcherOpen).toBe(false);
  });

  it("raises a background window when it is maximized", () => {
    state().toggleMaximize("w1");
    expect(isOnTop("w1")).toBe(true);
  });

  it("keeps the active window when another one is minimized", () => {
    state().focusWindow("w1");
    state().minimizeWindow("w2");
    expect(state().activeId).toBe("w1");
    state().minimizeWindow("w1");
    expect(state().activeId).toBe("w3");
  });

  it("keeps an always-on-top window above the others after snapping", () => {
    vi.stubGlobal("window", { innerWidth: 1280, innerHeight: 860 });
    state().setWindowAlwaysOnTop("w1", true);
    state().snapWindow("w1", "left");
    state().focusWindow("w2");
    vi.unstubAllGlobals();
    expect(isOnTop("w1")).toBe(true);
  });
});

describe("viewport changes", () => {
  afterEach(() => vi.unstubAllGlobals());

  const open = () => {
    useShellStore.setState({ apps: {}, windows: {}, instances: {}, order: [], activeId: null, zCounter: 1 });
    useShellStore.getState().openWindow({
      instanceId: "studio-1",
      appId: "studio",
      rect: { x: 60, y: 20, width: 1100, height: 700 },
    });
  };
  const resizeTo = (innerWidth: number, innerHeight: number) => {
    vi.stubGlobal("window", { innerWidth, innerHeight });
    useShellStore.getState().clampWindowsToViewport();
    return useShellStore.getState().windows["studio-1"].rect;
  };

  it("restores the original geometry after shrinking in several steps and growing back", () => {
    open();
    expect(resizeTo(800, 600).width).toBe(784);
    expect(resizeTo(375, 812).width).toBe(359);
    expect(resizeTo(1280, 860)).toEqual({ x: 60, y: 20, width: 1100, height: 700 });
  });

  it("keeps a size the user chose while the viewport was small", () => {
    open();
    resizeTo(800, 600);
    const chosen = { x: 10, y: 10, width: 500, height: 400 };
    useShellStore.getState().setRect("studio-1", chosen);
    expect(resizeTo(1280, 860)).toEqual(chosen);
  });
});
