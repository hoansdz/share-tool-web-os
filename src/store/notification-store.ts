import { create } from "zustand";
import {
  NotifyApiError,
  clearNotifyInbox,
  getNotifyInbox,
  isValidAppId,
  markNotifyRead,
  type NotifyInboxItem,
} from "@/lib/push";
import type { NotifyLevel } from "@/runtime/contracts/host-api";

export interface NotificationItem {
  id: string;
  serverId?: string;
  source: string;
  title?: string;
  appId?: string;
  system: boolean;
  level: NotifyLevel;
  message: string;
  createdAt: number;
  read: boolean;
}

const MAX_ITEMS = 200;
const FOCUS_THROTTLE_MS = 60_000;
const SILENT_STOP_STATUSES = new Set([401, 403, 404, 503]);

interface NotificationState {
  items: NotificationItem[];
  serverStopped: boolean;
  lastServerSyncAt: number;
  push(entry: Omit<NotificationItem, "id" | "createdAt" | "read">): void;
  mergeServerItems(serverItems: NotifyInboxItem[]): void;
  syncFromServer(options?: { force?: boolean }): Promise<void>;
  markAllRead(): void;
  markItemRead(id: string): void;
  clear(): void;
  resetServerSync(): void;
}

let counter = 0;

function toLocalItem(entry: NotifyInboxItem): NotificationItem {
  const parsedTime = Date.parse(entry.createdAt);
  const appId = isValidAppId(entry.appId) ? entry.appId : undefined;
  return {
    id: `srv-${entry.id}`,
    serverId: entry.id,
    source: appId || entry.scriptName || "Scheduler",
    title: entry.title,
    ...(appId ? { appId } : {}),
    system: true,
    level: "info",
    message: entry.body,
    createdAt: Number.isFinite(parsedTime) ? parsedTime : Date.now(),
    read: Boolean(entry.readAt),
  };
}

export const useNotificationStore = create<NotificationState>()((set, get) => ({
  items: [],
  serverStopped: false,
  lastServerSyncAt: 0,

  push(entry) {
    const item: NotificationItem = {
      ...entry,
      id: `ntf-${++counter}`,
      createdAt: Date.now(),
      read: false,
    };
    set((state) => ({
      items: [item, ...state.items].slice(0, MAX_ITEMS),
    }));
  },

  mergeServerItems(serverItems) {
    if (!Array.isArray(serverItems) || serverItems.length === 0) return;
    set((state) => {
      const byServerId = new Map<string, NotificationItem>();
      const localOnly: NotificationItem[] = [];
      for (const existing of state.items) {
        if (existing.serverId) {
          byServerId.set(existing.serverId, existing);
        } else {
          localOnly.push(existing);
        }
      }
      for (const raw of serverItems) {
        if (!raw || typeof raw.id !== "string" || !raw.id) continue;
        const incoming = toLocalItem(raw);
        const prev = byServerId.get(raw.id);
        byServerId.set(raw.id, prev ? { ...incoming, read: prev.read || incoming.read } : incoming);
      }
      const merged = [...localOnly, ...byServerId.values()];
      merged.sort((a, b) => b.createdAt - a.createdAt);
      return { items: merged.slice(0, MAX_ITEMS) };
    });
  },

  async syncFromServer(options) {
    const state = get();
    if (state.serverStopped) return;
    const now = Date.now();
    if (!options?.force && state.lastServerSyncAt > 0 && now - state.lastServerSyncAt < FOCUS_THROTTLE_MS) {
      return;
    }
    set({ lastServerSyncAt: now });
    try {
      const res = await getNotifyInbox(50);
      if (Array.isArray(res?.items)) {
        get().mergeServerItems(res.items);
      }
    } catch (err) {
      if (err instanceof NotifyApiError && SILENT_STOP_STATUSES.has(err.status)) {
        set({ serverStopped: true });
      }
    }
  },

  markAllRead() {
    const hasUnreadServer = get().items.some((item) => item.serverId && !item.read);
    set((state) => ({
      items: state.items.map((item) => (item.read ? item : { ...item, read: true })),
    }));
    if (hasUnreadServer && !get().serverStopped) {
      void markNotifyRead({ all: true }).catch(() => undefined);
    }
  },

  markItemRead(id) {
    const target = get().items.find((item) => item.id === id);
    if (!target || target.read) return;
    set((state) => ({
      items: state.items.map((item) => (item.id === id ? { ...item, read: true } : item)),
    }));
    if (target.serverId && !get().serverStopped) {
      void markNotifyRead({ ids: [target.serverId] }).catch(() => undefined);
    }
  },

  clear() {
    const hasServer = get().items.some((item) => Boolean(item.serverId));
    set({ items: [] });
    if (hasServer && !get().serverStopped) {
      void clearNotifyInbox().catch(() => undefined);
    }
  },

  resetServerSync() {
    set({ serverStopped: false, lastServerSyncAt: 0 });
  },
}));
