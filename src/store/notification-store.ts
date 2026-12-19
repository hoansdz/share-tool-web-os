import { create } from "zustand";
import type { NotifyLevel } from "@/runtime/contracts/host-api";

export interface NotificationItem {
  id: string;
  source: string;
  system: boolean;
  level: NotifyLevel;
  message: string;
  createdAt: number;
  read: boolean;
}

interface NotificationState {
  items: NotificationItem[];
  push(entry: Omit<NotificationItem, "id" | "createdAt" | "read">): void;
  markAllRead(): void;
  clear(): void;
}

let counter = 0;

export const useNotificationStore = create<NotificationState>()((set) => ({
  items: [],

  push(entry) {
    const item: NotificationItem = {
      ...entry,
      id: `ntf-${++counter}`,
      createdAt: Date.now(),
      read: false,
    };
    set((state) => ({
      items: [item, ...state.items].slice(0, 40),
    }));
  },

  markAllRead() {
    set((state) => ({
      items: state.items.map((item) => (item.read ? item : { ...item, read: true })),
    }));
  },

  clear() {
    set({ items: [] });
  },
}));
