import type { Providers } from "./types";
import { createMockProviders } from "./mock";

/**
 * Single swap point for real backends.
 *
 * Phase 1: fixtures + fake device profile (zero egress).
 * Phase 2: replace this body with Supabase-backed providers, e.g.
 *   return { net: new ProxyNetProvider(rpc), env: new RealEnvProvider() };
 * The worker/host/WorkerHostAPI.ts file does not change.
 */
export function createProviders(): Providers {
  return createMockProviders();
}

export type { EnvProvider, NetProvider, Providers, VirtualDeviceProfile, VirtualRequest, VirtualResponse } from "./types";
