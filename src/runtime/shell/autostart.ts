import type { ToolManifest } from "@/runtime/contracts/manifest";

type StartupManifest = Pick<ToolManifest, "id" | "mode" | "autoStart">;

/** What the user chose in Settings wins; otherwise the app's own `autoStart` decides. */
export function startsWithWebos(manifest: StartupManifest, overrides: Record<string, boolean>): boolean {
  if (manifest.mode === "cli") return false;
  return Object.hasOwn(overrides, manifest.id) ? overrides[manifest.id] : manifest.autoStart === true;
}

/** At most this many windows open by themselves, so a long list cannot stall startup. */
export const MAX_AUTOSTART_APPS = 8;

export function appsToAutoStart(
  apps: Record<string, StartupManifest | undefined>,
  overrides: Record<string, boolean>,
): string[] {
  return Object.values(apps)
    .filter((manifest): manifest is StartupManifest => Boolean(manifest) && startsWithWebos(manifest!, overrides))
    .map((manifest) => manifest.id)
    .sort()
    .slice(0, MAX_AUTOSTART_APPS);
}
