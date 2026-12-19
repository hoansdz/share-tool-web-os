import type { EnvProvider, VirtualDeviceProfile } from "../types";
import { fnv1a, MOCK_ENV, virtualIpFor } from "./fixtures";

/** Deterministic fake device profile: stable per app, unrelated to the host. */
export class MockEnvProvider implements EnvProvider {
  readonly id = "mock";

  profile(seed: string): VirtualDeviceProfile {
    const hash = fnv1a(seed);
    return {
      ...MOCK_ENV,
      deviceId: `wos-${hash.toString(16).padStart(8, "0")}`,
      ip: virtualIpFor(seed),
    };
  }
}
