import { resolveInitialSupabaseUser } from "@/lib/supabase-initial-user";
import { SharedAppShell } from "@/components/shell/SharedAppShell";
import { parseSharedAppId } from "@/runtime/shell/shared-app";

export default async function SharedAppPage({
  params,
}: {
  params: Promise<{ appId: string }>;
}) {
  const { appId } = await params;
  const initialUser = await resolveInitialSupabaseUser();
  return <SharedAppShell appId={parseSharedAppId(appId)} initialUser={initialUser} />;
}
