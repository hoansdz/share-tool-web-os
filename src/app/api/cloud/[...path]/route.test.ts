import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const download = vi.fn();
vi.mock("@/utils/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    storage: { from: () => ({ download }) },
  }),
}));

import { GET } from "./route";

describe("/api/cloud/files", () => {
  beforeEach(() => download.mockReset());

  it("returns the newest copy of a file that was just overwritten", async () => {
    // The CDN answers a repeated address with the copy it kept.
    const cdn = new Map<string, string>();
    let stored = "one";
    download.mockImplementation(async (path: string, options?: { cacheNonce?: string }) => {
      const url = `${path}?${options?.cacheNonce ?? ""}`;
      if (!cdn.has(url)) cdn.set(url, stored);
      return { data: new Blob([cdn.get(url)!]), error: null };
    });
    const read = async () => {
      const req = new NextRequest("http://localhost:3000/api/cloud/files?appId=demo-app&path=a.txt");
      const res = await GET(req, { params: Promise.resolve({ path: ["files"] }) });
      return (await res.json()).content;
    };

    expect(await read()).toBe("one");
    stored = "two";
    expect(await read()).toBe("two");
  });
});
