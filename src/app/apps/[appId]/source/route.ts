import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Server-only libraries and tests are of no use to the client. */
const SKIPPED_FOLDERS = new Set(["schedule/libs", "tests"]);

/**
 * Every source file the client needs from a built-in app, keyed by its path inside the app folder.
 * Schedules come along, as in an installed app: the engine never compiles them into the client,
 * but it builds the app's `Scheduler` SDK from them.
 * It lives under `/apps/` because the service worker keeps those responses for offline use.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ appId: string }> }) {
  const { appId: id } = await params;
  const headers = { "Cache-Control": "no-store" };
  const missing = () => Response.json({ error: "Không tìm thấy ứng dụng." }, { status: 404, headers });
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id)) return missing();

  const root = join(process.cwd(), "public", "apps", id);
  const manifest = await stat(join(root, "manifest.json")).catch(() => null);
  if (!manifest?.isFile()) return missing();

  const files: Record<string, string> = {};
  const collect = async (folder: string): Promise<void> => {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !SKIPPED_FOLDERS.has(path)) await collect(path);
      } else if (entry.isFile() && (/\.(atl|js)$/.test(path) || /^schedule\/[^/]+\.manifest\.json$/.test(path))) {
        files[path] = await readFile(join(root, path), "utf8");
      }
    }
  };
  await collect("");
  return Response.json({ files }, { headers });
}
