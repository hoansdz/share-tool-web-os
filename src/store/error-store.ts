import { create } from "zustand";

export interface OsError {
  id: number;
  at: number;
  source: "runtime" | "window" | "promise" | "app" | "fs";
  message: string;
  detail?: string;
}

interface ErrorState {
  errors: OsError[];
  report(error: Omit<OsError, "id" | "at">): void;
  clear(): void;
}

let counter = 0;

const MAX_ERRORS = 50;

/** One ring buffer every subsystem reports into, shown by the Diagnostics app. */
export const useErrorStore = create<ErrorState>()((set) => ({
  errors: [],
  report(error) {
    set((state) => ({
      errors: [{ ...error, id: ++counter, at: Date.now() }, ...state.errors].slice(0, MAX_ERRORS),
    }));
  },
  clear() {
    set({ errors: [] });
  },
}));

/** Installed once by the shell: catches anything that escapes React. */
export function installErrorCapture(): () => void {
  if (typeof window === "undefined") return () => undefined;

  const onError = (event: ErrorEvent) => {
    useErrorStore.getState().report({
      source: "window",
      message: event.message || "Lỗi không xác định",
      detail: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
    });
  };

  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    useErrorStore.getState().report({
      source: "promise",
      message: reason instanceof Error ? reason.message : String(reason),
      detail: reason instanceof Error ? reason.stack : undefined,
    });
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
