import { create } from "zustand";
import type { RuntimeExceptionInfo } from "@/runtime/contracts/engine";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import type { UISchema } from "@/runtime/contracts/ui";

export type InstanceStatus = "booting" | "ready" | "error" | "terminated";

export type WindowKind = "main" | "secondary" | "dialog" | "modal" | "tool" | "popup" | "embedded";

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowRecord {
  /** Định danh cửa sổ (với cửa sổ chính mặc định trùng `instanceId` để tương thích ngược). */
  windowId: string;
  /** Định danh phiên chạy sở hữu cửa sổ này. */
  instanceId: string;
  appId: string;
  kind: WindowKind;
  parentWindowId?: string;
  z: number;
  minimized: boolean;
  maximized: boolean;
  visible: boolean;
  alwaysOnTop: boolean;
  embedded?: boolean;
  /** Cửa sổ riêng mở để xử lý một intent; không tái sử dụng hay khôi phục phiên. */
  intent?: boolean;
  rect: WindowRect;
  /** Geometry before the viewport shrank; restored once it fits again. Cleared when the user moves or resizes. */
  unclampedRect?: WindowRect;
  createdAt: number;
  launchPath?: string;
  title?: string;
  dirty?: boolean;
}

export interface InstanceRecord {
  instanceId: string;
  appId: string;
  status: InstanceStatus;
  mainWindowId: string;
  windowIds: string[];
  windowSchemas: Record<string, UISchema>;
  schema: UISchema | null;
  error: string | null;
  exception?: RuntimeExceptionInfo | null;
  memoryBytes: number;
  durationMs: number;
  logs: string[];
  shortcuts: Array<{ id: string; shortcut: string }>;
  lastSyncAt: number;
  syncCount: number;
}

interface OpenWindowInput {
  instanceId: string;
  windowId?: string;
  appId: string;
  kind?: WindowKind;
  parentWindowId?: string;
  rect: WindowRect;
  launchPath?: string;
  title?: string;
  alwaysOnTop?: boolean;
  visible?: boolean;
  embedded?: boolean;
  intent?: boolean;
}

interface OpenSecondaryWindowInput {
  instanceId: string;
  windowId: string;
  appId: string;
  kind?: Exclude<WindowKind, "main">;
  parentWindowId?: string;
  rect: WindowRect;
  title?: string;
  alwaysOnTop?: boolean;
  visible?: boolean;
}

export type WindowSnapZone = "left" | "right" | "center";

const ALWAYS_ON_TOP_Z_OFFSET = 10_000;

interface ShellState {
  apps: Record<string, ToolManifest>;
  windows: Record<string, WindowRecord>;
  instances: Record<string, InstanceRecord>;
  order: string[];
  activeId: string | null;
  zCounter: number;
  launcherOpen: boolean;

  registerApp(manifest: ToolManifest): void;
  unregisterApp(appId: string): void;
  openWindow(input: OpenWindowInput): void;
  openSecondaryWindow(input: OpenSecondaryWindowInput): void;
  closeWindow(windowOrInstanceId: string): void;
  closeWindowOnly(windowId: string): { closedInstance: boolean; instanceId: string | null; closedWindowIds: string[] };
  focusWindow(windowId: string): void;
  cycleFocusWindow(direction?: 1 | -1): void;
  minimizeWindow(windowId: string): void;
  restoreWindow(windowId: string): void;
  toggleMaximize(windowId: string): void;
  setWindowVisibility(windowId: string, visible: boolean): void;
  setWindowAlwaysOnTop(windowId: string, alwaysOnTop: boolean): void;
  setWindowEmbedded(windowId: string, embedded: boolean): void;
  snapWindow(windowId: string, zone: WindowSnapZone): void;
  clampWindowsToViewport(): void;
  setRect(windowId: string, rect: WindowRect): void;
  setWindowMeta(windowId: string, meta: { launchPath?: string; title?: string; dirty?: boolean }): void;
  setActive(windowId: string | null): void;
  setStatus(instanceId: string, status: InstanceStatus, error?: string | null, exception?: RuntimeExceptionInfo | null): void;
  setSchema(instanceId: string, schema: UISchema): void;
  setWindowSchema(windowId: string, schema: UISchema): void;
  setMetrics(instanceId: string, metrics: { memoryBytes: number; durationMs: number }): void;
  appendLog(instanceId: string, line: string): void;
  setInstanceShortcuts(instanceId: string, shortcuts: Array<{ id: string; shortcut: string }>): void;
  markSync(instanceId: string, count: number): void;
  setLauncherOpen(open: boolean): void;
}

function topVisible(windows: Record<string, WindowRecord>, order: readonly string[]): string | null {
  let best: WindowRecord | null = null;
  for (const id of order) {
    const win = windows[id];
    if (!win || win.minimized || !win.visible || win.embedded) continue;
    if (!best || win.z > best.z) best = win;
  }
  return best?.windowId ?? null;
}

function nextZ(zCounter: number, alwaysOnTop: boolean): number {
  const base = zCounter + 1;
  return alwaysOnTop ? base + ALWAYS_ON_TOP_Z_OFFSET : base;
}

export const useShellStore = create<ShellState>()((set, get) => ({
  apps: {},
  windows: {},
  instances: {},
  order: [],
  activeId: null,
  zCounter: 1,
  launcherOpen: false,

  registerApp(manifest) {
    set((state) => ({ apps: { ...state.apps, [manifest.id]: manifest } }));
  },

  unregisterApp(appId) {
    set((state) => {
      if (!state.apps[appId]) return state;
      const { [appId]: _removed, ...apps } = state.apps;
      return { apps };
    });
  },

  openWindow({
    instanceId,
    windowId = instanceId,
    appId,
    kind = "main",
    parentWindowId,
    rect,
    launchPath,
    title,
    alwaysOnTop = false,
    visible = true,
    embedded = false,
    intent = false,
  }) {
    set((state) => {
      if (state.windows[windowId]) return state;
      const baseZ = state.zCounter + 1;
      const z = nextZ(state.zCounter, alwaysOnTop);
      return {
        windows: {
          ...state.windows,
          [windowId]: {
            windowId,
            instanceId,
            appId,
            kind,
            ...(parentWindowId ? { parentWindowId } : {}),
            z,
            minimized: false,
            maximized: false,
            visible,
            alwaysOnTop,
            ...(embedded ? { embedded: true } : {}),
            ...(intent ? { intent: true } : {}),
            rect,
            createdAt: Date.now(),
            ...(launchPath ? { launchPath } : {}),
            ...(title ? { title } : {}),
          },
        },
        instances: {
          ...state.instances,
          [instanceId]: {
            instanceId,
            appId,
            status: "booting",
            mainWindowId: windowId,
            windowIds: [windowId],
            windowSchemas: {},
            schema: null,
            error: null,
            memoryBytes: 0,
            durationMs: 0,
            logs: [],
            shortcuts: [],
            lastSyncAt: 0,
            syncCount: 0,
          },
        },
        order: [...state.order, windowId],
        activeId: visible && !embedded ? windowId : state.activeId,
        zCounter: baseZ,
        launcherOpen: visible && !embedded ? false : state.launcherOpen,
      };
    });
  },

  openSecondaryWindow({
    instanceId,
    windowId,
    appId,
    kind = "secondary",
    parentWindowId,
    rect,
    title,
    alwaysOnTop = false,
    visible = true,
  }) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst || state.windows[windowId]) return state;
      const baseZ = state.zCounter + 1;
      const z = nextZ(state.zCounter, alwaysOnTop);
      return {
        windows: {
          ...state.windows,
          [windowId]: {
            windowId,
            instanceId,
            appId,
            kind,
            ...(parentWindowId ? { parentWindowId } : {}),
            z,
            minimized: false,
            maximized: false,
            visible,
            alwaysOnTop,
            rect,
            createdAt: Date.now(),
            ...(title ? { title } : {}),
          },
        },
        instances: {
          ...state.instances,
          [instanceId]: {
            ...inst,
            windowIds: inst.windowIds.includes(windowId) ? inst.windowIds : [...inst.windowIds, windowId],
          },
        },
        order: [...state.order, windowId],
        activeId: visible ? windowId : state.activeId,
        zCounter: baseZ,
        launcherOpen: visible ? false : state.launcherOpen,
      };
    });
  },

  closeWindow(windowOrInstanceId) {
    get().closeWindowOnly(windowOrInstanceId);
  },

  closeWindowOnly(windowId) {
    const current = get();
    const target = current.windows[windowId];
    if (!target) {
      // Fall back to closing all windows owned by an instanceId.
      const inst = current.instances[windowId];
      if (!inst) return { closedInstance: false, instanceId: null, closedWindowIds: [] };
      const closedIds = [...inst.windowIds];
      set((state) => {
        const windows = { ...state.windows };
        for (const id of closedIds) delete windows[id];
        const { [windowId]: _inst, ...instances } = state.instances;
        const order = state.order.filter((id) => !closedIds.includes(id));
        const activeId = state.activeId && closedIds.includes(state.activeId) ? topVisible(windows, order) : state.activeId;
        return { windows, instances, order, activeId };
      });
      return { closedInstance: true, instanceId: windowId, closedWindowIds: closedIds };
    }

    const inst = current.instances[target.instanceId];
    const remainingIds = inst ? inst.windowIds.filter((id) => id !== windowId) : [];
    const shouldCloseInstance = !inst || target.kind === "main" || remainingIds.length === 0;
    const closedIds = shouldCloseInstance && inst ? [...inst.windowIds] : [windowId];

    set((state) => {
      const windows = { ...state.windows };
      for (const id of closedIds) delete windows[id];
      const instances = { ...state.instances };
      if (shouldCloseInstance) {
        delete instances[target.instanceId];
      } else if (instances[target.instanceId]) {
        const curInst = instances[target.instanceId];
        const nextSchemas = { ...curInst.windowSchemas };
        delete nextSchemas[windowId];
        instances[target.instanceId] = {
          ...curInst,
          windowIds: remainingIds,
          windowSchemas: nextSchemas,
        };
      }
      const order = state.order.filter((id) => !closedIds.includes(id));
      const activeId = state.activeId && closedIds.includes(state.activeId) ? topVisible(windows, order) : state.activeId;
      return { windows, instances, order, activeId };
    });

    return { closedInstance: shouldCloseInstance, instanceId: target.instanceId, closedWindowIds: closedIds };
  },

  focusWindow(windowId) {
    set((state) => {
      const win = state.windows[windowId];
      if (!win) return state;
      // Avoid a store write (and a re-render of every window) when the user
      // simply clicks inside the already active window.
      if (state.activeId === windowId && !win.minimized && win.visible && !state.launcherOpen) return state;
      const baseZ = state.zCounter + 1;
      const z = nextZ(state.zCounter, win.alwaysOnTop);
      return {
        windows: { ...state.windows, [windowId]: { ...win, minimized: false, visible: true, z } },
        activeId: windowId,
        zCounter: baseZ,
        launcherOpen: false,
      };
    });
  },

  cycleFocusWindow(direction = 1) {
    const state = get();
    const candidates = state.order
      .map((id) => state.windows[id])
      // Opening order, not z: focusing raises z, so a z-sorted ring only ever swaps the top two windows.
      .filter((win): win is WindowRecord => Boolean(win && win.visible && !win.embedded));
    if (candidates.length === 0) return;
    if (candidates.length === 1) {
      get().focusWindow(candidates[0].windowId);
      return;
    }
    const idx = candidates.findIndex((win) => win.windowId === state.activeId);
    const nextIndex = idx < 0 ? 0 : (idx + direction + candidates.length) % candidates.length;
    get().focusWindow(candidates[nextIndex].windowId);
  },

  setWindowVisibility(windowId, visible) {
    set((state) => {
      const win = state.windows[windowId];
      if (!win || win.visible === visible) return state;
      if (visible && !win.embedded) {
        const z = nextZ(state.zCounter, win.alwaysOnTop);
        return {
          windows: { ...state.windows, [windowId]: { ...win, visible, minimized: false, z } },
          activeId: windowId,
          zCounter: state.zCounter + 1,
          launcherOpen: false,
        };
      }
      const windows = { ...state.windows, [windowId]: { ...win, visible, ...(visible ? { minimized: false } : {}) } };
      return { windows, activeId: state.activeId === windowId ? topVisible(windows, state.order) : state.activeId };
    });
  },

  setWindowAlwaysOnTop(windowId, alwaysOnTop) {
    set((state) => {
      const win = state.windows[windowId];
      if (!win || win.alwaysOnTop === alwaysOnTop) return state;
      const baseZ = state.zCounter + 1;
      const z = nextZ(state.zCounter, alwaysOnTop);
      return {
        windows: { ...state.windows, [windowId]: { ...win, alwaysOnTop, z } },
        zCounter: baseZ,
      };
    });
  },

  setWindowEmbedded(windowId, embedded) {
    set((state) => {
      const win = state.windows[windowId];
      if (!win || Boolean(win.embedded) === embedded) return state;
      const baseZ = state.zCounter + 1;
      const z = embedded ? win.z : nextZ(state.zCounter, win.alwaysOnTop);
      const nextWin: WindowRecord = { ...win, embedded, ...(embedded ? {} : { visible: true, minimized: false, z }) };
      const windows = { ...state.windows, [windowId]: nextWin };
      const activeId = embedded
        ? state.activeId === windowId ? topVisible(windows, state.order) : state.activeId
        : windowId;
      return { windows, activeId, ...(embedded ? {} : { zCounter: baseZ }) };
    });
  },

  minimizeWindow(instanceId) {
    set((state) => {
      const win = state.windows[instanceId];
      if (!win) return state;
      const windows = { ...state.windows, [instanceId]: { ...win, minimized: true } };
      return { windows, activeId: state.activeId === instanceId ? topVisible(windows, state.order) : state.activeId };
    });
  },

  restoreWindow(instanceId) {
    get().focusWindow(instanceId);
  },

  toggleMaximize(instanceId) {
    set((state) => {
      const win = state.windows[instanceId];
      if (!win) return state;
      return {
        windows: {
          ...state.windows,
          [instanceId]: { ...win, maximized: !win.maximized, minimized: false, z: nextZ(state.zCounter, win.alwaysOnTop) },
        },
        activeId: instanceId,
        zCounter: state.zCounter + 1,
      };
    });
  },

  snapWindow(instanceId, zone) {
    set((state) => {
      const win = state.windows[instanceId];
      if (!win) return state;
      const vw = typeof window === "undefined" ? 1280 : window.innerWidth;
      const vh = typeof window === "undefined" ? 800 : window.innerHeight;
      const usableHeight = Math.max(320, vh - 44);
      const manifest = state.apps[win.appId];
      const minW = manifest?.ui.minWidth ?? 320;
      const minH = manifest?.ui.minHeight ?? 240;

      let rect: WindowRect;
      if (zone === "left") {
        rect = { x: 8, y: 8, width: Math.max(minW, Math.floor((vw - 24) / 2)), height: Math.max(minH, usableHeight - 16) };
      } else if (zone === "right") {
        const width = Math.max(minW, Math.floor((vw - 24) / 2));
        rect = { x: Math.max(8, vw - width - 8), y: 8, width, height: Math.max(minH, usableHeight - 16) };
      } else {
        const width = Math.min(manifest?.ui.width ?? 760, vw - 48);
        const height = Math.min(manifest?.ui.height ?? 540, usableHeight - 24);
        rect = {
          x: Math.max(16, Math.round((vw - width) / 2)),
          y: Math.max(8, Math.round((usableHeight - height) / 2)),
          width: Math.max(minW, width),
          height: Math.max(minH, height),
        };
      }
      const z = nextZ(state.zCounter, win.alwaysOnTop);
      return {
        windows: {
          ...state.windows,
          [instanceId]: { ...win, maximized: false, minimized: false, z, rect, unclampedRect: undefined },
        },
        activeId: instanceId,
        zCounter: state.zCounter + 1,
      };
    });
  },

  clampWindowsToViewport() {
    if (typeof window === "undefined") return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const usableHeight = Math.max(260, vh - 44);
    set((state) => {
      let changed = false;
      const windows = { ...state.windows };
      for (const id of state.order) {
        const win = windows[id];
        if (!win || win.maximized) continue;
        const manifest = state.apps[win.appId];
        const minW = Math.min(manifest?.ui.minWidth ?? 320, vw - 16);
        const minH = Math.min(manifest?.ui.minHeight ?? 240, usableHeight - 8);
        const wanted = win.unclampedRect ?? win.rect;
        const width = Math.max(minW, Math.min(wanted.width, vw - 16));
        const height = Math.max(minH, Math.min(wanted.height, usableHeight - 8));
        const x = Math.max(-width + 120, Math.min(wanted.x, vw - 120));
        const y = Math.max(0, Math.min(wanted.y, Math.max(0, vh - 36)));
        if (x !== win.rect.x || y !== win.rect.y || width !== win.rect.width || height !== win.rect.height) {
          const fits =
            x === wanted.x && y === wanted.y && width === wanted.width && height === wanted.height;
          windows[id] = { ...win, rect: { x, y, width, height }, unclampedRect: fits ? undefined : wanted };
          changed = true;
        }
      }
      return changed ? { windows } : state;
    });
  },

  setRect(instanceId, rect) {
    set((state) => {
      const win = state.windows[instanceId];
      if (!win) return state;
      return { windows: { ...state.windows, [instanceId]: { ...win, rect, unclampedRect: undefined } } };
    });
  },

  setWindowMeta(instanceId, meta) {
    set((state) => {
      const win = state.windows[instanceId];
      if (!win) return state;
      const nextWin: WindowRecord = { ...win };
      if (meta.launchPath !== undefined) nextWin.launchPath = meta.launchPath;
      if (meta.title !== undefined) {
        if (meta.title === "") delete nextWin.title;
        else nextWin.title = meta.title;
      }
      if (meta.dirty !== undefined) nextWin.dirty = meta.dirty;
      return {
        windows: {
          ...state.windows,
          [instanceId]: nextWin,
        },
      };
    });
  },

  setActive(instanceId) {
    set({ activeId: instanceId });
  },

  setStatus(instanceId, status, error = null, exception = null) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst) return state;
      return {
        instances: {
          ...state.instances,
          [instanceId]: status === "booting"
            ? { ...inst, status, schema: null, error: null, exception: null, memoryBytes: 0, durationMs: 0 }
            : {
                ...inst,
                status,
                error: status === "error" ? error : null,
                exception: status === "error" ? exception : null,
              },
        },
      };
    });
  },

  setSchema(instanceId, schema) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst) return state;
      return {
        instances: {
          ...state.instances,
          [instanceId]: {
            ...inst,
            schema,
            windowSchemas: { ...inst.windowSchemas, [inst.mainWindowId]: schema },
            status: inst.status === "booting" ? "ready" : inst.status,
            error: null,
          },
        },
      };
    });
  },

  setWindowSchema(windowId, schema) {
    set((state) => {
      const win = state.windows[windowId];
      if (!win) return state;
      const inst = state.instances[win.instanceId];
      if (!inst) return state;
      const isMain = windowId === inst.mainWindowId;
      return {
        instances: {
          ...state.instances,
          [win.instanceId]: {
            ...inst,
            windowSchemas: { ...inst.windowSchemas, [windowId]: schema },
            ...(isMain ? { schema } : {}),
            status: inst.status === "booting" ? "ready" : inst.status,
            error: null,
          },
        },
      };
    });
  },

  setMetrics(instanceId, metrics) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst) return state;
      return {
        instances: { ...state.instances, [instanceId]: { ...inst, ...metrics } },
      };
    });
  },

  appendLog(instanceId, line) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst) return state;
      const logs = [...inst.logs, line].slice(-100);
      return { instances: { ...state.instances, [instanceId]: { ...inst, logs } } };
    });
  },

  setInstanceShortcuts(instanceId, shortcuts) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst) return state;
      return { instances: { ...state.instances, [instanceId]: { ...inst, shortcuts } } };
    });
  },

  markSync(instanceId, count) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst) return state;
      return {
        instances: {
          ...state.instances,
          [instanceId]: { ...inst, lastSyncAt: Date.now(), syncCount: inst.syncCount + count },
        },
      };
    });
  },

  setLauncherOpen(open) {
    set({ launcherOpen: open });
  },
}));
