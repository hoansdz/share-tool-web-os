import type { HostAPI } from "../../contracts/host-api";
import { syncRequest, type OnNetworkWait } from "./syncXhr";

export interface AiHostBridgeOptions {
  enabled: boolean;
  appId?: string;
  gatewayBaseUrl?: string;
  onWait?: OnNetworkWait;
}

/** A blocking call must end before `NETWORK_WAIT_MAX_MS` stops the app; an async one may wait for a long answer. */
const AI_TIMEOUT_MS = 55_000;
const AI_ASYNC_TIMEOUT_MS = 100_000;
const AI_CODE_RE = /^AI_[A-Z_]+:/;

function assertAiOk(res: { ok: boolean; status: number; data: unknown }): void {
  if (res.ok) return;
  if (res.status === 401 || res.status === 403) {
    throw new Error("AI_UNAVAILABLE: Vui lòng đăng nhập bằng tài khoản chủ sở hữu để dùng AI.");
  }
  const errMsg =
    res.data && typeof res.data === "object" && "error" in res.data
      ? String((res.data as { error: unknown }).error)
      : "";
  if (AI_CODE_RE.test(errMsg)) {
    throw new Error(errMsg);
  }
  if (res.status === 504) {
    throw new Error("AI_TIMEOUT: Dịch vụ AI phản hồi quá chậm.");
  }
  throw new Error("AI_UNAVAILABLE: Dịch vụ AI tạm thời không khả dụng.");
}

/** Worker-side bridge for `OsAi` calling `/api/scheduler/v1/ai/*` synchronously. */
export function createAiHostBridge(options: AiHostBridgeOptions): NonNullable<HostAPI["ai"]> {
  const baseUrl = (options.gatewayBaseUrl ?? "/api/scheduler/v1/ai").replace(/\/+$/, "");
  const scopedHeaders = options.appId ? { "x-webos-app-id": options.appId } : undefined;

  const requirePermission = () => {
    if (!options.enabled) {
      throw new Error("PERMISSION_DENIED: Ứng dụng chưa được cấp quyền ai.");
    }
  };

  const callAi = (method: "GET" | "POST", path: string, body?: unknown) => {
    try {
      return syncRequest(method, `${baseUrl}${path}`, {
        service: "AI",
        body,
        headers: scopedHeaders,
        timeoutMs: AI_TIMEOUT_MS,
        deferredTimeoutMs: AI_ASYNC_TIMEOUT_MS,
        onWait: options.onWait,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith("REQUEST_TIMEOUT:")) {
        throw new Error("AI_TIMEOUT: Dịch vụ AI phản hồi quá chậm.");
      }
      throw new Error("AI_UNAVAILABLE: Không thể kết nối tới dịch vụ AI.");
    }
  };

  const runAsk = (prompt: string, system: string, maxTokens: number, json: boolean): string => {
    requirePermission();
    const payload = options.appId
      ? { prompt, system, maxTokens, json, projectId: options.appId }
      : { prompt, system, maxTokens, json };
    const res = callAi("POST", "/ask", payload);
    assertAiOk(res);
    const data = res.data as { text?: unknown } | null;
    if (!data || typeof data.text !== "string") {
      throw new Error("AI_BAD_RESPONSE: Phản hồi từ dịch vụ AI không hợp lệ.");
    }
    return data.text;
  };

  return {
    ask: (prompt, system, maxTokens) => runAsk(prompt, system, maxTokens, false),
    askJson: (prompt, system, maxTokens) => runAsk(prompt, system, maxTokens, true),
    remaining() {
      requirePermission();
      const res = callAi("GET", "/usage");
      assertAiOk(res);
      const data = res.data as { remaining?: unknown } | null;
      return typeof data?.remaining === "number" && Number.isFinite(data.remaining) ? data.remaining : 0;
    },
  };
}
