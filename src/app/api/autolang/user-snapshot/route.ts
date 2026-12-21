import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { resolveInitialSupabaseUser } from "@/lib/supabase-initial-user";

const dir = resolve(".webos-data");

function localOrigin(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get("host") || url.host;
  if (process.env.NODE_ENV !== "development" ||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) return null;
  return url.protocol + "//" + host;
}

async function pendingId() {
  try {
    const id = await readFile(resolve(dir, "apps-request"), "utf8");
    return /^[0-9a-f-]{36}$/.test(id) ? id : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function GET(request: Request) {
  if (!localOrigin(request) || !["1", "2"].includes(request.headers.get("x-webos-test") ?? "")) {
    return new Response(null, { status: 403 });
  }
  if (request.headers.get("x-webos-test") === "1") return new Response(null, { status: 204 });
  const id = await pendingId();
  return new Response(id, { status: id ? 200 : 204, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const origin = localOrigin(request);
  if (!origin || request.headers.get("origin") !== origin ||
      request.headers.get("content-type") !== "application/json") {
    return new Response(null, { status: 403 });
  }
  const data = await request.json();
  if (!data?.id || data.id !== await pendingId()) return new Response(null, { status: 409 });
  const user = await resolveInitialSupabaseUser();
  if (!user || data.owner !== user.id) return new Response(null, { status: 403 });
  if (typeof data.owner !== "string" || !data.owner ||
      (!Array.isArray(data.apps) && typeof data.error !== "string")) {
    return new Response(null, { status: 400 });
  }
  const temp = resolve(dir, crypto.randomUUID() + ".tmp");
  await writeFile(temp, JSON.stringify(data));
  await rename(temp, resolve(dir, data.id + ".json"));
  return new Response(null, { status: 204 });
}
