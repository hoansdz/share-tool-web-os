import type { HostAsync, HostAsyncCall, HostAsyncResult } from "../../contracts/host-api";
import { runDeferred } from "./syncXhr";

/** Calls `run` with the request id while the result is current, or not at all when the call was replaced. */
export type AsyncDelivery = (run: (id: string) => Promise<void>) => Promise<void>;

interface Operation {
  request: HostAsyncCall;
  abort: AbortController;
  /** The app no longer wants the answer. */
  dropped: boolean;
}

const MAX_PENDING = 32;
const MAX_ID_LENGTH = 200;
/** Must stay below the shell's limit for a worker that is saving. */
const SHUTDOWN_WAIT_MS = 10_000;
const NO_RESULT: HostAsyncResult = { ok: false, text: "", error: "", code: "" };

function failure(error: unknown): HostAsyncResult {
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, text: "", error: message, code: /^([A-Z][A-Z0-9_]*):/.exec(message)?.[1] ?? "" };
}

/**
 * Network calls that run while the app stays usable. A read or AI call is replaced by a newer one
 * with the same id, so an old answer never overwrites a newer question. A write always runs and
 * always reports: dropping it would hide lost data.
 */
export class AsyncRequests implements HostAsync {
  // Not a parameter property: the MCP worker runs these files with Node's type stripping.
  private readonly notify: (deliver: AsyncDelivery) => void;
  private readonly operations = new Set<Operation>();
  /** Last write of each service; later calls to that service start after it. */
  private readonly lastWrite = new Map<string, { operation: Operation; done: Promise<void> }>();
  private result = NO_RESULT;
  private closing = false;

  constructor(notify: (deliver: AsyncDelivery) => void) {
    this.notify = notify;
  }

  start(request: HostAsyncCall): void {
    if (!request.id || request.id.length > MAX_ID_LENGTH) {
      throw new Error(`INVALID_ARGUMENT: Mã yêu cầu phải dài 1–${MAX_ID_LENGTH} ký tự.`);
    }
    const last = this.lastWrite.get(request.service)?.operation;
    for (const operation of [...this.operations]) {
      const { id, key, write } = operation.request;
      if (operation.dropped || id !== request.id) continue;
      if (key === request.key && (!write || operation === last)) return;
      if (!write) this.drop(operation);
    }

    const operation: Operation = { request, abort: new AbortController(), dropped: false };
    const full = this.operations.size >= MAX_PENDING;
    this.operations.add(operation);
    if (full) {
      setTimeout(() => this.finish(operation, failure(`TOO_MANY_REQUESTS: Chỉ được chạy ${MAX_PENDING} lệnh cùng lúc.`)));
      return;
    }

    const before = request.service === "ai" ? undefined : this.lastWrite.get(request.service)?.done;
    const done = this.run(operation, before);
    if (request.write) this.lastWrite.set(request.service, { operation, done });
  }

  isPending(id: string): boolean {
    for (const operation of this.operations) if (!operation.dropped && operation.request.id === id) return true;
    return false;
  }

  /** A write that already started still finishes; only its result is dropped. */
  cancel(id: string): void {
    for (const operation of [...this.operations]) if (operation.request.id === id) this.drop(operation);
  }

  current(): HostAsyncResult {
    return this.result;
  }

  /** Give up on reads and let writes finish, for as long as the shell allows. */
  async shutdown(): Promise<void> {
    this.closing = true;
    for (const operation of this.operations) if (!operation.request.write) this.drop(operation);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SHUTDOWN_WAIT_MS);
    });
    await Promise.race([Promise.all([...this.lastWrite.values()].map((write) => write.done)), limit]);
    clearTimeout(timer);
  }

  private drop(operation: Operation): void {
    operation.dropped = true;
    if (operation.request.write) return;
    operation.abort.abort();
    this.operations.delete(operation);
  }

  private async run(operation: Operation, before?: Promise<void>): Promise<void> {
    // A new task, so a call that fails at once cannot keep the worker busy by starting another.
    await new Promise((resolve) => setTimeout(resolve));
    await before;
    let result: HostAsyncResult;
    try {
      const value = await runDeferred(operation.request.call, operation.abort.signal);
      result = { ok: true, text: String(value ?? ""), error: "", code: "" };
    } catch (error) {
      result = failure(error);
    }
    this.finish(operation, result);
  }

  private finish(operation: Operation, result: HostAsyncResult): void {
    if (operation.dropped || this.closing) {
      this.operations.delete(operation);
      return;
    }
    this.notify(async (run) => {
      // It may have been replaced or cancelled while the app was handling other events.
      const wanted = !operation.dropped;
      this.operations.delete(operation);
      if (!wanted) return;
      this.result = result;
      try {
        await run(operation.request.id);
      } finally {
        this.result = NO_RESULT;
      }
    });
  }
}
