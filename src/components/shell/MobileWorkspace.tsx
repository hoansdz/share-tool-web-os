"use client";

import { LogOut } from "lucide-react";
import { getDescriptor } from "@/apps/registry";
import { notifySystem } from "@/components/notifications/notify";
import { manifestSupportsMobile } from "@/lib/mobile-support";
import type { ToolManifest } from "@/runtime/contracts/manifest";
import { buildSharedAppPath } from "@/runtime/shell/shared-app";
import { useAuthStore } from "@/store/auth-store";
import { useShellStore } from "@/store/shell-store";
import { createClient } from "@/utils/supabase/client";
import { AppIcon } from "./AppIcon";

export function MobileWorkspace() {
  const apps = useShellStore((state) => state.apps);
  const signedIn = useAuthStore((state) => state.hydratedFromSupabase);
  const user = useAuthStore((state) => state.user);

  async function signOut() {
    try {
      const result = await createClient()?.auth.signOut({ scope: "local" });
      if (!result || result.error) throw new Error();
    } catch {
      notifySystem("error", "Không thể đăng xuất. Vui lòng thử lại.");
    }
  }

  return (
    <div className="os-scroll absolute inset-0 overflow-y-auto px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      {signedIn && (
        <div className="mb-5 flex items-center justify-between gap-3 text-sm text-[var(--os-fg)]">
          <span className="truncate font-medium">{user.name}</span>
          <button type="button" onClick={signOut} className="flex shrink-0 items-center gap-2 rounded-full bg-white/60 px-3 py-2">
            <LogOut className="size-4" aria-hidden /> Đăng xuất
          </button>
        </div>
      )}
      <MobileAppGrid apps={Object.values(apps)} />
    </div>
  );
}

export function MobileAppGrid({ apps }: { apps: ToolManifest[] }) {
  return (
    <nav aria-label="Ứng dụng trên điện thoại"
      className="grid grid-cols-3 gap-x-2 gap-y-5 min-[360px]:grid-cols-4 min-[560px]:grid-cols-6">
      {apps.filter(manifestSupportsMobile).map((app) => {
        const descriptor = getDescriptor(app.id);
        return (
          <a key={app.id} href={buildSharedAppPath(app.id)}
            className="flex min-w-0 flex-col items-center gap-1.5 text-center active:opacity-70">
            <AppIcon icon={descriptor?.icon ?? "notebook"} accent={descriptor?.accent} className="size-12 rounded-xl" />
            <span className="line-clamp-2 max-w-full break-words text-[11px] font-medium text-[var(--os-fg)]">{app.name}</span>
          </a>
        );
      })}
    </nav>
  );
}
