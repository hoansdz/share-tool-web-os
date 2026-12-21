import { expect, it, vi } from "vitest";
import { syncAppSchedulesFromCloud } from "./app-scheduler";

const { getSession, from } = vi.hoisted(() => ({ getSession: vi.fn(), from: vi.fn() }));
vi.mock("@/utils/supabase/client", () => ({ createClient: () => ({ auth: { getSession }, from }) }));

it("only fetches reminder records for the current Supabase account", async () => {
  getSession.mockResolvedValueOnce({ data: { session: null } });
  await syncAppSchedulesFromCloud("guest");
  getSession.mockResolvedValue({ data: { session: { user: { id: "alice" } } } });
  await syncAppSchedulesFromCloud("bob");
  expect(from).not.toHaveBeenCalled();
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), data: [] };
  from.mockReturnValue(query);
  await syncAppSchedulesFromCloud("alice");
  expect(from).toHaveBeenCalledWith("app_records");
  expect(query.eq).toHaveBeenCalledWith("user_id", "alice");
  expect(query.eq).toHaveBeenCalledWith("table_name", "app_schedules");
});
