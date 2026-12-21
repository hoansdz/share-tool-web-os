import { osFs } from "@/lib/os-fs";
import { useAuthStore } from "@/store/auth-store";
import { CUSTOM_APPS_DIR } from "./custom-apps";

async function collectSources(dir: string, files: Record<string, string>, pattern: RegExp, prefix = "") {
  for (const entry of await osFs.list(dir)) {
    const name = prefix + entry.name;
    if (entry.kind === "dir") await collectSources(entry.path, files, pattern, name + "/");
    else if (pattern.test(name)) files[name] = await osFs.readText(entry.path);
  }
}

export async function collectUserApps() {
  const apps = [];
  for (const dir of await osFs.list(CUSTOM_APPS_DIR)) {
    if (dir.kind !== "dir" || dir.name === ".history") continue;
    const files: Record<string, string> = {};
    try {
      const manifest = await osFs.readText(dir.path + "/manifest.json");
      const js = JSON.parse(manifest)?.engine === "quickjs";
      await collectSources(dir.path, files, js ? /\.js$/i : /(?:\.atl|^schedule\/[^/]+\.manifest\.json)$/i);
      apps.push({ name: dir.name, manifest, files });
    } catch (error) {
      apps.push({ name: dir.name, error: String(error) });
    }
  }
  return apps;
}

let watching = false;
export function watchUserApps() {
  if (watching || process.env.NODE_ENV !== "development" || typeof window === "undefined" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return;
  watching = true;
  const endpoint = "/api/autolang/user-snapshot";
  let completed = "";
  let revision = 0;
  osFs.subscribe(({ path }) => {
    if (path === "/home" || path === CUSTOM_APPS_DIR || path.startsWith(CUSTOM_APPS_DIR + "/")) revision++;
  });
  async function poll() {
    try {
      const { user } = useAuthStore.getState();
      if (user.isMock || !useAuthStore.getState().hydratedFromSupabase) return;
      const owner = osFs.getUserScope();
      if (user.id !== owner) return;
      const request = await fetch(endpoint, { cache: "no-store", headers: { "X-WebOS-Test": "2" } });
      if (request.status === 204) return;
      if (!request.ok) throw new Error("Snapshot request HTTP " + request.status);
      const id = await request.text();
      if (completed === id) return;
      const before = revision;
      const data = await collectUserApps().then(apps => ({ apps }), error => ({ error: String(error) }));
      if (before !== revision || osFs.getUserScope() !== owner || useAuthStore.getState().user.id !== owner) return;
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, owner, ...data }),
      });
      if (response.ok) completed = id;
      else if (response.status !== 409) throw new Error("Snapshot HTTP " + response.status);
    } catch (error) {
      console.error("WebOS user app snapshot failed", error);
    } finally {
      window.setTimeout(poll, 3000);
    }
  }
  void poll();
}
