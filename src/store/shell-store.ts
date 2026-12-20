import { create } from "zustand";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import type { UISchema } from "@/runtime/contracts/ui";

export type InstanceStatus = "booting" | "ready" | "error" | "terminated";

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowRecord {
  instanceId: string;
  appId: string;
  z: number;
  minimized: boolean;
  maximized: boolean;
  rect: WindowRect;
  createdAt: number;
  launchPath?: string;
  title?: string;
  dirty?: boolean;
}

export interface InstanceRecord {
  instanceId: string;
  appId: string;
  status: InstanceStatus;
  schema: UISchema | null;
  error: string | null;
  memoryBytes: number;
  durationMs: number;
  logs: string[];
  lastSyncAt: number;
  syncCount: number;
}

interface OpenWindowInput {
  instanceId: string;
  appId: string;
  rect: WindowRect;
  launchPath?: string;
  title?: string;
}

export type WindowSnapZone = "left" | "right" | "center";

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
  closeWindow(instanceId: string): void;
  focusWindow(instanceId: string): void;
  minimizeWindow(instanceId: string): void;
  restoreWindow(instanceId: string): void;
  toggleMaximize(instanceId: string): void;
  snapWindow(instanceId: string, zone: WindowSnapZone): void;
  clampWindowsToViewport(): void;
  setRect(instanceId: string, rect: WindowRect): void;
  setWindowMeta(instanceId: string, meta: { launchPath?: string; title?: string; dirty?: boolean }): void;
  setActive(instanceId: string | null): void;
  setStatus(instanceId: string, status: InstanceStatus, error?: string | null): void;
  setSchema(instanceId: string, schema: UISchema): void;
  setMetrics(instanceId: string, metrics: { memoryBytes: number; durationMs: number }): void;
  appendLog(instanceId: string, line: string): void;
  markSync(instanceId: string, count: number): void;
  setLauncherOpen(open: boolean): void;
}

function topVisible(windows: Record<string, WindowRecord>, order: readonly string[]): string | null {
  let best: WindowRecord | null = null;
  for (const id of order) {
    const win = windows[id];
    if (!win || win.minimized) continue;
    if (!best || win.z > best.z) best = win;
  }
  return best?.instanceId ?? null;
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

  openWindow({ instanceId, appId, rect, launchPath, title }) {
    set((state) => {
      if (state.windows[instanceId]) return state;
      const z = state.zCounter + 1;
      return {
        windows: {
          ...state.windows,
          [instanceId]: {
            instanceId,
            appId,
            z,
            minimized: false,
            maximized: false,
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
            schema: null,
            error: null,
            memoryBytes: 0,
            durationMs: 0,
            logs: [],
            lastSyncAt: 0,
            syncCount: 0,
          },
        },
        order: [...state.order, instanceId],
        activeId: instanceId,
        zCounter: z,
        launcherOpen: false,
      };
    });
  },

  closeWindow(instanceId) {
    set((state) => {
      const { [instanceId]: _win, ...windows } = state.windows;
      const { [instanceId]: _inst, ...instances } = state.instances;
      const order = state.order.filter((id) => id !== instanceId);
      return {
        windows,
        instances,
        order,
        activeId: state.activeId === instanceId ? topVisible(windows, order) : state.activeId,
      };
    });
  },

  focusWindow(instanceId) {
    set((state) => {
      const win = state.windows[instanceId];
      if (!win) return state;
      // Avoid a store write (and a re-render of every window) when the user
      // simply clicks inside the already active window.
      if (state.activeId === instanceId && !win.minimized && !state.launcherOpen) return state;
      const z = state.zCounter + 1;
      return {
        windows: { ...state.windows, [instanceId]: { ...win, minimized: false, z } },
        activeId: instanceId,
        zCounter: z,
        launcherOpen: false,
      };
    });
  },

  minimizeWindow(instanceId) {
    set((state) => {
      const win = state.windows[instanceId];
      if (!win) return state;
      const windows = { ...state.windows, [instanceId]: { ...win, minimized: true } };
      return { windows, activeId: topVisible(windows, state.order) };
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
        windows: { ...state.windows, [instanceId]: { ...win, maximized: !win.maximized, minimized: false } },
        activeId: instanceId,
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
      const z = state.zCounter + 1;
      return {
        windows: {
          ...state.windows,
          [instanceId]: { ...win, maximized: false, minimized: false, z, rect },
        },
        activeId: instanceId,
        zCounter: z,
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
        const width = Math.max(minW, Math.min(win.rect.width, vw - 16));
        const height = Math.max(minH, Math.min(win.rect.height, usableHeight - 8));
        const x = Math.max(-width + 120, Math.min(win.rect.x, vw - 120));
        const y = Math.max(0, Math.min(win.rect.y, Math.max(0, vh - 36)));
        if (x !== win.rect.x || y !== win.rect.y || width !== win.rect.width || height !== win.rect.height) {
          windows[id] = { ...win, rect: { x, y, width, height } };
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
      return { windows: { ...state.windows, [instanceId]: { ...win, rect } } };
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

  setStatus(instanceId, status, error = null) {
    set((state) => {
      const inst = state.instances[instanceId];
      if (!inst) return state;
      return {
        instances: {
          ...state.instances,
          [instanceId]: status === "booting"
            ? { ...inst, status, schema: null, error: null, memoryBytes: 0, durationMs: 0 }
            : { ...inst, status, error: status === "error" ? error : inst.error },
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
          [instanceId]: { ...inst, schema, status: inst.status === "booting" ? "ready" : inst.status, error: null },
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
