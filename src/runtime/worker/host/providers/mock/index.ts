import type { Providers } from "../types";
import { MockEnvProvider } from "./env";
import { MockNetProvider } from "./net";

export function createMockProviders(): Providers {
  return { net: new MockNetProvider(), env: new MockEnvProvider() };
}
