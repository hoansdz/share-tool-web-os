import type { NetProvider, VirtualRequest, VirtualResponse } from "../types";
import { buildMockResponse } from "./fixtures";

/** Zero-egress network: never calls fetch, always answers from fixtures. */
export class MockNetProvider implements NetProvider {
  readonly id = "mock";

  fetch(request: VirtualRequest, context: { appId: string; allowedOrigins: readonly string[] }): VirtualResponse {
    return buildMockResponse(request, context);
  }
}
