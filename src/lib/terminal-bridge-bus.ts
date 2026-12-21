import { randomUUID } from "node:crypto";

export interface BridgeRequest {
  id: string;
  command: string;
  args: string[];
  cwd?: string;
  createdAt: number;
}

export interface BridgeResponse {
  ok: boolean;
  result?: unknown;
  error?: string;
}

type Subscriber = (req: BridgeRequest) => void;

interface PendingEntry {
  resolve(res: BridgeResponse): void;
  timer: ReturnType<typeof setTimeout>;
}

const subscribers = new Set<Subscriber>();
const pending = new Map<string, PendingEntry>();

/** Register a connected WebOS Desktop browser session to receive CLI bridge commands. */
export function subscribeBridge(fn: Subscriber): () => void {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}

export function hasBridgeSubscribers(): boolean {
  return subscribers.size > 0;
}

/** Dispatch a CLI command to connected desktop session(s) and await its response. */
export function dispatchBridgeCommand(
  command: string,
  args: string[],
  cwd?: string,
  timeoutMs = 8000,
): Promise<BridgeResponse> {
  if (subscribers.size === 0) {
    return Promise.resolve({
      ok: false,
      error: `Không có phiên WebOS Desktop đang kết nối để thực thi 'webos ${command}'.`,
    });
  }

  const id = randomUUID();
  const req: BridgeRequest = {
    id,
    command,
    args,
    cwd,
    createdAt: Date.now(),
  };

  return new Promise<BridgeResponse>((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({
        ok: false,
        error: `Hết thời gian chờ phản hồi từ WebOS Desktop cho lệnh 'webos ${command}'.`,
      });
    }, timeoutMs);

    pending.set(id, { resolve, timer });
    for (const sub of subscribers) {
      try {
        sub(req);
      } catch {
        // Ignore stale subscribers; cleanup runs on stream close.
      }
    }
  });
}

/** Complete a pending CLI bridge command with the result returned by the desktop client. */
export function resolveBridgeCommand(id: string, response: BridgeResponse): boolean {
  const entry = pending.get(id);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pending.delete(id);
  entry.resolve(response);
  return true;
}
