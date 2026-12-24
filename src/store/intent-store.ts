import { create } from "zustand";

export interface OpenIntent {
  token: string;
  callerInstanceId: string;
  requestId: string;
  callerAppId: string;
  callerName: string;
  action: string;
  data: string;
  handlerAppId?: string;
  handlerInstanceId?: string;
}

export interface IntentCandidate {
  appId: string;
  name: string;
  label: string;
}

export interface IntentChoosing {
  token: string;
  candidates: IntentCandidate[];
}

interface IntentStoreState {
  intents: Record<string, OpenIntent>;
  choosing: IntentChoosing | null;
  setIntent(intent: OpenIntent): void;
  removeIntent(token: string): void;
  setChoosing(choosing: IntentChoosing | null): void;
  reset(): void;
}

export const useIntentStore = create<IntentStoreState>()((set) => ({
  intents: {},
  choosing: null,
  setIntent(intent) {
    set((state) => ({ intents: { ...state.intents, [intent.token]: intent } }));
  },
  removeIntent(token) {
    set((state) => {
      if (!(token in state.intents)) return state;
      const next = { ...state.intents };
      delete next[token];
      return { intents: next };
    });
  },
  setChoosing(choosing) {
    set({ choosing });
  },
  reset() {
    set({ intents: {}, choosing: null });
  },
}));

export function useHandledIntent(instanceId: string): OpenIntent | undefined {
  return useIntentStore((state) => {
    for (const intent of Object.values(state.intents)) {
      if (intent.handlerInstanceId === instanceId) return intent;
    }
    return undefined;
  });
}
