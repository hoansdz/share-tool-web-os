import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ids of public apps that ship an installable `<id>.webos-project.json`. */
export async function GET() {
  const root = join(process.cwd(), "public", "apps");
  const entries = await readdir(root, { withFileTypes: true });
  const ids: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const bundle = await stat(join(root, entry.name, `${entry.name}.webos-project.json`)).catch(() => null);
    if (bundle?.isFile()) ids.push(entry.name);
  }
  return Response.json(ids, { headers: { "Cache-Control": "no-store" } });
}
