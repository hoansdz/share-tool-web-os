import type { HostAPI } from "../../contracts/host-api";

export interface CloudHostBridgeOptions {
  appId: string;
  canRead: boolean;
  canWrite: boolean;
  gatewayBaseUrl?: string;
}

function callCloudApi(
  baseUrl: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): { ok: boolean; status: number; text: string; data: unknown } {
  if (typeof XMLHttpRequest === "undefined") {
    throw new Error("STORAGE_UNAVAILABLE: Môi trường thực thi không hỗ trợ XMLHttpRequest đồng bộ.");
  }
  const xhr = new XMLHttpRequest();
  xhr.open(method, `${baseUrl}${path}`, false);
  xhr.setRequestHeader("Accept", "application/json");
  if (body !== undefined) {
    xhr.setRequestHeader("Content-Type", "application/json");
  }
  try {
    xhr.send(body !== undefined ? JSON.stringify(body) : null);
  } catch (err) {
    throw new Error(
      `STORAGE_UNAVAILABLE: Không thể kết nối Cloud Storage (${err instanceof Error ? err.message : String(err)}).`,
    );
  }
  const text = xhr.responseText ?? "";
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (xhr.status === 0) {
    throw new Error("STORAGE_UNAVAILABLE: Mất kết nối tới Cloud Storage.");
  }
  return { ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text, data };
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

  return {
    writeText(path, content) {
      requireWrite();
      const res = callCloudApi(baseUrl, "POST", `/files`, { appId: options.appId, path, content, encoding: "utf8" });
      assertOk(res);
      return true;
    },
    readText(path) {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/files?appId=${appId}&path=${encodeURIComponent(path)}&encoding=utf8`);
      assertOk(res);
      const data = res.data as { content?: string } | null;
      return String(data?.content ?? "");
    },
    writeBase64(path, content) {
      requireWrite();
      const res = callCloudApi(baseUrl, "POST", `/files`, { appId: options.appId, path, content, encoding: "base64" });
      assertOk(res);
      return true;
    },
    readBase64(path) {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/files?appId=${appId}&path=${encodeURIComponent(path)}&encoding=base64`);
      assertOk(res);
      const data = res.data as { content?: string } | null;
      return String(data?.content ?? "");
    },
    exists(path) {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/files/meta?appId=${appId}&path=${encodeURIComponent(path)}`);
      if (res.status === 404) return false;
      assertOk(res);
      const data = res.data as { exists?: boolean } | null;
      return Boolean(data?.exists);
    },
    delete(path) {
      requireWrite();
      const res = callCloudApi(baseUrl, "DELETE", `/files?appId=${appId}&path=${encodeURIComponent(path)}`);
      assertOk(res);
      return true;
    },
    list(path) {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/files/list?appId=${appId}&path=${encodeURIComponent(path)}`);
      assertOk(res);
      return res.text || "[]";
    },
    size(path) {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/files/meta?appId=${appId}&path=${encodeURIComponent(path)}`);
      if (res.status === 404) return 0;
      assertOk(res);
      const data = res.data as { size?: number } | null;
      return Number(data?.size ?? 0);
    },
    copy(source, destination) {
      requireRead();
      requireWrite();
      const res = callCloudApi(baseUrl, "POST", `/files/copy`, { appId: options.appId, source, destination });
      assertOk(res);
      return true;
    },
    move(source, destination) {
      requireRead();
      requireWrite();
      const res = callCloudApi(baseUrl, "POST", `/files/move`, { appId: options.appId, source, destination });
      assertOk(res);
      return true;
    },
    getUsage() {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/usage?appId=${appId}`);
      assertOk(res);
      const data = res.data as { usedBytes?: number } | null;
      return Number(data?.usedBytes ?? 0);
    },
    getQuota() {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/usage?appId=${appId}`);
      assertOk(res);
      const data = res.data as { quotaBytes?: number } | null;
      return Number(data?.quotaBytes ?? 100 * 1024 * 1024);
    },
    set(key, value) {
      requireWrite();
      const res = callCloudApi(baseUrl, "POST", `/kv`, { appId: options.appId, key, value, valueType: "string" });
      assertOk(res);
      return true;
    },
    get(key, defaultValue) {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/kv?appId=${appId}&key=${encodeURIComponent(key)}`);
      if (res.status === 404) return defaultValue;
      assertOk(res);
      const data = res.data as { exists?: boolean; value?: string } | null;
      return data?.exists ? String(data.value ?? "") : defaultValue;
    },
    setInt(key, value) {
      requireWrite();
      const res = callCloudApi(baseUrl, "POST", `/kv`, {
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
      const res = callCloudApi(baseUrl, "POST", `/kv`, {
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
      const res = callCloudApi(baseUrl, "POST", `/kv`, {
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
      const res = callCloudApi(baseUrl, "GET", `/kv?appId=${appId}&key=${encodeURIComponent(key)}`);
      if (res.status === 404) return false;
      assertOk(res);
      const data = res.data as { exists?: boolean } | null;
      return Boolean(data?.exists);
    },
    remove(key) {
      requireWrite();
      const res = callCloudApi(baseUrl, "DELETE", `/kv?appId=${appId}&key=${encodeURIComponent(key)}`);
      assertOk(res);
      return true;
    },
    keys() {
      requireRead();
      const res = callCloudApi(baseUrl, "GET", `/kv/keys?appId=${appId}`);
      assertOk(res);
      return res.text || "[]";
    },
  };
}
