export interface NotifyDevice {
  id: string;
  name: string;
  createdAt: string;
  lastAcceptedAt?: string | null;
  lastError?: string | null;
}

export interface NotifyConfig {
  publicKey: string;
  devices: NotifyDevice[];
  usedToday: number;
  dailyLimit: number;
}

export interface NotifyInboxItem {
  id: string;
  appId?: string | null;
  scriptName?: string | null;
  title: string;
  body: string;
  createdAt: string;
  readAt?: string | null;
}

/** The production worker precaches the whole app (about 13 MB) before it becomes active; phones need time. */
const SW_READY_TIMEOUT_MS = 180_000;

export type PushSupportState =
  | "supported"
  | "ios-needs-install"
  | "unsupported";

export class NotifyApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, rawError: string) {
    const colon = rawError.indexOf(":");
    const code = colon > 0 ? rawError.slice(0, colon).trim() : "";
    const message = colon > 0 ? rawError.slice(colon + 1).trim() : rawError.trim();
    super(message || "Không thể kết nối tới dịch vụ thông báo.");
    this.name = "NotifyApiError";
    this.status = status;
    this.code = code;
  }
}

export function isValidAppId(raw: unknown): raw is string {
  return typeof raw === "string" && /^[a-zA-Z0-9._-]{1,80}$/.test(raw);
}

export function isIosDevice(userAgent?: string): boolean {
  if (typeof userAgent !== "string") {
    if (typeof navigator === "undefined") return false;
    userAgent = navigator.userAgent;
  }
  return /iPhone|iPad|iPod/i.test(userAgent);
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    Boolean(nav.standalone) ||
    Boolean(window.matchMedia?.("(display-mode: standalone)").matches)
  );
}

export function checkPushSupport(): PushSupportState {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return "unsupported";
  }
  if (isIosDevice() && !isStandaloneDisplay()) {
    return "ios-needs-install";
  }
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    typeof Notification === "undefined"
  ) {
    return "unsupported";
  }
  return "supported";
}

export function deviceNameFromUserAgent(ua?: string): string {
  const source = ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  let browser = "Trình duyệt";
  if (/Edg\//i.test(source)) browser = "Edge";
  else if (/OPR\//i.test(source) || /Opera/i.test(source)) browser = "Opera";
  else if (/CriOS|Chrome\//i.test(source)) browser = "Chrome";
  else if (/FxiOS|Firefox\//i.test(source)) browser = "Firefox";
  else if (/Safari\//i.test(source)) browser = "Safari";

  let os = "";
  if (/iPhone/i.test(source)) os = "iPhone";
  else if (/iPad/i.test(source)) os = "iPad";
  else if (/Android/i.test(source)) os = "Android";
  else if (/Windows/i.test(source)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(source)) os = "macOS";
  else if (/Linux/i.test(source)) os = "Linux";

  return os ? `${browser} trên ${os}` : browser;
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64Url.trim().replace(/-/g, "+").replace(/_/g, "/");
  const paddingLength = (4 - (cleaned.length % 4)) % 4;
  const base64 = cleaned + "=".repeat(paddingLength);
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function arrayBufferToBase64Url(buffer: ArrayBuffer | ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function keysEqual(a: Uint8Array, b: ArrayBuffer | null | undefined): boolean {
  if (!b) return false;
  const view = new Uint8Array(b);
  if (a.length !== view.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== view[i]) return false;
  }
  return true;
}

async function notifyRequest<T>(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = init.method ?? "GET";
  const res = await fetch(`/api/scheduler/v1/notify/${path}`, {
    method,
    headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
    body: method === "POST" ? JSON.stringify(init.body ?? {}) : undefined,
    cache: "no-store",
    signal: init.signal,
  });

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const rawError =
      payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : `HTTP_${res.status}: Yêu cầu thất bại.`;
    throw new NotifyApiError(res.status, rawError);
  }

  return payload as T;
}

export async function getNotifyConfig(signal?: AbortSignal): Promise<NotifyConfig> {
  return notifyRequest<NotifyConfig>("config", { signal });
}

export async function getNotifyInbox(limit = 50, signal?: AbortSignal): Promise<{ items: NotifyInboxItem[] }> {
  const clamped = Math.max(1, Math.min(200, Math.trunc(limit)));
  return notifyRequest<{ items: NotifyInboxItem[] }>(`inbox?limit=${clamped}`, { signal });
}

export async function markNotifyRead(
  input: { ids?: string[]; all?: boolean },
  signal?: AbortSignal,
): Promise<{ ok: boolean }> {
  return notifyRequest<{ ok: boolean }>("read", { method: "POST", body: input, signal });
}

export async function clearNotifyInbox(signal?: AbortSignal): Promise<{ ok: boolean }> {
  return notifyRequest<{ ok: boolean }>("clear", { method: "POST", body: {}, signal });
}

export async function sendTestNotification(signal?: AbortSignal): Promise<{ queued: number }> {
  return notifyRequest<{ queued: number }>("test", { method: "POST", body: {}, signal });
}

export async function removeNotifyDevice(id: string, signal?: AbortSignal): Promise<{ ok: boolean }> {
  return notifyRequest<{ ok: boolean }>("unsubscribe", { method: "POST", body: { id }, signal });
}

export async function getOrRegisterPushSW(): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    throw new Error("Trình duyệt này không hỗ trợ thông báo đẩy.");
  }
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing?.active) return existing;

  if (!existing) {
    const swUrl = process.env.NODE_ENV === "production" ? "/sw.js" : "/push-sw.js";
    await navigator.serviceWorker.register(swUrl, { scope: "/" });
  }
  // pushManager.subscribe() fails until the worker is active, so wait for it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Trình duyệt chưa chuẩn bị xong. Hãy tải lại trang rồi thử lại.")),
          SW_READY_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg?.pushManager) return null;
  return reg.pushManager.getSubscription();
}

export async function subscribeThisDevice(serverPublicKey: string): Promise<{ device: NotifyDevice; subscription: PushSubscription }> {
  const support = checkPushSupport();
  if (support === "ios-needs-install") {
    throw new Error("Trên iPhone/iPad, hãy chọn Thêm vào Màn hình chính trước khi bật thông báo.");
  }
  if (support !== "supported") {
    throw new Error("Trình duyệt này không hỗ trợ thông báo đẩy.");
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Bạn đã chặn quyền thông báo trên trình duyệt.");
  }

  const reg = await getOrRegisterPushSW();
  const applicationServerKey = urlBase64ToUint8Array(serverPublicKey);

  let subscription = await reg.pushManager.getSubscription();
  if (subscription && !keysEqual(applicationServerKey, subscription.options.applicationServerKey)) {
    await subscription.unsubscribe().catch(() => false);
    subscription = null;
  }

  if (!subscription) {
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
  }

  const p256dhBuf = subscription.getKey("p256dh");
  const authBuf = subscription.getKey("auth");
  if (!p256dhBuf || !authBuf) {
    await subscription.unsubscribe().catch(() => false);
    throw new Error("Không lấy được khóa mã hóa từ trình duyệt.");
  }

  try {
    const res = await notifyRequest<{ device: NotifyDevice }>("subscribe", {
      method: "POST",
      body: {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: arrayBufferToBase64Url(p256dhBuf),
          auth: arrayBufferToBase64Url(authBuf),
        },
        name: deviceNameFromUserAgent(),
      },
    });
    return { device: res.device, subscription };
  } catch (err) {
    await subscription.unsubscribe().catch(() => false);
    throw err;
  }
}

export async function syncPushSubscriptionIfKeyChanged(serverPublicKey: string): Promise<boolean> {
  if (checkPushSupport() !== "supported" || Notification.permission !== "granted") {
    return false;
  }
  const existing = await getCurrentPushSubscription();
  if (!existing) return false;
  const serverKeyBytes = urlBase64ToUint8Array(serverPublicKey);
  if (keysEqual(serverKeyBytes, existing.options.applicationServerKey)) {
    return false;
  }
  await existing.unsubscribe().catch(() => false);
  await subscribeThisDevice(serverPublicKey);
  return true;
}

export async function unsubscribeThisDevice(options?: { signal?: AbortSignal }): Promise<void> {
  const subscription = await getCurrentPushSubscription().catch(() => null);
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  try {
    await subscription.unsubscribe();
  } catch {
    /* ignore local unsubscribe failure */
  }
  if (endpoint) {
    await notifyRequest<{ ok: boolean }>("unsubscribe", {
      method: "POST",
      body: { endpoint },
      signal: options?.signal,
    }).catch(() => undefined);
  }
}

export async function unsubscribeThisDeviceBestEffort(timeoutMs = 2000): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await unsubscribeThisDevice({ signal: controller.signal });
  } catch {
    /* best effort on sign out */
  } finally {
    clearTimeout(timer);
  }
}
