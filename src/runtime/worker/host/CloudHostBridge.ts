import type { HostAPI } from "../../contracts/host-api";
import { syncRequest, type OnNetworkWait } from "./syncXhr";

export interface CloudHostBridgeOptions {
  appId: string;
  canRead: boolean;
  canWrite: boolean;
  canReadShared?: boolean;
  gatewayBaseUrl?: string;
  onWait?: OnNetworkWait;
}

const SHARED_APP_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const ENCODED_TRAVERSAL_RE = /%2e|%2f/i;

function normalizeSharedTarget(appId: string, path: string, allowRoot: boolean): { appId: string; path: string } {
  const cleanAppId = String(appId ?? "");
  if (!SHARED_APP_ID_RE.test(cleanAppId)) {
    throw new Error("INVALID_PATH: Mã ứng dụng chia sẻ không hợp lệ.");
  }
  const rawPath = String(path ?? "");
  if (!rawPath) {
    throw new Error("INVALID_PATH: Đường dẫn chia sẻ không được để trống.");
  }
  if (rawPath.includes("\0") || rawPath.includes("\\")) {
    throw new Error("INVALID_PATH: Đường dẫn chia sẻ chứa ký tự không hợp lệ.");
  }
  if (rawPath.startsWith("/")) {
    throw new Error("INVALID_PATH: Không chấp nhận đường dẫn tuyệt đối.");
  }
  if (ENCODED_TRAVERSAL_RE.test(rawPath)) {
    throw new Error("INVALID_PATH: Đường dẫn chia sẻ chứa chuỗi mã hóa không được phép.");
  }
  const normalized = allowRoot && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
  if (!normalized) {
    throw new Error("INVALID_PATH: Đường dẫn chia sẻ không hợp lệ.");
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error("INVALID_PATH: Đường dẫn chia sẻ không hợp lệ.");
  }
  const inShared = normalized.startsWith("shared/") || (allowRoot && normalized === "shared");
  if (!inShared) {
    throw new Error("PERMISSION_DENIED: Chỉ đọc được thư mục shared/ của ứng dụng khác.");
  }
  return { appId: cleanAppId, path: normalized };
}

function assertOk(res: { ok: boolean; status: number; data: unknown }): void {
  if (!res.ok) {
    const errMsg =
      res.data && typeof res.data === "object" && "error" in res.data
        ? String((res.data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
}

/**
 * Worker-side bridge for `OsCloud` communicating with the Next.js `/api/cloud/*`
 * gateway which derives `ownerId` from the authenticated Supabase session and
 * never exposes secret keys to the browser or Autolang scripts.
 */
export function createCloudHostBridge(options: CloudHostBridgeOptions): NonNullable<HostAPI["cloud"]> {
  const baseUrl = (options.gatewayBaseUrl ?? "/api/cloud").replace(/\/+$/, "");
  const appId = encodeURIComponent(options.appId);

  const scopedHeaders = { "x-webos-app-id": options.appId };

  const callCloudApi = (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) =>
    syncRequest(method, `${baseUrl}${path}`, {
      service: "Cloud Storage",
      body,
      headers: scopedHeaders,
      onWait: options.onWait,
    });

  const requireRead = () => {
    if (!options.canRead) {
      throw new Error("PERMISSION_DENIED: Ứng dụng chưa được cấp quyền cloud.read.");
    }
  };
  const requireWrite = () => {
    if (!options.canWrite) {
      throw new Error("PERMISSION_DENIED: Ứng dụng chưa được cấp quyền cloud.write.");
    }
  };
  const requireReadShared = () => {
    if (!options.canReadShared) {
      throw new Error("PERMISSION_DENIED: Ứng dụng chưa được cấp quyền cloud.readShared.");
    }
  };

  return {
    writeText(path, content) {
      requireWrite();
      const res = callCloudApi("POST", `/files`, { appId: options.appId, path, content, encoding: "utf8" });
      assertOk(res);
      return true;
    },
    readText(path) {
      requireRead();
      const res = callCloudApi("GET", `/files?appId=${appId}&path=${encodeURIComponent(path)}&encoding=utf8`);
      assertOk(res);
      const data = res.data as { content?: string } | null;
      return String(data?.content ?? "");
    },
    writeBase64(path, content) {
      requireWrite();
      const res = callCloudApi("POST", `/files`, { appId: options.appId, path, content, encoding: "base64" });
      assertOk(res);
      return true;
    },
    readBase64(path) {
      requireRead();
      const res = callCloudApi("GET", `/files?appId=${appId}&path=${encodeURIComponent(path)}&encoding=base64`);
      assertOk(res);
      const data = res.data as { content?: string } | null;
      return String(data?.content ?? "");
    },
    exists(path) {
      requireRead();
      const res = callCloudApi("GET", `/files/meta?appId=${appId}&path=${encodeURIComponent(path)}`);
      if (res.status === 404) return false;
      assertOk(res);
      const data = res.data as { exists?: boolean } | null;
      return Boolean(data?.exists);
    },
    delete(path) {
      requireWrite();
      const res = callCloudApi("DELETE", `/files?appId=${appId}&path=${encodeURIComponent(path)}`);
      assertOk(res);
      return true;
    },
    list(path) {
      requireRead();
      const res = callCloudApi("GET", `/files/list?appId=${appId}&path=${encodeURIComponent(path)}`);
      assertOk(res);
      return res.text || "[]";
    },
    readShared(targetAppId, path) {
      requireReadShared();
      const target = normalizeSharedTarget(targetAppId, path, false);
      const res = callCloudApi(
        "GET",
        `/files?appId=${encodeURIComponent(target.appId)}&path=${encodeURIComponent(target.path)}&encoding=utf8`,
      );
      assertOk(res);
      const data = res.data as { content?: string } | null;
      return String(data?.content ?? "");
    },
    existsShared(targetAppId, path) {
      requireReadShared();
      const target = normalizeSharedTarget(targetAppId, path, false);
      const res = callCloudApi(
        "GET",
        `/files/meta?appId=${encodeURIComponent(target.appId)}&path=${encodeURIComponent(target.path)}`,
      );
      if (res.status === 404) return false;
      assertOk(res);
      const data = res.data as { exists?: boolean } | null;
      return Boolean(data?.exists);
    },
    listShared(targetAppId, path) {
      requireReadShared();
      const target = normalizeSharedTarget(targetAppId, path, true);
      const res = callCloudApi(
        "GET",
        `/files/list?appId=${encodeURIComponent(target.appId)}&path=${encodeURIComponent(target.path)}`,
      );
      assertOk(res);
      return res.text || "[]";
    },
    size(path) {
      requireRead();
      const res = callCloudApi("GET", `/files/meta?appId=${appId}&path=${encodeURIComponent(path)}`);
      if (res.status === 404) return 0;
      assertOk(res);
      const data = res.data as { size?: number } | null;
      return Number(data?.size ?? 0);
    },
    copy(source, destination) {
      requireRead();
      requireWrite();
      const res = callCloudApi("POST", `/files/copy`, { appId: options.appId, source, destination });
      assertOk(res);
      return true;
    },
    move(source, destination) {
      requireRead();
      requireWrite();
      const res = callCloudApi("POST", `/files/move`, { appId: options.appId, source, destination });
      assertOk(res);
      return true;
    },
    getUsage() {
      requireRead();
      const res = callCloudApi("GET", `/usage?appId=${appId}`);
      assertOk(res);
      const data = res.data as { usedBytes?: number } | null;
      return Number(data?.usedBytes ?? 0);
    },
    getQuota() {
      requireRead();
      const res = callCloudApi("GET", `/usage?appId=${appId}`);
      assertOk(res);
      const data = res.data as { quotaBytes?: number } | null;
      return Number(data?.quotaBytes ?? 200 * 1024 * 1024);
    },
    set(key, value) {
      requireWrite();
      const res = callCloudApi("POST", `/kv`, { appId: options.appId, key, value, valueType: "string" });
      assertOk(res);
      return true;
    },
    get(key, defaultValue) {
      requireRead();
      const res = callCloudApi("GET", `/kv?appId=${appId}&key=${encodeURIComponent(key)}`);
      if (res.status === 404) return defaultValue;
      assertOk(res);
      const data = res.data as { exists?: boolean; value?: string } | null;
      return data?.exists ? String(data.value ?? "") : defaultValue;
    },
    setInt(key, value) {
      requireWrite();
      const res = callCloudApi("POST", `/kv`, {
        appId: options.appId,
        key,
        value: String(Math.trunc(value)),
        valueType: "int",
      });
      assertOk(res);
      return true;
    },
    getInt(key, defaultValue) {
      const raw = this.get(key, "");
      if (!raw) return defaultValue;
      const n = Number.parseInt(raw, 10);
      return Number.isFinite(n) ? n : defaultValue;
    },
    setDouble(key, value) {
      requireWrite();
      const res = callCloudApi("POST", `/kv`, {
        appId: options.appId,
        key,
        value: String(value),
        valueType: "double",
      });
      assertOk(res);
      return true;
    },
    getDouble(key, defaultValue) {
      const raw = this.get(key, "");
      if (!raw) return defaultValue;
      const n = Number.parseFloat(raw);
      return Number.isFinite(n) ? n : defaultValue;
    },
    setBool(key, value) {
      requireWrite();
      const res = callCloudApi("POST", `/kv`, {
        appId: options.appId,
        key,
        value: value ? "true" : "false",
        valueType: "bool",
      });
      assertOk(res);
      return true;
    },
    getBool(key, defaultValue) {
      const raw = this.get(key, "");
      if (raw === "true") return true;
      if (raw === "false") return false;
      return defaultValue;
    },
    has(key) {
      requireRead();
      const res = callCloudApi("GET", `/kv?appId=${appId}&key=${encodeURIComponent(key)}`);
      if (res.status === 404) return false;
      assertOk(res);
      const data = res.data as { exists?: boolean } | null;
      return Boolean(data?.exists);
    },
    remove(key) {
      requireWrite();
      const res = callCloudApi("DELETE", `/kv?appId=${appId}&key=${encodeURIComponent(key)}`);
      assertOk(res);
      return true;
    },
    keys() {
      requireRead();
      const res = callCloudApi("GET", `/kv/keys?appId=${appId}`);
      assertOk(res);
      return res.text || "[]";
    },
  };
}
