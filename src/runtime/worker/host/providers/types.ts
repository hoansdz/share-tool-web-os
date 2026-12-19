/** Provider contracts: the only seam between the sandbox and real data. */

export interface VirtualRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface VirtualResponse {
  ok: boolean;
  status: number;
  origin: string;
  virtualIp: string;
  durationMs: number;
  body: unknown;
}

export interface VirtualDeviceProfile {
  platform: string;
  deviceId: string;
  screen: string;
  viewport: string;
  locale: string;
  timezone: string;
  ip: string;
  userAgent: string;
  hardwareConcurrency: number;
  deviceMemoryGb: number;
}

export interface NetProvider {
  readonly id: string;
  fetch(request: VirtualRequest, context: { appId: string; allowedOrigins: readonly string[] }): VirtualResponse;
}

export interface EnvProvider {
  readonly id: string;
  profile(seed: string): VirtualDeviceProfile;
}

export interface Providers {
  net: NetProvider;
  env: EnvProvider;
}
