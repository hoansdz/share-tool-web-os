import { afterEach, expect, it, vi } from "vitest";
import { TERMINAL_OWNER_ID } from "@/lib/terminal-owner";
import { POST } from "./route";

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@/utils/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser } }),
}));

afterEach(() => vi.unstubAllEnvs());

it("issues cloud credentials only to the verified owner", async () => {
  vi.stubEnv("TERMINAL_AUTH_SECRET", "a".repeat(64));
  vi.stubEnv("TERMINAL_SERVICE_URL", "https://terminal.example.org/");
  getUser.mockResolvedValueOnce({ data: { user: null } });
  expect((await POST()).status).toBe(401);
  getUser.mockResolvedValueOnce({ data: { user: { id: "other", role: "admin" } } });
  expect((await POST()).status).toBe(403);
  getUser.mockResolvedValue({ data: { user: { id: TERMINAL_OWNER_ID } } });
  const res = await POST();
  const body = await res.json();
  expect(body.wsBaseUrl).toBe("wss://terminal.example.org");
  expect(JSON.parse(Buffer.from(body.token.split(".")[0], "base64url").toString()).sub).toBe(TERMINAL_OWNER_ID);
  vi.stubEnv("TERMINAL_SERVICE_URL", "");
  expect((await POST()).status).toBe(503);
});
