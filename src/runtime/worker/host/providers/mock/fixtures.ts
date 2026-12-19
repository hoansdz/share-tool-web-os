import type { VirtualDeviceProfile, VirtualRequest, VirtualResponse } from "../types";

/**
 * MOCK DATA — delete this file (and mock/) when real APIs are wired.
 * Keys are "<METHOD> <origin><path>"; query strings are ignored on lookup.
 */
export const FIXTURES: Record<string, { status: number; body: unknown }> = {
  "GET https://api.demo.local/status": {
    status: 200,
    body: {
      ok: true,
      service: "demo-api",
      version: "1.0.0",
      time: "2026-12-15T09:00:00Z",
    },
  },
  "GET https://api.demo.local/v1/users/42": {
    status: 200,
    body: {
      id: 42,
      name: "Nguyễn Văn A",
      tier: "pro",
      email: "a.nguyen@example.test",
      active: true,
      createdAt: "2026-01-12T08:30:00Z",
    },
  },
  "GET https://api.demo.local/v1/users": {
    status: 200,
    body: {
      total: 3,
      items: [
        { id: 42, name: "Nguyễn Văn A", tier: "pro" },
        { id: 43, name: "Trần Thị B", tier: "free" },
        { id: 44, name: "Lê Văn C", tier: "enterprise" },
      ],
    },
  },
  "GET https://weather.mock.local/v1/current": {
    status: 200,
    body: {
      city: "Đà Nẵng",
      temperatureC: 29,
      humidity: 74,
      condition: "cloudy",
      updatedAt: "2026-12-15T09:00:00Z",
    },
  },
  "POST https://api.demo.local/v1/echo": {
    status: 200,
    body: { echoed: true },
  },
};

export const MOCK_ENV: Omit<VirtualDeviceProfile, "deviceId" | "ip"> = {
  platform: "WebOS",
  screen: "1280x800",
  viewport: "1280x720",
  locale: "vi-VN",
  timezone: "Asia/Ho_Chi_Minh",
  userAgent: "WebOS/0.1 (WasmSandbox)",
  hardwareConcurrency: 4,
  deviceMemoryGb: 4,
};

export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function virtualIpFor(seed: string): string {
  const hash = fnv1a(seed);
  return `10.42.${(hash % 250) + 1}.${((hash >>> 8) % 250) + 1}`;
}

export function normalizeFixtureKey(request: VirtualRequest): string {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return `${request.method.toUpperCase()} ${url.origin}${path}`;
}

export function buildMockResponse(
  request: VirtualRequest,
  context: { appId: string; allowedOrigins: readonly string[] },
): VirtualResponse {
  const started = Date.now();
  const url = new URL(request.url);
  const origin = url.origin;
  const virtualIp = virtualIpFor(`${context.appId}:${origin}`);
  const durationMs = (fnv1a(`${request.method}:${request.url}`) % 6) + 1;

  if (!context.allowedOrigins.includes(origin)) {
    return {
      ok: false,
      status: 403,
      origin,
      virtualIp,
      durationMs,
      body: { error: "origin_not_allowed", origin, allowed: context.allowedOrigins },
    };
  }

  const key = normalizeFixtureKey(request);
  const fixture = FIXTURES[key];
  if (!fixture) {
    return {
      ok: false,
      status: 404,
      origin,
      virtualIp,
      durationMs,
      body: { error: "route_not_found", route: key, available: Object.keys(FIXTURES) },
    };
  }

  const body =
    key === "POST https://api.demo.local/v1/echo"
      ? { echoed: true, body: request.body ?? null, headers: request.headers ?? {} }
      : fixture.body;

  return {
    ok: fixture.status >= 200 && fixture.status < 300,
    status: fixture.status,
    origin,
    virtualIp,
    durationMs: Date.now() - started + durationMs,
    body,
  };
}
