import {
  isSafeAppId,
  isSafeVersion,
  readReleaseBundle,
  readStoreIndex,
  StoreReleaseInvalidPathError,
  type StoreIndexEntry,
} from "@/lib/store-release-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type { StoreIndexEntry };

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * Public read-only endpoint for published App Store releases.
 * - `GET /api/apps/store-releases`: returns `{ apps: StoreIndexEntry[] }` sorted by `id`.
 * - `GET /api/apps/store-releases?id=<appId>[&version=<ver>]`: returns raw `.webos-project.json`.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const index = await readStoreIndex();

  if (!url.searchParams.has("id")) {
    const apps = Object.values(index.apps).sort((a, b) => a.id.localeCompare(b.id));
    return Response.json({ apps }, { headers: NO_STORE_HEADERS });
  }

  const appId = url.searchParams.get("id") ?? "";
  if (!isSafeAppId(appId)) {
    return Response.json(
      { error: "Mã ứng dụng không hợp lệ." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const hasVersion = url.searchParams.has("version");
  const requestedVersion = hasVersion ? (url.searchParams.get("version") ?? "") : null;
  if (requestedVersion !== null && !isSafeVersion(requestedVersion)) {
    return Response.json(
      { error: "Phiên bản ứng dụng không hợp lệ." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const entry = Object.hasOwn(index.apps, appId) ? index.apps[appId] : undefined;
  if (!entry) {
    return Response.json(
      { error: "Không tìm thấy ứng dụng đã phát hành." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const targetVersion = requestedVersion ?? entry.latestVersion;
  if (!isSafeVersion(targetVersion)) {
    return Response.json(
      { error: "Phiên bản ứng dụng không hợp lệ." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const rawBundle = await readReleaseBundle(appId, targetVersion, `${appId}.webos-project.json`);
    if (rawBundle === null) {
      return Response.json(
        { error: "Không tìm thấy gói phát hành cho phiên bản yêu cầu." },
        { status: 404, headers: NO_STORE_HEADERS },
      );
    }
    return new Response(rawBundle, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (cause) {
    if (cause instanceof StoreReleaseInvalidPathError) {
      return Response.json(
        { error: cause.message },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    return Response.json(
      { error: "Không thể đọc gói phát hành." },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }
}
