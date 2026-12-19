import { create } from "zustand";
import type { HostDialogRequest } from "@/runtime/contracts/host-api";
import type { ToolManifest } from "@/runtime/contracts/manifest";

export interface ActiveSystemDialog extends HostDialogRequest {
  instanceId: string;
  appId: string;
  appName: string;
  fsPermission?: ToolManifest["permissions"]["fs"];
  onResolve?: (value: string) => void;
}

interface SystemDialogState {
  queue: ActiveSystemDialog[];
  enqueue(dialog: ActiveSystemDialog): void;
  dismiss(instanceId: string, requestId: string): void;
  clearForInstance(instanceId: string): void;
}

export const useSystemDialogStore = create<SystemDialogState>()((set) => ({
  queue: [],

  enqueue(dialog) {
    set((state) => {
      const exists = state.queue.some(
        (item) => item.instanceId === dialog.instanceId && item.requestId === dialog.requestId,
      );
      if (exists) return state;
      return { queue: [...state.queue, dialog] };
    });
  },

  dismiss(instanceId, requestId) {
    set((state) => ({
      queue: state.queue.filter(
        (item) => !(item.instanceId === instanceId && item.requestId === requestId),
      ),
    }));
  },

  clearForInstance(instanceId) {
    set((state) => {
      if (!state.queue.some((item) => item.instanceId === instanceId)) return state;
      return { queue: state.queue.filter((item) => item.instanceId !== instanceId) };
    });
  },
}));
