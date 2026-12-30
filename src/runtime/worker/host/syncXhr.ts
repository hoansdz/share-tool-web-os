/** One request may block the app this long before it fails with `REQUEST_TIMEOUT`. */
const REQUEST_TIMEOUT_MS = 30_000;

export type OnNetworkWait = (waiting: boolean) => void;

export interface SyncResponse {
  ok: boolean;
  status: number;
  text: string;
  data: unknown;
}

export interface SyncRequestOptions {
  /** Shown in error messages, e.g. "Cloud Storage". */
  service: string;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Limit for the `*Async` form, which does not block the app. Defaults to `timeoutMs`. */
  deferredTimeoutMs?: number;
  /** Told right before and right after the wait, so the shell does not count it as app code hanging. */
  onWait?: OnNetworkWait;
}

interface Recorder {
  answers: Map<string, SyncResponse | Error>;
  memo: Map<string, unknown>;
  missing: PreparedRequest | null;
}

interface PreparedRequest {
  key: string;
  method: string;
  url: string;
  service: string;
  body?: string;
  headers?: Record<string, string>;
  timeoutMs: number;
}

let onFailure: ((service: string, method: string, status: number) => void) | null = null;

/** Told about each request that failed on the way or in the service. One worker runs one app, so one listener is enough. */
export function setRequestFailureListener(listener: typeof onFailure): void {
  onFailure = listener;
}

/** 404 and 409 are normal answers: a file that is not there yet, or a newer version of it. */
function reportFailure({ service, method }: { service: string; method: string }, status: number): void {
  if (status === 0 || (status >= 400 && status !== 404 && status !== 409)) onFailure?.(service, method, status);
}

/** Set only while `runDeferred` runs a host call; never across an `await`. */
let recorder: Recorder | null = null;

const timeoutError = (service: string) => new Error(`REQUEST_TIMEOUT: ${service} phản hồi quá chậm.`);
const connectError = (service: string, err: unknown) =>
  new Error(`STORAGE_UNAVAILABLE: Không thể kết nối tới ${service} (${err instanceof Error ? err.message : String(err)}).`);

function toResponse(service: string, status: number, text: string): SyncResponse {
  if (status === 0) throw new Error(`STORAGE_UNAVAILABLE: Mất kết nối tới ${service}.`);
  if (status === 504) throw timeoutError(service);
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { ok: status >= 200 && status < 300, status, text, data };
}

/**
 * Run a host call written with `syncRequest` without blocking. The call stops at its first request
 * that has no answer yet, that request is sent with `fetch`, and the call runs again with the answer.
 * So one implementation serves both forms, but a call must not change shared state before its last
 * request in a way that alters the requests it makes; wrap such lookups in `lookupOnce`.
 */
export async function runDeferred<T>(call: () => T, signal: AbortSignal): Promise<T> {
  const own: Recorder = { answers: new Map(), memo: new Map(), missing: null };
  for (;;) {
    signal.throwIfAborted();
    own.missing = null;
    let outcome: { value: T } | { error: unknown };
    recorder = own;
    try {
      outcome = { value: call() };
    } catch (error) {
      outcome = { error };
    } finally {
      recorder = null;
    }
    // Checked before the outcome: a bridge may catch or rename the error that stopped it.
    const missing = own.missing as PreparedRequest | null;
    if (!missing) {
      if ("error" in outcome) throw outcome.error;
      return outcome.value;
    }
    own.answers.set(missing.key, await send(missing, signal));
  }
}

/** Keep the result of `lookup` for the whole host call, also when `runDeferred` runs it again. */
export function lookupOnce<T>(key: string, lookup: () => T): T {
  const memo = recorder?.memo;
  if (!memo) return lookup();
  if (!memo.has(key)) memo.set(key, lookup());
  return memo.get(key) as T;
}

async function send(request: PreparedRequest, signal: AbortSignal): Promise<SyncResponse | Error> {
  const timeout = AbortSignal.timeout(request.timeoutMs);
  try {
    const res = await fetch(request.url, {
      method: request.method,
      headers: {
        Accept: "application/json",
        ...(request.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(request.headers ?? {}),
      },
      body: request.body,
      signal: AbortSignal.any([signal, timeout]),
    });
    const text = await res.text();
    reportFailure(request, res.status);
    return toResponse(request.service, res.status, text);
  } catch (err) {
    signal.throwIfAborted();
    if (timeout.aborted) {
      reportFailure(request, 504);
      return timeoutError(request.service);
    }
    if (err instanceof Error && /^(REQUEST_TIMEOUT|STORAGE_UNAVAILABLE):/.test(err.message)) return err;
    reportFailure(request, 0);
    return connectError(request.service, err);
  }
}

/** Blocking JSON request for host calls the VM makes synchronously. Worker only: `Window` forbids the timeout. */
export function syncRequest(
  method: "GET" | "POST" | "DELETE",
  url: string,
  { service, body, headers, timeoutMs = REQUEST_TIMEOUT_MS, deferredTimeoutMs = timeoutMs, onWait }: SyncRequestOptions,
): SyncResponse {
  if (recorder) {
    const json = body !== undefined ? JSON.stringify(body) : undefined;
    const headerEntries = headers ? Object.entries(headers).sort(([a], [b]) => a.localeCompare(b)) : [];
    const headerKey = headerEntries.length > 0 ? `\n${JSON.stringify(headerEntries)}` : "";
    const key = `${method} ${url}\n${json ?? ""}${headerKey}`;
    const answer = recorder.answers.get(key);
    if (answer instanceof Error) throw answer;
    if (answer) return answer;
    recorder.missing ??= { key, method, url, service, body: json, headers, timeoutMs: deferredTimeoutMs };
    throw new Error("REQUEST_PENDING");
  }
  if (typeof XMLHttpRequest === "undefined") {
    throw new Error("STORAGE_UNAVAILABLE: Môi trường thực thi không hỗ trợ XMLHttpRequest đồng bộ.");
  }
  const xhr = new XMLHttpRequest();
  xhr.open(method, url, false);
  xhr.timeout = timeoutMs;
  xhr.setRequestHeader("Accept", "application/json");
  if (body !== undefined) xhr.setRequestHeader("Content-Type", "application/json");
  if (headers) {
    for (const [name, value] of Object.entries(headers)) {
      xhr.setRequestHeader(name, value);
    }
  }

  onWait?.(true);
  try {
    xhr.send(body !== undefined ? JSON.stringify(body) : null);
  } catch (err) {
    const timedOut = (err as { name?: string } | null)?.name === "TimeoutError";
    reportFailure({ service, method }, timedOut ? 504 : 0);
    if (timedOut) {
      throw timeoutError(service);
    }
    throw connectError(service, err);
  } finally {
    onWait?.(false);
  }

  reportFailure({ service, method }, xhr.status);
  return toResponse(service, xhr.status, xhr.responseText ?? "");
}
