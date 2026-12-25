import { NextRequest, NextResponse } from "next/server";
import { assertWithinQuota, CloudQuotaError, collectCloudFileSizes, readAllRows, sumSizes } from "@/lib/cloud-usage";
import { decodeStorageName, decodeStoragePath, encodeStorageName, encodeStoragePath } from "@/lib/storage-key";
import { createClient } from "@/utils/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_BUCKET = "webos-app-storage";
const DEFAULT_QUOTA_MB = 200;
const DEFAULT_MAX_FILE_MB = 20;
const PG_PERMISSION_DENIED = "42501";
const APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** Only a real 404 means "no file": apps create a fresh file on FILE_NOT_FOUND, so an outage must not look like one. */
function isMissingObject(error: unknown): boolean {
  const { code, status, statusCode } = error as { code?: string; status?: number; statusCode?: string };
  return code === "NoSuchKey" || status === 404 || String(statusCode) === "404";
}

function getCloudConfig() {
  const bucket = (process.env.WEBOS_CLOUD_BUCKET || DEFAULT_BUCKET).trim();
  const quotaMb = Number(process.env.WEBOS_CLOUD_QUOTA_MB || DEFAULT_QUOTA_MB);
  const maxFileMb = Number(process.env.WEBOS_CLOUD_MAX_FILE_MB || DEFAULT_MAX_FILE_MB);
  return {
    bucket,
    quotaBytes: (Number.isFinite(quotaMb) && quotaMb > 0 ? quotaMb : DEFAULT_QUOTA_MB) * 1024 * 1024,
    maxFileBytes: (Number.isFinite(maxFileMb) && maxFileMb > 0 ? maxFileMb : DEFAULT_MAX_FILE_MB) * 1024 * 1024,
  };
}

function normalizeRelativePath(raw: string): string | null {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed || trimmed.includes("\0") || trimmed.startsWith("/") || /^[A-Za-z]:\//.test(trimmed)) {
    return null;
  }
  const parts = trimmed.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") return null;
    out.push(part);
  }
  if (out.length === 0) return null;
  return out.join("/");
}

async function requireUser() {
  const client = await createClient();
  if (!client) {
    return {
      ok: false as const,
      error: NextResponse.json({ error: "STORAGE_UNAVAILABLE: Supabase chưa được cấu hình." }, { status: 503 }),
    };
  }
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) {
    return {
      ok: false as const,
      error: NextResponse.json({ error: "PERMISSION_DENIED: Yêu cầu đăng nhập." }, { status: 401 }),
    };
  }
  return { ok: true as const, client, userId: data.user.id };
}

type CloudClient = NonNullable<Awaited<ReturnType<typeof createClient>>>;

/** Reads real sizes: nothing keeps the `webos_app_cloud_usage` counters up to date. */
async function readUsage(client: CloudClient, bucket: string, userId: string, appId: string) {
  const [fileSizes, kvSizes] = await Promise.all([
    collectCloudFileSizes(`${userId}/${appId}`, async (prefix, offset, limit) => {
      const { data, error } = await client.storage.from(bucket).list(prefix, { limit, offset });
      if (error) throw new Error(error.message);
      return data ?? [];
    }).then((sizes) => new Map([...sizes].map(([path, size]) => [decodeStoragePath(path), size] as const))),
    readAllRows(async (from, to) => {
      const { data, error } = await client
        .from("webos_app_cloud_kv")
        .select("key, size_bytes")
        .eq("owner_id", userId)
        .eq("app_id", appId)
        .order("key", { ascending: true })
        .range(from, to);
      // Without migration 0008 this role cannot store any key; files must keep working.
      if (error && error.code !== PG_PERMISSION_DENIED) throw new Error(error.message);
      return data ?? [];
    }).then((rows) => new Map(rows.map((row) => [String(row.key), Number(row.size_bytes ?? 0)]))),
  ]);
  return { fileSizes, kvSizes, usedBytes: sumSizes(fileSizes.values()) + sumSizes(kvSizes.values()) };
}

/** Every app of this account that keeps a cloud file or key. */
async function listCloudAppIds(client: CloudClient, bucket: string, userId: string): Promise<string[]> {
  const ids = new Set<string>();
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.storage.from(bucket).list(userId, { limit: pageSize, offset });
    if (error) throw new Error(error.message);
    for (const entry of data ?? []) if (entry.id === null && APP_ID_RE.test(entry.name)) ids.add(entry.name);
    if ((data?.length ?? 0) < pageSize) break;
  }
  const rows = await readAllRows(async (from, to) => {
    const { data, error } = await client
      .from("webos_app_cloud_kv")
      .select("app_id")
      .eq("owner_id", userId)
      .order("app_id", { ascending: true })
      .order("key", { ascending: true })
      .range(from, to);
    if (error && error.code !== PG_PERMISSION_DENIED) throw new Error(error.message);
    return data ?? [];
  });
  for (const row of rows) ids.add(String(row.app_id));
  return [...ids].sort();
}

function validateAppId(appId: string | null | undefined): string | null {
  const clean = (appId ?? "").trim().toLowerCase();
  if (!APP_ID_RE.test(clean)) return null;
  return clean;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  const auth = await requireUser();
  if (!auth.ok) return auth.error;
  const { client, userId } = auth;
  const { bucket, quotaBytes } = getCloudConfig();
  const route = path.join("/");
  if (route === "apps") {
    try {
      return NextResponse.json({ appIds: await listCloudAppIds(client, bucket, userId) });
    } catch (err) {
      return NextResponse.json(
        { error: `STORAGE_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}` },
        { status: 500 },
      );
    }
  }
  const appId = validateAppId(req.nextUrl.searchParams.get("appId"));
  if (!appId) {
    return NextResponse.json({ error: "INVALID_PATH: appId không hợp lệ." }, { status: 400 });
  }

  try {
    if (route === "usage") {
      const { fileSizes, kvSizes } = await readUsage(client, bucket, userId, appId);
      const fileBytes = sumSizes(fileSizes.values());
      const kvBytes = sumSizes(kvSizes.values());

      return NextResponse.json({
        appId,
        fileBytes,
        kvBytes,
        usedBytes: fileBytes + kvBytes,
        quotaBytes,
      });
    }

    if (route === "kv") {
      const key = (req.nextUrl.searchParams.get("key") ?? "").trim();
      if (!key) return NextResponse.json({ error: "INVALID_PATH: Thiếu key." }, { status: 400 });
      const { data, error } = await client
        .from("webos_app_cloud_kv")
        .select("key, value, value_type, size_bytes, updated_at")
        .eq("owner_id", userId)
        .eq("app_id", appId)
        .eq("key", key)
        .maybeSingle();
      if (error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 500 });
      if (!data) return NextResponse.json({ exists: false }, { status: 200 });
      return NextResponse.json({ exists: true, ...data });
    }

    if (route === "kv/keys") {
      const rows = await readAllRows(async (from, to) => {
        const { data, error } = await client
          .from("webos_app_cloud_kv")
          .select("key, value, value_type, size_bytes, updated_at")
          .eq("owner_id", userId)
          .eq("app_id", appId)
          .order("key", { ascending: true })
          .range(from, to);
        if (error) throw new Error(error.message);
        return data ?? [];
      });
      return NextResponse.json(rows);
    }

    if (route === "files/list") {
      const rawDir = req.nextUrl.searchParams.get("path") ?? "";
      const relDir = rawDir.trim() ? normalizeRelativePath(rawDir) : "";
      if (rawDir.trim() && !relDir) {
        return NextResponse.json({ error: "INVALID_PATH: Đường dẫn không hợp lệ." }, { status: 400 });
      }
      const prefix = relDir ? `${userId}/${appId}/${encodeStoragePath(relDir)}` : `${userId}/${appId}`;
      const pageSize = 500;
      const entries = [];
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await client.storage.from(bucket).list(prefix, {
          limit: pageSize,
          offset,
          sortBy: { column: "name", order: "asc" },
        });
        if (error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 500 });
        entries.push(...(data ?? []));
        if ((data?.length ?? 0) < pageSize) break;
      }
      const items = entries.map((f) => {
        const name = decodeStorageName(f.name);
        return {
          name,
          path: relDir ? `${relDir}/${name}` : name,
          isDir: f.id === null,
          size: Number((f.metadata as { size?: number } | null)?.size ?? 0),
          updatedAt: f.updated_at ?? f.created_at ?? "",
        };
      });
      return NextResponse.json(items);
    }

    if (route === "files/meta") {
      const rel = normalizeRelativePath(req.nextUrl.searchParams.get("path") ?? "");
      if (!rel) return NextResponse.json({ error: "INVALID_PATH: Đường dẫn không hợp lệ." }, { status: 400 });
      const parts = rel.split("/");
      const fileName = encodeStorageName(parts.pop()!);
      const dir = parts.length > 0 ? `${userId}/${appId}/${encodeStoragePath(parts.join("/"))}` : `${userId}/${appId}`;
      const { data, error } = await client.storage.from(bucket).list(dir, { search: fileName, limit: 20 });
      if (error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 500 });
      const match = (data ?? []).find((f) => f.name === fileName);
      if (!match) return NextResponse.json({ exists: false, size: 0 }, { status: 404 });
      return NextResponse.json({
        exists: true,
        path: rel,
        size: Number((match.metadata as { size?: number } | null)?.size ?? 0),
        updatedAt: match.updated_at ?? match.created_at ?? "",
      });
    }

    if (route === "files") {
      const rel = normalizeRelativePath(req.nextUrl.searchParams.get("path") ?? "");
      if (!rel) return NextResponse.json({ error: "INVALID_PATH: Đường dẫn không hợp lệ." }, { status: 400 });
      const encoding = req.nextUrl.searchParams.get("encoding") === "base64" ? "base64" : "utf8";
      const storagePath = `${userId}/${appId}/${encodeStoragePath(rel)}`;
      const { data, error } = await client.storage.from(bucket).download(storagePath);
      if (error && !isMissingObject(error)) {
        return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 503 });
      }
      if (error || !data) {
        return NextResponse.json({ error: "FILE_NOT_FOUND: Không tìm thấy tệp trên Cloud." }, { status: 404 });
      }
      const buf = Buffer.from(await data.arrayBuffer());
      return NextResponse.json({
        path: rel,
        encoding,
        size: buf.byteLength,
        content: encoding === "base64" ? buf.toString("base64") : buf.toString("utf8"),
      });
    }

    return NextResponse.json({ error: "Đường dẫn Cloud API không hợp lệ." }, { status: 404 });
  } catch (err) {
    return NextResponse.json(
      { error: `STORAGE_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  const auth = await requireUser();
  if (!auth.ok) return auth.error;
  const { client, userId } = auth;
  const { bucket, maxFileBytes, quotaBytes } = getCloudConfig();
  const route = path.join("/");

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const appId = validateAppId(String(body.appId ?? ""));
    if (!appId) {
      return NextResponse.json({ error: "INVALID_PATH: appId không hợp lệ." }, { status: 400 });
    }

    if (route === "kv") {
      const key = String(body.key ?? "").trim();
      const value = String(body.value ?? "");
      const valueType = String(body.valueType ?? "string");
      if (!key || key.length > 256) {
        return NextResponse.json({ error: "INVALID_PATH: Key không hợp lệ." }, { status: 400 });
      }
      if (!["string", "int", "double", "bool"].includes(valueType)) {
        return NextResponse.json({ error: "INVALID_PATH: valueType không hợp lệ." }, { status: 400 });
      }
      const sizeBytes = Buffer.byteLength(key, "utf8") + Buffer.byteLength(value, "utf8");
      const usage = await readUsage(client, bucket, userId, appId);
      assertWithinQuota(usage.usedBytes, usage.kvSizes.get(key) ?? 0, sizeBytes, quotaBytes);
      const { error } = await client.from("webos_app_cloud_kv").upsert(
        {
          owner_id: userId,
          app_id: appId,
          key,
          value,
          value_type: valueType,
          size_bytes: sizeBytes,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "owner_id,app_id,key" },
      );
      if (error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 500 });
      return NextResponse.json({ ok: true, key, sizeBytes });
    }

    if (route === "files") {
      const rel = normalizeRelativePath(String(body.path ?? ""));
      if (!rel) return NextResponse.json({ error: "INVALID_PATH: Đường dẫn không hợp lệ." }, { status: 400 });
      const encoding = body.encoding === "base64" ? "base64" : "utf8";
      const rawContent = String(body.content ?? "");
      const buf = Buffer.from(rawContent, encoding);
      if (buf.byteLength > maxFileBytes) {
        return NextResponse.json(
          { error: `QUOTA_EXCEEDED: Tệp vượt quá giới hạn ${Math.round(maxFileBytes / 1024 / 1024)} MB.` },
          { status: 413 },
        );
      }
      const storagePath = `${userId}/${appId}/${encodeStoragePath(rel)}`;
      const usage = await readUsage(client, bucket, userId, appId);
      assertWithinQuota(usage.usedBytes, usage.fileSizes.get(rel) ?? 0, buf.byteLength, quotaBytes);
      const { error } = await client.storage.from(bucket).upload(storagePath, buf, {
        upsert: true,
        contentType: encoding === "base64" ? "application/octet-stream" : "text/plain; charset=utf-8",
      });
      if (error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 500 });
      return NextResponse.json({ ok: true, path: rel, size: buf.byteLength });
    }

    if (route === "files/copy" || route === "files/move") {
      const src = normalizeRelativePath(String(body.source ?? ""));
      const dst = normalizeRelativePath(String(body.destination ?? ""));
      if (!src || !dst) {
        return NextResponse.json({ error: "INVALID_PATH: Đường dẫn nguồn/đích không hợp lệ." }, { status: 400 });
      }
      const srcPath = `${userId}/${appId}/${encodeStoragePath(src)}`;
      const dstPath = `${userId}/${appId}/${encodeStoragePath(dst)}`;
      if (route === "files/copy") {
        const usage = await readUsage(client, bucket, userId, appId);
        assertWithinQuota(usage.usedBytes, 0, usage.fileSizes.get(src) ?? 0, quotaBytes);
      }
      const op =
        route === "files/copy"
          ? await client.storage.from(bucket).copy(srcPath, dstPath)
          : await client.storage.from(bucket).move(srcPath, dstPath);
      if (op.error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${op.error.message}` }, { status: 500 });
      return NextResponse.json({ ok: true, source: src, destination: dst });
    }

    return NextResponse.json({ error: "Đường dẫn Cloud API không hợp lệ." }, { status: 404 });
  } catch (err) {
    if (err instanceof CloudQuotaError) return NextResponse.json({ error: err.message }, { status: 413 });
    return NextResponse.json(
      { error: `STORAGE_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  const auth = await requireUser();
  if (!auth.ok) return auth.error;
  const { client, userId } = auth;
  const { bucket } = getCloudConfig();
  const route = path.join("/");
  const appId = validateAppId(req.nextUrl.searchParams.get("appId"));
  if (!appId) {
    return NextResponse.json({ error: "INVALID_PATH: appId không hợp lệ." }, { status: 400 });
  }

  try {
    if (route === "kv") {
      const key = (req.nextUrl.searchParams.get("key") ?? "").trim();
      if (!key) return NextResponse.json({ error: "INVALID_PATH: Thiếu key." }, { status: 400 });
      const { error } = await client
        .from("webos_app_cloud_kv")
        .delete()
        .eq("owner_id", userId)
        .eq("app_id", appId)
        .eq("key", key);
      if (error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 500 });
      return NextResponse.json({ ok: true, key });
    }

    if (route === "files") {
      const rel = normalizeRelativePath(req.nextUrl.searchParams.get("path") ?? "");
      if (!rel) return NextResponse.json({ error: "INVALID_PATH: Đường dẫn không hợp lệ." }, { status: 400 });
      const storagePath = `${userId}/${appId}/${encodeStoragePath(rel)}`;
      const { error } = await client.storage.from(bucket).remove([storagePath]);
      if (error) return NextResponse.json({ error: `STORAGE_UNAVAILABLE: ${error.message}` }, { status: 500 });
      return NextResponse.json({ ok: true, path: rel });
    }

    return NextResponse.json({ error: "Đường dẫn Cloud API không hợp lệ." }, { status: 404 });
  } catch (err) {
    return NextResponse.json(
      { error: `STORAGE_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }
}
