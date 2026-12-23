export interface SchedulerStreamEvent {
  type: "task" | "run" | "log" | "progress" | "output" | "error";
  taskId?: string;
  runId?: string;
  payload?: unknown;
}

export interface SubscribeSchedulerEventsOptions {
  /** Base URL of the Next.js gateway, defaults to `/api/scheduler`. */
  baseUrl?: string;
  /** Invoked whenever a realtime event arrives over SSE. */
  onEvent: (event: SchedulerStreamEvent) => void;
  /** Invoked as a fallback poll when SSE disconnects or is unavailable. */
  onPollFallback?: () => void | Promise<void>;
  /** Polling fallback interval in milliseconds (default: 5000). */
  pollIntervalMs?: number;
}

/**
 * Connects to the Scheduler SSE stream (`/api/scheduler/v1/events`) with automatic
 * polling fallback. Calling the returned cleanup function closes the EventSource
 * and stops the fallback timer cleanly.
 */
export function subscribeSchedulerEvents(options: SubscribeSchedulerEventsOptions): () => void {
  const baseUrl = (options.baseUrl ?? "/api/scheduler").replace(/\/+$/, "");
  const pollMs = Math.max(1500, options.pollIntervalMs ?? 5000);

  let disposed = false;
  let source: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const stopPolling = () => {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startPolling = () => {
    if (disposed || !options.onPollFallback || pollTimer !== null) return;
    pollTimer = setInterval(() => {
      if (!disposed) void options.onPollFallback?.();
    }, pollMs);
  };

  const handleEvent = (evType: SchedulerStreamEvent["type"]) => (ev: MessageEvent<string>) => {
    if (disposed) return;
    let parsed: SchedulerStreamEvent;
    try {
      parsed = JSON.parse(ev.data) as SchedulerStreamEvent;
    } catch {
      return; // malformed frame, or a connection error, which carries no data
    }
    options.onEvent({ ...parsed, type: evType });
  };

  if (typeof EventSource !== "undefined") {
    try {
      source = new EventSource(`${baseUrl}/v1/events`);
      let dropped = false;
      source.onopen = () => {
        stopPolling();
        // Events sent while the stream was down are not replayed.
        if (dropped && !disposed) void options.onPollFallback?.();
        dropped = false;
      };
      source.onerror = (ev) => {
        // An "error" event sent by the server lands here too; the stream is still up.
        if (typeof (ev as MessageEvent).data === "string") return;
        dropped = true;
        startPolling();
      };
      for (const t of ["task", "run", "log", "progress", "output", "error"] as const) {
        source.addEventListener(t, handleEvent(t) as EventListener);
      }
    } catch {
      startPolling();
    }
  } else {
    startPolling();
  }

  return () => {
    disposed = true;
    stopPolling();
    source?.close();
    source = null;
  };
}
