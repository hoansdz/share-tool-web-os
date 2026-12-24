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
  timeoutMs?: number;
  /** Told right before and right after the wait, so the shell does not count it as app code hanging. */
  onWait?: OnNetworkWait;
}

/** Blocking JSON request for host calls the VM makes synchronously. Worker only: `Window` forbids the timeout. */
export function syncRequest(
  method: "GET" | "POST" | "DELETE",
  url: string,
  { service, body, timeoutMs = REQUEST_TIMEOUT_MS, onWait }: SyncRequestOptions,
): SyncResponse {
  if (typeof XMLHttpRequest === "undefined") {
    throw new Error("STORAGE_UNAVAILABLE: Môi trường thực thi không hỗ trợ XMLHttpRequest đồng bộ.");
  }
  const xhr = new XMLHttpRequest();
  xhr.open(method, url, false);
  xhr.timeout = timeoutMs;
  xhr.setRequestHeader("Accept", "application/json");
  if (body !== undefined) xhr.setRequestHeader("Content-Type", "application/json");

  onWait?.(true);
  try {
    xhr.send(body !== undefined ? JSON.stringify(body) : null);
  } catch (err) {
    if ((err as { name?: string } | null)?.name === "TimeoutError") {
      throw new Error(`REQUEST_TIMEOUT: ${service} phản hồi quá chậm.`);
    }
    throw new Error(
      `STORAGE_UNAVAILABLE: Không thể kết nối tới ${service} (${err instanceof Error ? err.message : String(err)}).`,
    );
  } finally {
    onWait?.(false);
  }

  if (xhr.status === 0) throw new Error(`STORAGE_UNAVAILABLE: Mất kết nối tới ${service}.`);
  if (xhr.status === 504) throw new Error(`REQUEST_TIMEOUT: ${service} phản hồi quá chậm.`);

  const text = xhr.responseText ?? "";
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text, data };
}
