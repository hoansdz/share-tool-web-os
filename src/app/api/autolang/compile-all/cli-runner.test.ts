import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}));

vi.mock("@/utils/supabase/server", () => ({
  createClient: createClientMock,
}));

import { GET, type AutolangCompileItemResult } from "./route";

interface CompileAllResponseBody {
  ok: boolean;
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  results: AutolangCompileItemResult[];
  error?: string;
}

const enabled = process.env.WEBOS_CLI_CHECK_APPS === "1";

describe.runIf(enabled)("CLI check:apps runner", () => {
  it("compiles requested Autolang targets and writes JSON report", async () => {
    createClientMock.mockResolvedValue({
      auth: {
        getUser: vi.fn(async () => ({
          data: { user: { id: "a41439fe-3096-402b-873b-6c577daf454c" } },
          error: null,
        })),
      },
    });

    const appFilter = process.env.WEBOS_CLI_CHECK_APP?.trim() ?? "";
    const outPath = process.env.WEBOS_CLI_CHECK_OUT?.trim() ?? "";
    const url = appFilter
      ? `http://localhost:3000/api/autolang/compile-all?app=${encodeURIComponent(appFilter)}`
      : "http://localhost:3000/api/autolang/compile-all";

    const response = await GET(new Request(url));
    const body = (await response.json()) as CompileAllResponseBody;

    if (outPath) {
      writeFileSync(outPath, JSON.stringify(body, null, 2), "utf8");
    }

    expect(body.results).toBeDefined();
  });
});
