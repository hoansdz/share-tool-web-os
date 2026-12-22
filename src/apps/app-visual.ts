import { STORE_APPS } from "@/apps/native/store/catalog";
import { getDescriptor, isAppIcon, type AppIcon } from "@/apps/registry";
import type { ToolManifest } from "@/runtime/contracts/manifest";

export interface AppVisual {
  icon: AppIcon;
  accent: string;
}

/**
 * Nguồn duy nhất cho biểu tượng và màu của một ứng dụng. Desktop, thanh tác vụ,
 * launcher, thanh tiêu đề, điện thoại và Kho đều gọi hàm này để cùng một app
 * luôn có cùng một biểu tượng.
 *
 * Thứ tự: app hệ thống → danh mục Kho → `icon` trong manifest → mặc định theo engine.
 */
export function resolveAppVisual(
  appId: string,
  manifest?: Pick<ToolManifest, "icon" | "engine">,
): AppVisual {
  const known = getDescriptor(appId) ?? STORE_APPS.find((app) => app.id === appId);
  if (known) return { icon: known.icon, accent: known.accent };
  return {
    icon: isAppIcon(manifest?.icon) ? manifest.icon : "notebook",
    accent: manifest?.engine === "quickjs" ? "cyan" : "amber",
  };
}
