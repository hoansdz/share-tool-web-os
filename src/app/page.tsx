import { LoginScreen } from "@/components/shell/LoginScreen";
import { getSupabaseEnv } from "@/utils/supabase/client";
import { DesktopShell } from "@/components/shell/DesktopShell";
import { SharedAppShell } from "@/components/shell/SharedAppShell";
import { resolveInitialSupabaseUser } from "@/lib/supabase-initial-user";
import { parseSharedAppId } from "@/runtime/shell/shared-app";

export type { InitialSupabaseUser } from "@/lib/supabase-initial-user";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [params, initialUser] = await Promise.all([searchParams, resolveInitialSupabaseUser()]);

  // Liên kết dạng /?shared=<appId> mở app ở chế độ độc lập, không có chrome OS.
  if (params.shared !== undefined) {
    return <SharedAppShell appId={parseSharedAppId(params.shared)} initialUser={initialUser} />;
  }

  if (!initialUser && getSupabaseEnv().configured) return <LoginScreen />;
  return <DesktopShell initialUser={initialUser} />;
}
