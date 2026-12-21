import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const root = join(process.cwd(), "public", "apps");
  const entries = await readdir(root, { withFileTypes: true });
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const manifest = await stat(join(root, entry.name, "manifest.json")).catch(() => null);
    if (manifest?.isFile()) ids.push(entry.name);
  }
  return Response.json(ids, { headers: { "Cache-Control": "no-store" } });
}
