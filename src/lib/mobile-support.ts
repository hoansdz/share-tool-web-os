export const MOBILE_MAX_WIDTH = 767;
export const MOBILE_MEDIA_QUERY = `(max-width: ${MOBILE_MAX_WIDTH}px)`;

export interface MobileSupportLike {
  name?: string;
  supportsMobile?: boolean;
}

/** Chỉ coi là hỗ trợ điện thoại khi manifest khai báo rõ ràng `supportsMobile: true`. */
export function manifestSupportsMobile(manifest: MobileSupportLike | null | undefined): boolean {
  return manifest?.supportsMobile === true;
}

export function isMobileViewport(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function") {
    return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
  }
  return window.innerWidth > 0 && window.innerWidth <= MOBILE_MAX_WIDTH;
}

export function mobileUnsupportedMessage(name: string): string {
  return `Ứng dụng ${name} không hỗ trợ điện thoại.`;
}

/**
 * Trả về thông báo lỗi tiếng Việt nếu đang ở màn hình điện thoại mà app không
 * khai báo hỗ trợ; ngược lại trả về null để cho phép mở.
 */
export function checkMobileSupport(
  manifest: MobileSupportLike | null | undefined,
  mobile: boolean = isMobileViewport(),
): string | null {
  if (!mobile) return null;
  if (manifestSupportsMobile(manifest)) return null;
  return mobileUnsupportedMessage(manifest?.name?.trim() || "này");
}
