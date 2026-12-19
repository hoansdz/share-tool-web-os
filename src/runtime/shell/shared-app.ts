const SHARED_APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

export function isValidSharedAppId(appId: string): boolean {
  return SHARED_APP_ID_RE.test(appId);
}

export function assertValidSharedAppId(appId: string): string {
  const clean = appId.trim();
  if (!isValidSharedAppId(clean)) {
    throw new Error("Mã ứng dụng chia sẻ không hợp lệ.");
  }
  return clean;
}

/** Đường dẫn chế độ ứng dụng chia sẻ độc lập (không có chrome của OS). */
export function buildSharedAppPath(appId: string): string {
  return `/share/${encodeURIComponent(assertValidSharedAppId(appId))}`;
}

export function buildSharedAppUrl(appId: string, origin?: string): string {
  const base =
    origin ??
    (typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost:3000");
  return `${base.replace(/\/+$/, "")}${buildSharedAppPath(appId)}`;
}

export function buildSharedQueryPath(appId: string): string {
  return `/?shared=${encodeURIComponent(assertValidSharedAppId(appId))}`;
}

export function parseSharedAppId(raw: string | string[] | null | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return isValidSharedAppId(clean) ? clean : null;
}

/** Sao chép liên kết chia sẻ; ném lỗi tiếng Việt nếu trình duyệt từ chối. */
export async function copySharedAppLink(appId: string): Promise<string> {
  const url = buildSharedAppUrl(appId);
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(url);
    return url;
  }
  if (typeof document !== "undefined") {
    const area = document.createElement("textarea");
    area.value = url;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      const ok = document.execCommand("copy");
      if (ok) return url;
    } finally {
      document.body.removeChild(area);
    }
  }
  throw new Error("Trình duyệt không cho phép sao chép liên kết chia sẻ.");
}

// Keep private file paths out of the URL and referrer. Only this tab can
// resolve the short-lived launch request, and only for the original account.
export function navigateToMobileApp(appId: string, userId: string, filePath?: string) {
  const path = buildSharedAppPath(appId);
  if (!filePath) {
    window.location.assign(path);
    return;
  }
  const id = crypto.randomUUID();
  sessionStorage.setItem("webos:launch:" + id, JSON.stringify({ appId, userId, filePath }));
  window.location.assign(path + "#launch=" + id);
}

export function takeMobileFile(appId: string, userId: string): string | undefined {
  const id = /^#launch=([a-f0-9-]{36})$/.exec(window.location.hash)?.[1];
  if (!id) return;
  const key = "webos:launch:" + id;
  const raw = sessionStorage.getItem(key);
  if (!raw) return;
  sessionStorage.removeItem(key);
  const request = JSON.parse(raw);
  if (request?.userId === userId && request.appId === appId && typeof request.filePath === "string") {
    return request.filePath;
  }
}
